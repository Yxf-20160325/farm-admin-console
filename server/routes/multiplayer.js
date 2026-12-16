import express from 'express';
import { db, audit } from '../db.js';
import { ok, fail, now, jsonParse, jsonStringify } from '../util.js';
import { auth, hasPerm } from '../middleware.js';
import { WS_SECRET } from '../ws-secret.js';

const router = express.Router();

// ============================================================
// 内部接口：联机服务器(8788) 静默注册 / 心跳 / 拉取指令
// 认证：请求头 x-farm-ws-secret 必须等于共享密钥
// ============================================================
function internalAuth(req, res, next) {
  const secret = req.headers['x-farm-ws-secret'];
  if (!secret || secret !== WS_SECRET) return fail(res, '内部密钥无效', 401);
  next();
}

// 联机服启动后静默注册自己
router.post('/internal/ws/register', internalAuth, async (req, res) => {
  const { nodeId, host, port } = req.body || {};
  if (!nodeId) return fail(res, '缺少 nodeId');
  const t = now();
  await db.prepare(`
    INSERT INTO farm_ws_nodes(id,token,host,port,status,connections,rooms,players,latency_ms,last_heartbeat,registered_at)
    VALUES(?,?,?,?,'online',0,0,0,0,?,?)
    ON DUPLICATE KEY UPDATE host=VALUES(host), port=VALUES(port), status='online', last_heartbeat=VALUES(last_heartbeat)
  `).run(nodeId, WS_SECRET, host || '', Number(port) || 8788, t, t);
  return ok(res, { registered: true, nodeId, serverTime: t });
});

// 联机服定时心跳，上报实时连接数/房间数/玩家数/延迟
router.post('/internal/ws/heartbeat', internalAuth, async (req, res) => {
  const { nodeId, connections, rooms, players, latencyMs } = req.body || {};
  if (!nodeId) return fail(res, '缺少 nodeId');
  const exists = await db.prepare('SELECT 1 FROM farm_ws_nodes WHERE id=?').get(nodeId);
  if (!exists) return fail(res, '节点未注册', 404);
  await db.prepare(`
    UPDATE farm_ws_nodes SET status='online', connections=?, rooms=?, players=?, latency_ms=?, last_heartbeat=? WHERE id=?
  `).run(Number(connections) || 0, Number(rooms) || 0, Number(players) || 0, Number(latencyMs) || 0, now(), nodeId);
  // 顺带返回待执行指令，一次心跳完成上报+取指令，减少连接
  const commands = await db.prepare(`
    SELECT id, command, payload_json FROM farm_ws_commands
    WHERE node_id=? AND status='pending' ORDER BY id LIMIT 20
  `).all(nodeId);
  return ok(res, {
    acknowledged: true,
    serverTime: now(),
    commands: commands.map(c => ({ id: c.id, command: c.command, payload: jsonParse(c.payload_json, {}) })),
  });
});

// 联机服上报指令执行结果
router.post('/internal/ws/command-result', internalAuth, async (req, res) => {
  const { commandId, success, result } = req.body || {};
  if (!commandId) return fail(res, '缺少 commandId');
  await db.prepare(`
    UPDATE farm_ws_commands SET status=?, result_json=?, executed_at=? WHERE id=?
  `).run(success ? 'done' : 'failed', jsonStringify(result || {}), now(), commandId);
  return ok(res, { recorded: true });
});

