import express from 'express';
import { db, audit } from '../db.js';
import { ok, fail, now } from '../util.js';
import { auth } from '../middleware.js';

const router = express.Router();

// 所有接口仅 superadmin 可用
router.use(async (req, res, next) => {
  if (req.user.role !== 'superadmin') {
    return fail(res, '仅超级管理员可访问数据管理接口', 403);
  }
  next();
});

// ---------- 全量数据导出 ----------
// GET /api/data/export?table=users  导出指定表为 JSON
router.get('/export', async (req, res) => {
  const { table } = req.query;
  const allowedTables = [
    'users','sessions','login_attempts','audit','missions','mission_versions','approvals',
    'players','saves','events','errors','crashes','snapshots','grant_log',
    'cdkeys','redemptions','events_config','announcements','settings','farm_tables','lottery_pool',
    'farm_rooms','farm_room_members','farm_fields','farm_visits','farm_ws_nodes','farm_ws_commands',
    'custom_roles',
  ];
  if (!table || !allowedTables.includes(table)) {
    return fail(res, '缺少 table 参数或表名不允许导出', 400);
  }
  // 防 SQL 注入：table 已在白名单中，直接拼接安全
  const rows = await db.prepare(`SELECT * FROM \`farm_${table}\``).all();
  await audit(req.user.username, 'data.export', `table:${table}`, `导出 ${rows.length} 行`);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="${table}_${now().replace(/:/g,'-')}.json"`);
  return res.json({ ok: true, table, count: rows.length, exportedAt: now(), data: rows });
});

// ---------- 全量数据导入 ----------
// POST /api/data/import  导入 JSON 数据到指定表（{ table, data: [...] }）
router.post('/import', async (req, res) => {
  const { table, data } = req.body || {};
  const allowedTables = [
    'users','sessions','login_attempts','audit','missions','mission_versions','approvals',
    'players','saves','events','errors','crashes','snapshots','grant_log',
    'cdkeys','redemptions','events_config','announcements','settings','farm_tables','lottery_pool',
    'farm_rooms','farm_room_members','farm_fields','farm_visits','farm_ws_nodes','farm_ws_commands',
    'custom_roles',
  ];
  if (!table || !allowedTables.includes(table)) {
    return fail(res, '缺少 table 参数或表名不允许导入', 400);
  }
  if (!Array.isArray(data)) {
    return fail(res, 'data 必须是数组', 400);
  }
  const conn = await db.pool.getConnection();
  let imported = 0;
  try {
    for (const row of data) {
      const keys = Object.keys(row).filter(k => k !== 'id'); // 不允许覆盖自增主键
      if (keys.length === 0) continue;
      const cols = keys.map(k => `\`${k}\``).join(',');
      const vals = keys.map(() => '?').join(',');
      const values = keys.map(k => row[k]);
      await conn.query(`INSERT INTO \`farm_${table}\` (${cols}) VALUES (${vals})`, values);
      imported++;
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  await audit(req.user.username, 'data.import', `table:${table}`, `导入 ${imported} 行`);
  return ok(res, { imported, table });
});

// ---------- 直接 SQL 执行（2 重确认） ----------
// POST /api/data/sql  执行任意 SQL（需要 confirmToken 双重确认）
router.post('/sql', async (req, res) => {
  const { sql, confirmToken } = req.body || {};
  if (!sql || !sql.trim()) {
    return fail(res, '缺少 sql', 400);
  }
  // 2 重确认：必须提供 confirmToken 为 "SUPER_SQL_CONFIRM"
  if (confirmToken !== 'SUPER_SQL_CONFIRM') {
    return fail(res, 'SQL 执行需要双重确认，请提供 confirmToken: "SUPER_SQL_CONFIRM"', 403);
  }
  // 禁止危险操作：DROP/TRUNCATE/ALTER/DELETE 整表（不带 WHERE 的 DELETE）
  const upper = sql.toUpperCase();
  const forbidden = ['DROP ', 'TRUNCATE ', 'ALTER ', 'DELETE FROM farm_', 'DELETE FROM custom_'];
  for (const f of forbidden) {
    if (upper.includes(f)) {
      return fail(res, `禁止执行包含 "${f.trim()}" 的语句`, 403);
    }
  }
  await audit(req.user.username, 'data.sql', 'sql', sql.substring(0, 500));
  try {
    const [result] = await db.pool.query(sql);
    return ok(res, { affectedRows: result.affectedRows, insertId: result.insertId });
  } catch (e) {
    return fail(res, `SQL 执行失败: ${e.message}`, 400);
  }
});

// ---------- 玩家属性批量修改 ----------
// POST /api/data/players/batch  批量修改玩家属性（{ updates: [{id, diamond, coin, heart, banned, ...}] }）
router.post('/players/batch', async (req, res) => {
  const { updates } = req.body || {};
  if (!Array.isArray(updates) || updates.length === 0) {
    return fail(res, '缺少 updates 数组', 400);
  }
  const allowedFields = ['diamond', 'coin', 'heart', 'mission', 'banned', 'ban_reason', 'disabled'];
  const conn = await db.pool.getConnection();
  let modified = 0;
  try {
    for (const u of updates) {
      const id = parseInt(u.id, 10);
      if (!id) continue;
      const sets = [];
      const vals = [];
      for (const f of allowedFields) {
        if (u[f] !== undefined) {
          sets.push(`\`${f}\`=?`);
          vals.push(u[f]);
        }
      }
      if (sets.length === 0) continue;
      vals.push(id);
      await conn.query(`UPDATE players SET ${sets.join(',')} WHERE id=?`, vals);
      modified++;
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  await audit(req.user.username, 'data.players.batch', 'players', `批量修改 ${modified} 个玩家`);
  return ok(res, { modified });
});

// ---------- 清理过期数据 ----------
// POST /api/data/cleanup  清理过期数据（{ type: 'audit'|'errors'|'crashes'|'saves', olderThanDays }）
router.post('/cleanup', async (req, res) => {
  const { type, olderThanDays } = req.body || {};
  const days = parseInt(olderThanDays, 10) || 30;
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  let deleted = 0;
  let table = '';
  switch (type) {
    case 'audit':
      table = 'audit';
      deleted = (await db.prepare('DELETE FROM audit WHERE created_at < ?').run(cutoff)).affectedRows;
      break;
    case 'errors':
      table = 'errors';
      deleted = (await db.prepare('DELETE FROM errors WHERE last_seen < ?').run(cutoff)).affectedRows;
      break;
    case 'crashes':
      table = 'crashes';
      deleted = (await db.prepare('DELETE FROM crashes WHERE created_at < ?').run(cutoff)).affectedRows;
      break;
    case 'saves':
      table = 'saves';
      deleted = (await db.prepare('DELETE FROM saves WHERE created_at < ?').run(cutoff)).affectedRows;
      break;
    default:
      return fail(res, '不支持的清理类型，支持：audit/errors/crashes/saves', 400);
  }
  await audit(req.user.username, 'data.cleanup', `table:${table}`, `清理 ${days} 天前数据 ${deleted} 行`);
  return ok(res, { deleted, table, olderThanDays });
});

export default router;
