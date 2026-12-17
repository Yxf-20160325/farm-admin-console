import express from 'express';
import { db } from '../db.js';
import { ok, fail, now, jsonStringify, jsonParse, randomCode } from '../util.js';
import { clientAuth } from '../middleware.js';

const router = express.Router();

// ---------- 房间列表：只返回 open 状态，带成员人数 ----------
router.get('/rooms', async (req, res) => {
  const rows = await db.prepare(`
    SELECT r.id, r.owner_id, r.name, r.code, r.max_players, r.status, r.created_at,
           COUNT(m.player_id) AS member_count
    FROM farm_rooms r
    LEFT JOIN farm_room_members m ON m.room_id = r.id
    WHERE r.status = 'open'
    GROUP BY r.id
    ORDER BY r.created_at DESC
  `).all();
  return ok(res, rows.map(r => ({
    id: r.id, ownerId: r.owner_id, name: r.name, code: r.code,
    maxPlayers: r.max_players, status: r.status,
    memberCount: Number(r.member_count || 0), createdAt: r.created_at,
  })));
});

// ---------- 创建房间 ----------
router.post('/rooms', clientAuth, async (req, res) => {
  const player = req.player;
  const { name, maxPlayers } = req.body || {};
  const roomName = String(name || '联机农场').slice(0, 100);
  const maxP = Math.min(8, Math.max(2, parseInt(maxPlayers, 10) || 4));
  let code;
  for (let i = 0; i < 10; i++) {
    code = randomCode(8);
    const exists = await db.prepare('SELECT 1 FROM farm_rooms WHERE code=?').get(code);
    if (!exists) break;
  }
  if (!code) return fail(res, '生成房间码失败');
  const created = await db.prepare(`
    INSERT INTO farm_rooms(owner_id, name, code, max_players, status, created_at)
    VALUES(?,?,?,?,'open',?)
  `).run(player.id, roomName, code, maxP, now());
  const roomId = Number(created.lastInsertRowid);
  await db.prepare(`
    INSERT INTO farm_room_members(room_id, player_id, joined_at, is_host, is_ready)
    VALUES(?,?,?,1,1)
  `).run(roomId, player.id, now());
  // 初始化该玩家的 8 块地
  for (let f = 1; f <= 8; f++) {
    await db.prepare(`
      INSERT INTO farm_fields(room_id, player_id, field_id, crop_type, level, status, growth, planted_at)
      VALUES(?,?,?,'empty',1,'idle',0,NULL)
    `).run(roomId, player.id, f);
  }
  return ok(res, { roomId, code, name: roomName, maxPlayers: maxP });
});

// ---------- 房间详情（含成员） ----------
router.get('/rooms/:id', async (req, res) => {
  const roomId = parseInt(req.params.id, 10);
  const room = await db.prepare('SELECT * FROM farm_rooms WHERE id=?').get(roomId);
  if (!room) return fail(res, '房间不存在', 404);
  const members = await db.prepare(`
    SELECT m.player_id, m.joined_at, m.is_host, m.is_ready,
           p.platform, p.mission, p.coin, p.diamond, p.heart
    FROM farm_room_members m
    JOIN players p ON p.id = m.player_id
    WHERE m.room_id = ?
  `).all(roomId);
  return ok(res, {
    room: {
      id: room.id, ownerId: room.owner_id, name: room.name, code: room.code,
      maxPlayers: room.max_players, status: room.status, createdAt: room.created_at,
    },
    members: members.map(m => ({
      playerId: m.player_id, platform: m.platform, mission: m.mission,
      coin: m.coin, diamond: m.diamond, heart: m.heart,
      joinedAt: m.joined_at, isHost: !!m.is_host, isReady: !!m.is_ready,
    })),
  });
});

