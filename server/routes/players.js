import express from 'express';
import { db, audit } from '../db.js';
import { ok, fail, now, jsonParse, jsonStringify, toCSV, paginate } from '../util.js';
import { auth } from '../middleware.js';

const router = express.Router();
// 后台发奖单次上限，防止误操作刷资源
const GRANT_LIMIT = { diamond: 10000, coin: 100000, heart: 10000 };

router.use(auth('players'));

async function playerRow(id) {
  return await db.prepare('SELECT * FROM players WHERE id=?').get(id);
}

router.get('/', async (req, res) => {
  const { page, limit, offset } = paginate(req.query);
  const q = `%${String(req.query.q || '').trim()}%`;
  const where = `(device_id LIKE ? OR CAST(id AS CHAR) LIKE ? OR platform LIKE ?)`;
  const total = (await db.prepare(`SELECT COUNT(*) n FROM players WHERE ${where}`).get(q, q, q)).n;
  const rows = await db.prepare(`SELECT id,device_id,platform,app_version,mission,diamond,heart,coin,banned,ban_reason,last_seen,created_at
                           FROM players WHERE ${where} ORDER BY last_seen DESC LIMIT ? OFFSET ?`).all(q, q, q, limit, offset);
  return ok(res, {
    total, page,
    items: rows.map(p => ({
      id: p.id, deviceId: p.device_id, platform: p.platform, appVersion: p.app_version,
      mission: p.mission, diamond: p.diamond, heart: p.heart, coin: p.coin,
      banned: !!p.banned, banReason: p.ban_reason, lastSeen: p.last_seen, createdAt: p.created_at,
    })),
  });
});

router.get('/export.csv', async (req, res) => {
  const rows = await db.prepare('SELECT * FROM players ORDER BY id').all();
  const csv = toCSV(rows.map(p => ({
    id: p.id, deviceId: p.device_id, platform: p.platform, mission: p.mission,
    diamond: p.diamond, heart: p.heart, coin: p.coin, banned: p.banned,
    lastSeen: p.last_seen, createdAt: p.created_at,
  })), [
    { key: 'id', label: 'ID' }, { key: 'deviceId', label: '设备ID' }, { key: 'platform', label: '平台' },
    { key: 'mission', label: '关卡' }, { key: 'diamond', label: '钻石' }, { key: 'heart', label: '爱心' },
    { key: 'coin', label: '金币' }, { key: 'banned', label: '封禁' },
    { key: 'lastSeen', label: '最后活跃' }, { key: 'createdAt', label: '注册时间' },
  ]);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="players.csv"');
  await audit(req.user.username, 'player.export.csv', 'players', '');
  return res.send(csv);
});

router.get('/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const p = await playerRow(id);
  if (!p) return fail(res, '玩家不存在', 404);
  const saves = (await db.prepare('SELECT * FROM saves WHERE player_id=? ORDER BY id DESC LIMIT 30').all(id))
    .map(s => ({ id: s.id, mission: s.mission, diamond: s.diamond, heart: s.heart, coin: s.coin, createdAt: s.created_at }));
  const events = (await db.prepare('SELECT * FROM events WHERE player_id=? ORDER BY id DESC LIMIT 50').all(id))
    .map(e => ({ id: e.id, type: e.type, level: e.level, payload: jsonParse(e.payload_json, {}), createdAt: e.created_at }));
  const errors = await db.prepare('SELECT * FROM errors WHERE player_id=? ORDER BY last_seen DESC LIMIT 50').all(id);
  const redemptions = await db.prepare(`SELECT r.*, c.code FROM redemptions r JOIN cdkeys c ON c.id=r.cdkey_id
                                   WHERE r.player_id=? ORDER BY r.id DESC`).all(id);
  const grants = await db.prepare('SELECT * FROM grant_log WHERE player_id=? ORDER BY id DESC LIMIT 50').all(id);
  const snapshots = await db.prepare('SELECT id,note,created_at FROM snapshots WHERE player_id=? ORDER BY id DESC').all(id);
  return ok(res, {
    player: {
      id: p.id, deviceId: p.device_id, platform: p.platform, appVersion: p.app_version,
      mission: p.mission, diamond: p.diamond, heart: p.heart, coin: p.coin,
      banned: !!p.banned, banReason: p.ban_reason, lastSeen: p.last_seen, createdAt: p.created_at,
    },
    saves, events, errors, redemptions, grants,
    snapshots: snapshots.map(s => ({ id: s.id, note: s.note, createdAt: s.created_at })),
  });
});

