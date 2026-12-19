import express from 'express';
import { db, audit } from '../db.js';
import { ok, fail, now, jsonParse, jsonStringify } from '../util.js';
import { auth } from '../middleware.js';

const router = express.Router();
router.use(auth('tables'));

// GET /api/tables?type=xxx&key=yyy  列出数值表（全部或按 type/key 过滤）
router.get('/', async (req, res) => {
  const { type, key } = req.query;
  let sql = 'SELECT `type`,`key`,value_json,updated_at FROM farm_tables';
  const params = [];
  const conditions = [];
  if (type) { conditions.push('`type`=?'); params.push(type); }
  if (key) { conditions.push('`key`=?'); params.push(key); }
  if (conditions.length) sql += ' WHERE ' + conditions.join(' AND ');
  sql += ' ORDER BY `type`,`key`';
  const rows = await db.prepare(sql).all(...params);
  return ok(res, rows.map(r => ({ type: r.type, key: r.key, value: jsonParse(r.value_json, {}), updatedAt: r.updated_at })));
});

// POST /api/tables  创建或更新（upsert）：{ type, key, value }
router.post('/', async (req, res) => {
  const { type, key, value } = req.body || {};
  if (!type || !key) return fail(res, '缺少 type 或 key');
  const valueJson = jsonStringify(value || {});
  const t = now();
  const exists = await db.prepare('SELECT 1 FROM farm_tables WHERE `type`=? AND `key`=?').get(type, key);
  if (exists) {
    await db.prepare('UPDATE farm_tables SET value_json=?,updated_at=? WHERE `type`=? AND `key`=?').run(valueJson, t, type, key);
  } else {
    await db.prepare('INSERT INTO farm_tables(`type`,`key`,value_json,updated_at) VALUES(?,?,?,?)').run(type, key, valueJson, t);
  }
  await audit(req.user.username, 'table.upsert', `${type}:${key}`, valueJson);
  return ok(res, { upserted: true, type, key, value });
});

// DELETE /api/tables/:type/:key
router.delete('/:type/:key', async (req, res) => {
  const { type, key } = req.params;
  await db.prepare('DELETE FROM farm_tables WHERE `type`=? AND `key`=?').run(type, key);
  await audit(req.user.username, 'table.delete', `${type}:${key}`, '');
  return ok(res, { deleted: true });
});

export default router;