// ---------- 加入房间 ----------
router.post('/rooms/:id/join', clientAuth, async (req, res) => {
  const player = req.player;
  const roomId = parseInt(req.params.id, 10);
  const room = await db.prepare('SELECT * FROM farm_rooms WHERE id=?').get(roomId);
  if (!room) return fail(res, '房间不存在', 404);
  if (room.status !== 'open') return fail(res, '房间已关闭', 403);
  const count = (await db.prepare('SELECT COUNT(*) n FROM farm_room_members WHERE room_id=?').get(roomId)).n;
  if (Number(count) >= room.max_players) return fail(res, '房间已满', 403);
  const exists = await db.prepare('SELECT 1 FROM farm_room_members WHERE room_id=? AND player_id=?').get(roomId, player.id);
  if (exists) return fail(res, '已在房间中', 409);
  await db.prepare(`
    INSERT INTO farm_room_members(room_id, player_id, joined_at, is_host, is_ready)
    VALUES(?,?,?,0,1)
  `).run(roomId, player.id, now());
  for (let f = 1; f <= 8; f++) {
    await db.prepare('INSERT IGNORE INTO farm_fields(room_id, player_id, field_id, crop_type, level, status, growth, planted_at) VALUES(?,?,?,\'empty\',1,\'idle\',0,NULL)').run(roomId, player.id, f);
  }
  return ok(res, { joined: true, roomId, code: room.code });
});

// ---------- 离开房间 ----------
router.delete('/rooms/:id/leave', clientAuth, async (req, res) => {
  const player = req.player;
  const roomId = parseInt(req.params.id, 10);
  await db.prepare('DELETE FROM farm_room_members WHERE room_id=? AND player_id=?').run(roomId, player.id);
  const remain = (await db.prepare('SELECT COUNT(*) n FROM farm_room_members WHERE room_id=?').get(roomId)).n;
  if (Number(remain) === 0) {
    await db.prepare('DELETE FROM farm_rooms WHERE id=?').run(roomId);
    await db.prepare('DELETE FROM farm_fields WHERE room_id=?').run(roomId);
  }
  return ok(res, { left: true, roomId });
});

// ---------- 获取房间农场地块状态 ----------
router.get('/fields', async (req, res) => {
  const roomId = parseInt(req.query.roomId, 10);
  if (!roomId) return fail(res, '缺少 roomId');
  const rows = await db.prepare('SELECT * FROM farm_fields WHERE room_id=? ORDER BY player_id, field_id').all(roomId);
  return ok(res, rows.map(r => ({
    id: r.id, roomId: r.room_id, playerId: r.player_id, fieldId: r.field_id,
    cropType: r.crop_type, level: r.level, plantedAt: r.planted_at,
    status: r.status, growth: r.growth,
  })));
});

// ---------- 保存/同步单块地（服务端 authoritative，WS 也会写） ----------
router.post('/fields', clientAuth, async (req, res) => {
  const player = req.player;
  const { roomId, fieldId, cropType, level, status, growth } = req.body || {};
  if (!roomId || !fieldId) return fail(res, '缺少 roomId 或 fieldId');
  const member = await db.prepare('SELECT 1 FROM farm_room_members WHERE room_id=? AND player_id=?').get(roomId, player.id);
  if (!member) return fail(res, '不在该房间', 403);
  await db.prepare(`
    INSERT INTO farm_fields(room_id, player_id, field_id, crop_type, level, status, growth, planted_at)
    VALUES(?,?,?,?,?,?,?,?)
    ON DUPLICATE KEY UPDATE crop_type=VALUES(crop_type), level=VALUES(level),
      status=VALUES(status), growth=VALUES(growth),
      planted_at=CASE WHEN VALUES(status)='planting' THEN VALUES(planted_at) ELSE planted_at END
  `).run(roomId, 0, fieldId, cropType || 'empty', level || 1, status || 'idle', growth || 0, status === 'planting' ? now() : null); // player_id=0：房间共享地块行
  return ok(res, { saved: true });
});

// ---------- 我的农场概况 ----------
router.get('/me', clientAuth, async (req, res) => {
  const player = req.player;
  const save = await db.prepare('SELECT * FROM saves WHERE player_id=? ORDER BY id DESC LIMIT 1').get(player.id);
  return ok(res, {
    playerId: player.id, mission: player.mission, coin: player.coin,
    diamond: player.diamond, heart: player.heart,
    lastSeen: player.last_seen, save: jsonParse(save ? save.raw_json : null, {}),
  });
});

export default router;
