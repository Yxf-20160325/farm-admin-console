import express from 'express';
import { db, audit } from '../db.js';
import { ok, fail, now } from '../util.js';
import { auth } from '../middleware.js';

const router = express.Router();

// ---------- 所有接口仅超级管理员可用 ----------
router.use(async (req, res, next) => {
  if (req.user.role !== 'superadmin') {
    return fail(res, '仅超级管理员可访问超级运营接口', 403);
  }
  next();
});

// ---------- 全服公告 ----------
router.post('/announce', async (req, res) => {
  const { title, content, banner_url, start_at, end_at, enabled } = req.body || {};
  if (!title) return fail(res, '标题必填', 400);
  const t = now();
  const r = await db.prepare(
    'INSERT INTO announcements(title,content,banner_url,start_at,end_at,enabled,created_at) VALUES(?,?,?,?,?,?,?)'
  ).run(title, content || '', banner_url || null, start_at || null, end_at || null, enabled !== undefined ? (enabled ? 1 : 0) : 1, t);
  await audit(req.user.username, 'ops.announce', `announcement:${Number(r.lastInsertRowid)}`, title);
  return ok(res, { id: Number(r.lastInsertRowid), created: true });
});

// ---------- 充值/订单查询（grant_log 参考） ----------
router.get('/orders', async (req, res) => {
  const rows = await db.prepare('SELECT * FROM grant_log ORDER BY id DESC LIMIT 100').all();
  return ok(res, {
    note: '当前项目无独立订单表，以下为 grant_log（奖励发放记录）作为订单参考',
    data: rows.map(r => ({
      id: r.id,
      playerId: r.player_id,
      kind: r.kind,
      amount: r.amount,
      reason: r.reason,
      actor: r.actor,
      createdAt: r.created_at,
    })),
  });
});

// ---------- 关卡强制发布（绕过审批） ----------
router.post('/missions/:level/publish', async (req, res) => {
  const level = parseInt(req.params.level, 10);
  const { versionId } = req.body || {};
  let v;
  if (versionId) {
    v = await db.prepare('SELECT * FROM mission_versions WHERE id=? AND level=?').get(versionId, level);
  } else {
    v = await db.prepare('SELECT * FROM mission_versions WHERE level=? ORDER BY id DESC LIMIT 1').get(level);
  }
  if (!v) return fail(res, '没有可发布的版本', 404);
  await db.prepare(
    'UPDATE missions SET published_version=?,published_xml=?,published_form_json=? WHERE level=?'
  ).run(v.version, v.xml, v.form_json, level);
  await db.prepare('UPDATE mission_versions SET published=1 WHERE id=?').run(v.id);
  await audit(req.user.username, 'ops.mission.publish_force', `level:${level}`, `超级管理员强制发布 v${v.version}`);
  return ok(res, { published: v.version, level, forced: true });
});

// ---------- 活动全局控制（开关） ----------
router.post('/events/:id/toggle', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { enabled } = req.body || {};
  if (enabled === undefined) return fail(res, '缺少 enabled', 400);
  const row = await db.prepare('SELECT * FROM events_config WHERE id=?').get(id);
  if (!row) return fail(res, '活动不存在', 404);
  await db.prepare('UPDATE events_config SET enabled=? WHERE id=?').run(enabled ? 1 : 0, id);
  await audit(req.user.username, 'ops.event.toggle', `event:${id}`, `enabled=${enabled ? 1 : 0}`);
  return ok(res, { id, enabled: enabled ? 1 : 0 });
});

