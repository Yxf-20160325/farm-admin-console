import express from 'express';
import { db, audit } from '../db.js';
import { ok, fail, now } from '../util.js';
import { auth } from '../middleware.js';

const router = express.Router();

// 所有接口仅 superadmin 可用
router.use(async (req, res, next) => {
  if (req.user.role !== 'superadmin') {
    return fail(res, '仅超级管理员可访问安全审计接口', 403);
  }
  next();
});

// ---------- IP 黑白名单 ----------
// 使用 settings 表存储，key 为 ip_blacklist / ip_whitelist，value 为 JSON 数组
const IP_BLACKLIST_KEY = 'ip_blacklist';
const IP_WHITELIST_KEY = 'ip_whitelist';

async function getJsonSetting(key, def = []) {
  const row = await db.prepare('SELECT value FROM settings WHERE `key`=?').get(key);
  if (!row) return def;
  try { return JSON.parse(row.value); } catch { return def; }
}
async function setJsonSetting(key, value) {
  const t = now();
  await db.prepare(
    'INSERT INTO settings(`key`,value) VALUES(?,?) ON DUPLICATE KEY UPDATE value=VALUES(value),updated_at=?'
  ).run(key, JSON.stringify(value), t);
}

// GET /api/security/ips  查看黑白名单
router.get('/ips', async (req, res) => {
  const blacklist = await getJsonSetting(IP_BLACKLIST_KEY);
  const whitelist = await getJsonSetting(IP_WHITELIST_KEY);
  return ok(res, { blacklist, whitelist });
});

// POST /api/security/ips  更新黑白名单（{ blacklist: [], whitelist: [] }）
router.post('/ips', async (req, res) => {
  const { blacklist, whitelist } = req.body || {};
  if (blacklist !== undefined) await setJsonSetting(IP_BLACKLIST_KEY, Array.isArray(blacklist) ? blacklist : []);
  if (whitelist !== undefined) await setJsonSetting(IP_WHITELIST_KEY, Array.isArray(whitelist) ? whitelist : []);
  await audit(req.user.username, 'security.ips.update', 'ips', JSON.stringify({ blacklist, whitelist }));
  return ok(res, { updated: true });
});

// ---------- API 密钥管理 ----------
// 使用 settings 表存储，key 为 api_keys，value 为 JSON 对象 { keyId: { name, createdAt, active } }
const API_KEYS_KEY = 'api_keys';

router.get('/api-keys', async (req, res) => {
  const row = await db.prepare('SELECT value FROM settings WHERE `key`=?').get(API_KEYS_KEY);
  const keys = row ? JSON.parse(row.value || '{}') : {};
  // 不返回完整密钥，只返回元数据
  const meta = {};
  for (const [k, v] of Object.entries(keys)) {
    meta[k] = { name: v.name, createdAt: v.createdAt, active: v.active, prefix: (v.key || '').slice(0, 8) + '...' };
  }
  return ok(res, meta);
});

router.post('/api-keys', async (req, res) => {
  const { name } = req.body || {};
  if (!name) return fail(res, '缺少 name', 400);
  const keyId = 'key_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const secret = 'sk_' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  const t = now();
  const row = await db.prepare('SELECT value FROM settings WHERE `key`=?').get(API_KEYS_KEY);
  const keys = row ? JSON.parse(row.value || '{}') : {};
  keys[keyId] = { name, key: secret, createdAt: t, active: true };
  await db.prepare(
    'INSERT INTO settings(`key`,value) VALUES(?,?) ON DUPLICATE KEY UPDATE value=VALUES(value),updated_at=?'
  ).run(API_KEYS_KEY, JSON.stringify(keys), t);
  await audit(req.user.username, 'security.apikey.create', `apikey:${keyId}`, name);
  // 只返回一次完整密钥
  return ok(res, { keyId, name, secret, createdAt: t, note: '密钥只显示一次，请妥善保存' });
});

router.delete('/api-keys/:keyId', async (req, res) => {
  const { keyId } = req.params;
  const row = await db.prepare('SELECT value FROM settings WHERE `key`=?').get(API_KEYS_KEY);
  const keys = row ? JSON.parse(row.value || '{}') : {};
  if (!keys[keyId]) return fail(res, '密钥不存在', 404);
  delete keys[keyId];
  await db.prepare(
    'INSERT INTO settings(`key`,value) VALUES(?,?) ON DUPLICATE KEY UPDATE value=VALUES(value),updated_at=?'
  ).run(API_KEYS_KEY, JSON.stringify(keys), now());
  await audit(req.user.username, 'security.apikey.delete', `apikey:${keyId}`, '');
  return ok(res, { deleted: true });
});

// ---------- 高级审计过滤 ----------
// GET /api/security/audit  带过滤条件的审计日志查询
router.get('/audit', async (req, res) => {
  const { q, page = 1, limit = 50, actor, action, target, start_at, end_at } = req.query;
  const conditions = [];
  const params = [];
  if (q) { conditions.push('(actor LIKE ? OR action LIKE ? OR target LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (actor) { conditions.push('actor=?'); params.push(actor); }
  if (action) { conditions.push('action=?'); params.push(action); }
  if (target) { conditions.push('target=?'); params.push(target); }
  if (start_at) { conditions.push('created_at >= ?'); params.push(start_at); }
  if (end_at) { conditions.push('created_at <= ?'); params.push(end_at); }
  const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
  const total = (await db.prepare('SELECT COUNT(*) n FROM audit' + where).get(...params)).n;
  const offset = (parseInt(page, 10) - 1) * parseInt(limit, 10);
  const rows = await db.prepare('SELECT * FROM audit' + where + ' ORDER BY id DESC LIMIT ? OFFSET ?').all(...params, parseInt(limit, 10), offset);
  return ok(res, {
    total, page: parseInt(page, 10), limit: parseInt(limit, 10),
    items: rows.map(a => ({ id: a.id, actor: a.actor, action: a.action, target: a.target, detail: a.detail, createdAt: a.created_at })),
  });
});

// ---------- 操作日志留存策略 ----------
// GET /api/security/retention  查看留存策略
router.get('/retention', async (req, res) => {
  const row = await db.prepare('SELECT value FROM settings WHERE `key`=?').get('audit_retention_days');
  const days = row ? parseInt(row.value, 10) : 30;
  return ok(res, { retentionDays: days });
});

// POST /api/security/retention  设置留存策略（天数）
router.post('/retention', async (req, res) => {
  const { retentionDays } = req.body || {};
  const days = parseInt(retentionDays, 10);
  if (!days || days < 1) return fail(res, '留存天数必须大于 0', 400);
  await db.prepare(
    'INSERT INTO settings(`key`,value) VALUES(?,?) ON DUPLICATE KEY UPDATE value=VALUES(value),updated_at=?'
  ).run('audit_retention_days', String(days), now());
  await audit(req.user.username, 'security.retention.update', 'audit', `retentionDays=${days}`);
  return ok(res, { retentionDays: days });
});

export default router;