router.post('/:id/grant', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const p = await playerRow(id);
  if (!p) return fail(res, '玩家不存在', 404);
  const { kind, amount, reason, idempotency_key } = req.body || {};
  const n = parseInt(amount, 10);
  if (!['diamond', 'coin', 'heart'].includes(kind) || !Number.isFinite(n) || n <= 0) return fail(res, '参数错误');
  const limit = GRANT_LIMIT[kind];
  if (n > limit) return fail(res, `单次${kind}发放上限为 ${limit}`, 400);
  // 幂等：同一玩家、同种类、同数量、同原因、同操作人，24 小时内重复提交视为重复
  if (idempotency_key) {
    const existed = await db.prepare('SELECT id FROM grant_log WHERE player_id=? AND kind=? AND amount=? AND reason=? AND actor=? AND created_at > DATE_SUB(?, INTERVAL 24 HOUR) ORDER BY id DESC LIMIT 1').get(id, kind, n, reason || '', req.user.username, now());
    if (existed) return ok(res, { granted: true, kind, amount: n, duplicated: true });
  }
  const col = { diamond: 'diamond', coin: 'coin', heart: 'heart' }[kind];
  await db.prepare(`UPDATE players SET ${col}=GREATEST(0,${col}+?) WHERE id=?`).run(n, id);
  await db.prepare('INSERT INTO grant_log(player_id,kind,amount,reason,actor,created_at) VALUES(?,?,?,?,?,?)')
    .run(id, kind, n, reason || '', req.user.username, now());
  await audit(req.user.username, 'player.grant', `player:${id}`, `${kind} ${n>0?'+':''}${n}${idempotency_key ? ' key='+idempotency_key : ''}`);
  return ok(res, { granted: true, kind, amount: n });
});

router.post('/:id/ban', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!await playerRow(id)) return fail(res, '玩家不存在', 404);
  await db.prepare('UPDATE players SET banned=1,ban_reason=? WHERE id=?').run(req.body?.reason || '', id);
  await audit(req.user.username, 'player.ban', `player:${id}`, req.body?.reason || '');
  return ok(res, { banned: true });
});

router.post('/:id/unban', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!await playerRow(id)) return fail(res, '玩家不存在', 404);
  await db.prepare('UPDATE players SET banned=0,ban_reason=NULL WHERE id=?').run(id);
  await audit(req.user.username, 'player.unban', `player:${id}`, '');
  return ok(res, { banned: false });
});
// 删除玩家及其关联数据（外键顺序：先子后父）
router.delete('/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!await playerRow(id)) return fail(res, '玩家不存在', 404);
for (const t of ['redemptions','grant_log','saves','events','errors','crashes','snapshots','farm_room_members','farm_fields','farm_visits']) {
    await db.prepare(`DELETE FROM ${t} WHERE player_id=?`).run(id);
  }
  await db.prepare('DELETE FROM players WHERE id=?').run(id);
  await audit(req.user.username, 'player.delete', `player:${id}`, '');
  return ok(res, { deleted: true });
});


router.post('/:id/reset-save', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!await playerRow(id)) return fail(res, '玩家不存在', 404);
  await db.prepare('UPDATE players SET mission=0,diamond=0,heart=0,coin=0 WHERE id=?').run(id);
  await audit(req.user.username, 'player.reset-save', `player:${id}`, '');
  return ok(res, { reset: true });
});

router.get('/:id/snapshots', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const rows = await db.prepare('SELECT id,note,created_at FROM snapshots WHERE player_id=? ORDER BY id DESC').all(id);
  return ok(res, rows.map(s => ({ id: s.id, note: s.note, createdAt: s.created_at })));
});

router.post('/:id/snapshots', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const p = await playerRow(id);
  if (!p) return fail(res, '玩家不存在', 404);
  const data = jsonStringify({
    mission: p.mission, diamond: p.diamond, heart: p.heart, coin: p.coin,
  });
  const r = await db.prepare('INSERT INTO snapshots(player_id,note,data_json,created_at) VALUES(?,?,?,?)')
    .run(id, req.body?.note || '', data, now());
  await audit(req.user.username, 'snapshot.create', `player:${id}`, req.body?.note || '');
  return ok(res, { id: Number(r.lastInsertRowid) });
});

router.post('/:id/snapshots/:snapshotId/restore', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const sid = parseInt(req.params.snapshotId, 10);
  const s = await db.prepare('SELECT * FROM snapshots WHERE id=? AND player_id=?').get(sid, id);
  if (!s) return fail(res, '快照不存在', 404);
  const d = jsonParse(s.data_json, {});
  await db.prepare('UPDATE players SET mission=?,diamond=?,heart=?,coin=? WHERE id=?')
    .run(d.mission ?? 0, d.diamond ?? 0, d.heart ?? 0, d.coin ?? 0, id);
  await audit(req.user.username, 'snapshot.restore', `player:${id}`, `快照#${sid}`);
  return ok(res, { restored: true });
});

export default router;