// ---------- 数值表全局覆盖 ----------
router.post('/tables/overwrite', async (req, res) => {
  const { items } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return fail(res, '缺少 items 数组', 400);
  }
  const t = now();
  const conn = await db.pool.getConnection();
  let upserted = 0;
  try {
    for (const it of items) {
      if (!it.type || !it.key) continue;
      const valueJson = JSON.stringify(it.value || {});
      const exists = await conn.query('SELECT 1 FROM farm_tables WHERE `type`=? AND `key`=?', [it.type, it.key]);
      if (exists.length > 0) {
        await conn.query('UPDATE farm_tables SET value_json=?,updated_at=? WHERE `type`=? AND `key`=?', [valueJson, t, it.type, it.key]);
      } else {
        await conn.query('INSERT INTO farm_tables(`type`,`key`,value_json,updated_at) VALUES(?,?,?,?)', [it.type, it.key, valueJson, t]);
      }
      upserted++;
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  await audit(req.user.username, 'ops.tables.overwrite', 'tables', `批量覆盖 ${upserted} 项`);
  return ok(res, { upserted });
});

// ---------- 联机服务器状态 ----------
router.get('/multiplayer/status', async (req, res) => {
  // 返回联机服务器状态（WS 节点等信息从 farm_ws_nodes 表读取）
  const nodes = await db.prepare('SELECT * FROM farm_ws_nodes ORDER BY id DESC').all();
  return ok(res, {
    onlineCount: nodes.filter(n => n.status === 'online').length,
    nodeCount: nodes.length,
    totalConnections: nodes.reduce((sum, n) => sum + (n.connections || 0), 0),
    totalRooms: nodes.reduce((sum, n) => sum + (n.rooms || 0), 0),
    totalPlayers: nodes.reduce((sum, n) => sum + (n.players || 0), 0),
    avgLatency: nodes.reduce((sum, n) => sum + (n.latency_ms || 0), 0) / (nodes.length || 1),
    nodes: nodes.map(n => ({
      nodeId: n.id,
      status: n.status,
      host: n.host,
      port: n.port,
      connections: n.connections,
      rooms: n.rooms,
      players: n.players,
      latencyMs: n.latency_ms,
      lastHeartbeat: n.last_heartbeat,
    })),
  });
});

// ---------- 联机房间管理 ----------
router.get('/multiplayer/rooms', async (req, res) => {
  const rooms = await db.prepare('SELECT * FROM farm_rooms ORDER BY created_at DESC').all();
  return ok(res, rooms.map(r => ({
    id: r.id,
    ownerId: r.owner_id,
    name: r.name,
    code: r.code,
    maxPlayers: r.max_players,
    status: r.status,
    createdAt: r.created_at,
  })));
});

router.delete('/multiplayer/rooms/:roomId', async (req, res) => {
  const { roomId } = req.params;
  await db.prepare('DELETE FROM farm_rooms WHERE id=?').run(roomId);
  await audit(req.user.username, 'ops.multiplayer.room.delete', `room:${roomId}`, '');
  return ok(res, { deleted: true });
});

// ---------- 联机房间踢出玩家 ----------
router.post('/multiplayer/rooms/:roomId/kick/:playerId', async (req, res) => {
  const { roomId, playerId } = req.params;
  await db.prepare('DELETE FROM farm_room_members WHERE room_id=? AND player_id=?').run(roomId, playerId);
  await audit(req.user.username, 'ops.multiplayer.kick', `room:${roomId}:player:${playerId}`, '');
  return ok(res, { kicked: true });
});

// ---------- 全局踢出玩家（所有房间） ----------
router.post('/multiplayer/players/:playerId/kick', async (req, res) => {
  const { playerId } = req.params;
  await db.prepare('DELETE FROM farm_room_members WHERE player_id=?').run(playerId);
  await audit(req.user.username, 'ops.multiplayer.player.kick_all', `player:${playerId}`, '');
  return ok(res, { kicked: true });
});

// ---------- 联机房间踢出（按房间+玩家） ----------
router.delete('/multiplayer/rooms/:roomId/players/:playerId', async (req, res) => {
  const { roomId, playerId } = req.params;
  await db.prepare('DELETE FROM farm_room_members WHERE room_id=? AND player_id=?').run(roomId, playerId);
  await audit(req.user.username, 'ops.multiplayer.kick', `room:${roomId}:player:${playerId}`, '');
  return ok(res, { kicked: true });
});

export default router;