// ============================================================
// 管理接口：需要 admin/ops 权限
// 权限点 multiplayer；oplog 记录关键操作
// ============================================================
function manageAuth() {
  return async (req, res, next) => {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    const row = token
      ? await db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?`).get(token)
      : null;
    if (!row) return fail(res, '未登录或登录已过期', 401);
    if (row.disabled) return fail(res, '账号已禁用', 403);
    if (!hasPerm(row, 'multiplayer') && row.role !== 'admin') return fail(res, '没有权限执行此操作', 403);
    req.user = row;
    next();
  };
}

// 4.1 联机服务器状态（含节点在线/离线判定）
router.get('/status', manageAuth(), async (req, res) => {
  const rows = await db.prepare('SELECT * FROM farm_ws_nodes ORDER BY last_heartbeat DESC').all();
  // 超过 90 秒无心跳判定为离线
  const threshold = Date.now() - 90 * 1000;
  const nodes = rows.map(n => {
    const alive = new Date(n.last_heartbeat).getTime() >= threshold;
    if (alive && n.status !== 'online') {
      db.prepare("UPDATE farm_ws_nodes SET status='online' WHERE id=?").run(n.id).catch(() => {});
    }
    if (!alive && n.status === 'online') {
      db.prepare("UPDATE farm_ws_nodes SET status='offline' WHERE id=?").run(n.id).catch(() => {});
    }
    return {
      nodeId: n.id, host: n.host, port: n.port,
      status: alive ? 'online' : 'offline',
      connections: n.connections, rooms: n.rooms, players: n.players,
      latencyMs: n.latency_ms, lastHeartbeat: n.last_heartbeat, registeredAt: n.registered_at,
    };
  });
  const online = nodes.filter(n => n.status === 'online');
  return ok(res, {
    nodes,
    summary: {
      nodeCount: nodes.length,
      onlineCount: online.length,
      totalConnections: online.reduce((s, n) => s + n.connections, 0),
      totalRooms: online.reduce((s, n) => s + n.rooms, 0),
      totalPlayers: online.reduce((s, n) => s + n.players, 0),
      avgLatency: online.length ? Math.round(online.reduce((s, n) => s + n.latencyMs, 0) / online.length) : 0,
    },
  });
});

// 4.2 房间列表（管理员视角，含成员数/地块数）
router.get('/rooms', manageAuth(), async (req, res) => {
  const q = `%${String(req.query.q || '').trim()}%`;
  const rows = await db.prepare(`
    SELECT r.*,
      (SELECT COUNT(*) FROM farm_room_members m WHERE m.room_id=r.id) AS member_count,
      (SELECT COUNT(*) FROM farm_fields f WHERE f.room_id=r.id) AS field_count
    FROM farm_rooms r
    WHERE r.name LIKE ? OR r.code LIKE ? OR CAST(r.id AS CHAR) LIKE ?
    ORDER BY r.created_at DESC LIMIT 200
  `).all(q, q, q);
  return ok(res, rows.map(r => ({
    id: r.id, name: r.name, code: r.code, ownerId: r.owner_id,
    maxPlayers: r.max_players, status: r.status,
    memberCount: Number(r.member_count || 0), fieldCount: Number(r.field_count || 0),
    createdAt: r.created_at,
  })));
});

// 4.3 房间详情（成员 + 地块）
router.get('/rooms/:id', manageAuth(), async (req, res) => {
  const roomId = parseInt(req.params.id, 10);
  const room = await db.prepare('SELECT * FROM farm_rooms WHERE id=?').get(roomId);
  if (!room) return fail(res, '房间不存在', 404);
  const members = await db.prepare(`
    SELECT m.player_id, m.is_host, m.is_ready, m.joined_at,
           p.platform, p.mission, p.coin, p.diamond, p.heart
    FROM farm_room_members m LEFT JOIN players p ON p.id=m.player_id
    WHERE m.room_id=? ORDER BY m.is_host DESC, m.joined_at
  `).all(roomId);
  const fields = await db.prepare('SELECT * FROM farm_fields WHERE room_id=? ORDER BY player_id, field_id').all(roomId);
  return ok(res, {
    room: {
      id: room.id, name: room.name, code: room.code, ownerId: room.owner_id,
      maxPlayers: room.max_players, status: room.status, createdAt: room.created_at,
    },
    members: members.map(m => ({
      playerId: m.player_id, platform: m.platform, mission: m.mission,
      coin: m.coin, diamond: m.diamond, heart: m.heart,
      isHost: !!m.is_host, isReady: !!m.is_ready, joinedAt: m.joined_at,
    })),
    fields: fields.map(f => ({
      playerId: f.player_id, fieldId: f.field_id, cropType: f.crop_type,
      level: f.level, status: f.status, growth: f.growth, plantedAt: f.planted_at,
    })),
  });
});

// 4.4 在线玩家实时监控（基于 farm_room_members + 最近心跳，按在线节点归属）
// 在线玩家=在 online 节点房间内的成员；这里给出所有房间成员+其房间状态，前端标注在线/离线
router.get('/online-players', manageAuth(), async (req, res) => {
  const rows = await db.prepare(`
    SELECT m.player_id, m.room_id, m.is_host, m.is_ready, m.joined_at,
           r.name AS room_name, r.code AS room_code, r.status AS room_status,
           p.platform, p.mission, p.coin, p.diamond, p.heart, p.last_seen
    FROM farm_room_members m
    LEFT JOIN farm_rooms r ON r.id=m.room_id
    LEFT JOIN players p ON p.id=m.player_id
    ORDER BY m.joined_at DESC LIMIT 300
  `).all();
  return ok(res, rows.map(r => ({
    playerId: r.player_id, roomId: r.room_id, roomName: r.room_name, roomCode: r.room_code,
    isHost: !!r.is_host, isReady: !!r.is_ready, joinedAt: r.joined_at,
    platform: r.platform, mission: r.mission, coin: r.coin, diamond: r.diamond, heart: r.heart,
    roomStatus: r.room_status, lastSeen: r.last_seen,
  })));
});

// 4.5 下发管理指令（踢人/解散房间）到联机服，异步执行
function queueCommand(nodeId, command, payload) {
  return db.prepare(`
    INSERT INTO farm_ws_commands(node_id,command,payload_json,status,created_at)
    VALUES(?,?,?,'pending',?)
  `).run(nodeId, command, jsonStringify(payload || {}), now());
}

// 找到房间归属节点：联机服心跳时的 rooms 仅为数量，没有映射；
// 这里采用广播策略——向所有在线节点下发指令，节点自行判断是否包含目标房间/玩家。
router.post('/kick', manageAuth(), async (req, res) => {
  const { roomId, playerId, reason } = req.body || {};
  if (!roomId || !playerId) return fail(res, '缺少 roomId 或 playerId');
  const m = await db.prepare('SELECT 1 FROM farm_room_members WHERE room_id=? AND player_id=?').get(roomId, playerId);
  if (!m) return fail(res, '玩家不在该房间', 404);
  const nodes = await db.prepare("SELECT id FROM farm_ws_nodes WHERE status='online'").all();
  const results = [];
  for (const n of nodes) {
    const r = await queueCommand(n.id, 'kick_player', { roomId: Number(roomId), playerId: Number(playerId), reason: reason || '管理员踢出' });
    results.push(r.lastInsertRowid);
  }
  // 立即更新数据库成员表，保证管理面板状态即时一致（节点执行WS断连为兜底）
  await db.prepare('DELETE FROM farm_room_members WHERE room_id=? AND player_id=?').run(roomId, playerId);
  await db.prepare('DELETE FROM farm_fields WHERE room_id=? AND player_id=?').run(roomId, playerId);
  await audit(req.user.username, 'multiplayer.kick', `room:${roomId}`, `player:${playerId} ${reason || ''}`);
  return ok(res, { kicked: true, commandIds: results });
});

router.post('/dissolve', manageAuth(), async (req, res) => {
  const roomId = parseInt(req.body?.roomId, 10);
  if (!roomId) return fail(res, '缺少 roomId');
  const room = await db.prepare('SELECT 1 FROM farm_rooms WHERE id=?').get(roomId);
  if (!room) return fail(res, '房间不存在', 404);
  const nodes = await db.prepare("SELECT id FROM farm_ws_nodes WHERE status='online'").all();
  const results = [];
  for (const n of nodes) {
    const r = await queueCommand(n.id, 'dissolve_room', { roomId, reason: '管理员解散' });
    results.push(r.lastInsertRowid);
  }
  await db.prepare('DELETE FROM farm_fields WHERE room_id=?').run(roomId);
  await db.prepare('DELETE FROM farm_room_members WHERE room_id=?').run(roomId);
  await db.prepare('DELETE FROM farm_rooms WHERE id=?').run(roomId);
  await audit(req.user.username, 'multiplayer.dissolve', `room:${roomId}`, '');
  return ok(res, { dissolved: true, commandIds: results });
});

export default router;
