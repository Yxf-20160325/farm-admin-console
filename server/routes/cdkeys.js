import express from 'express';
import { db, audit } from '../db.js';
import { ok, fail, now, jsonParse, jsonStringify, toCSV, randomCode, paginate } from '../util.js';
import { auth } from '../middleware.js';

const router = express.Router();
router.use(auth('cdkeys.read'));

function requireWrite(req, res, next) {
  const p = (req.user.role === 'admin' || req.user.role === 'ops');
  if (!p) return fail(res, '需要运营或管理员权限', 403);
  next();
}

router.get('/stats', async (req, res) => {
  const generated = (await db.prepare('SELECT COUNT(*) n FROM cdkeys').get()).n;
  const redeemed = (await db.prepare(`SELECT COUNT(*) n FROM cdkeys WHERE status='redeemed'`).get()).n;
  const revoked = (await db.prepare(`SELECT COUNT(*) n FROM cdkeys WHERE status='revoked'`).get()).n;
  return ok(res, { generated, redeemed, unused: generated - redeemed - revoked, revoked });
});

router.get('/', async (req, res) => {
  const { page, limit, offset } = paginate(req.query);
  const q = `%${String(req.query.q || '').trim()}%`;
  const status = req.query.status || '';
  const where = `code LIKE ? AND (?='' OR status=?)`;
  const total = (await db.prepare(`SELECT COUNT(*) n FROM cdkeys WHERE ${where}`).get(q, status, status)).n;
  const rows = await db.prepare(`SELECT * FROM cdkeys WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(q, status, status, limit, offset);
  return ok(res, {
    total, page,
    items: rows.map(c => ({
      id: c.id, code: c.code, batch: c.batch, reward: jsonParse(c.reward_json, {}),
      expiresAt: c.expires_at, status: c.status, note: c.note, createdAt: c.created_at,
    })),
  });
});

router.post('/export.csv', async (req, res) => {
  const rows = await db.prepare('SELECT * FROM cdkeys ORDER BY id DESC').all();
  const csv = toCSV(rows.map(c => ({
    code: c.code, batch: c.batch, reward: c.reward_json, status: c.status, note: c.note, createdAt: c.created_at,
  })), [
    { key: 'code', label: '兑换码' }, { key: 'batch', label: '批次' }, { key: 'reward', label: '奖励' },
    { key: 'status', label: '状态' }, { key: 'note', label: '备注' }, { key: 'createdAt', label: '创建时间' },
  ]);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="cdkeys.csv"');
  await audit(req.user.username, 'cdkey.export.csv', 'cdkeys', '');
  return res.send(csv);
});

router.get('/:code', async (req, res) => {
  const c = await db.prepare('SELECT * FROM cdkeys WHERE code=?').get(req.params.code);
  if (!c) return fail(res, '兑换码不存在', 404);
  const history = await db.prepare(`SELECT r.*,p.device_id FROM redemptions r JOIN players p ON p.id=r.player_id WHERE r.cdkey_id=? ORDER BY r.id DESC`).all(c.id);
  return ok(res, {
    code: c.code, batch: c.batch, reward: jsonParse(c.reward_json, {}),
    expiresAt: c.expires_at, status: c.status, note: c.note, createdAt: c.created_at,
    history: history.map(h => ({ id: h.id, playerId: h.player_id, deviceId: h.device_id, createdAt: h.created_at })),
  });
});

router.post('/generate', requireWrite, async (req, res) => {
  const count = Math.min(1000, Math.max(1, parseInt(req.body?.count, 10) || 1));
  const batch = req.body?.batch || ('batch-' + Date.now());
  const reward = req.body?.reward || {};
  const expiresAt = req.body?.expiresAt || null;
  const note = req.body?.note || '';
  const codes = [];
  const stmt = await db.prepare('INSERT INTO cdkeys(code,batch,reward_json,expires_at,note,created_at) VALUES(?,?,?,?,?,?)');
  const t = now();
  for (let i = 0; i < count; i++) {
    let code = randomCode(12);
    while (await db.prepare('SELECT 1 FROM cdkeys WHERE code=?').get(code)) code = randomCode(12);
    await stmt.run(code, batch, jsonStringify(reward), expiresAt, note, t);
    codes.push(code);
  }
  await audit(req.user.username, 'cdkey.generate', batch, `生成 ${count} 个兑换码`);
  return ok(res, { codes, batch, count });
});

router.post('/:code/revoke', requireWrite, async (req, res) => {
  const c = await db.prepare('SELECT * FROM cdkeys WHERE code=?').get(req.params.code);
  if (!c) return fail(res, '兑换码不存在', 404);
  if (c.status !== 'unused') return fail(res, '只能撤销未使用的兑换码');
  await db.prepare(`UPDATE cdkeys SET status='revoked' WHERE code=?`).run(c.code);
  await audit(req.user.username, 'cdkey.revoke', c.code, '');
  return ok(res, { revoked: true });
});

export default router;
