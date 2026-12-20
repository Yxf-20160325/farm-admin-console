import express from 'express';
import { db, audit } from '../db.js';
import { ok, fail, now } from '../util.js';
import { auth } from '../middleware.js';

const router = express.Router();

// 所有接口仅 superadmin 可用
router.use(async (req, res, next) => {
  if (req.user.role !== 'superadmin') {
    return fail(res, '仅超级管理员可访问超级运营接口', 403);
  }
  next();
});

// ---------- 全服公告 ----------
// POST /api/ops-super/announce  下发全服系统公告（写入 announcements 并标记为全服广播）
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

// ---------- 充值/订单管理 ----------
// GET /api/ops-super/orders  查询充值/订单（当前项目无订单表，返回说明与 grant_log 作为替代）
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

// ---------- 关卡强制发布 ----------
// POST /api/ops-super/missions/:level/publish  超级管理员直接发布关卡（绕过审批）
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

// ---------- 活动全局控制 ----------
// POST /api/ops-super/events/:id/toggle  开启/关闭指定活动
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
// POST /api/ops-super/tables/overwrite  批量覆盖多个数值表项（[{type,key,value}]）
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

export default router;
