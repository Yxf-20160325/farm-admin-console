import express from 'express';
import { db, audit } from '../db.js';
import { ok, fail, now } from '../util.js';
import { auth } from '../middleware.js';

const router = express.Router();

// 会话管理：超级管理员可见全部；admin 仅可见自身会话
router.use(async (req, res, next) => {
  if (req.user.role !== 'superadmin' && req.user.role !== 'admin') {
    return fail(res, '仅超级管理员或管理员可访问会话管理', 403);
  }
  next();
});

// GET /api/sessions  按账号分组查看活跃会话
router.get('/', async (req, res) => {
  const isSuperadmin = req.user.role === 'superadmin';
  let sql = `SELECT s.token, s.user_id, s.created_at, s.expires_at,
           u.username, u.role, u.disabled
           FROM sessions s
           JOIN users u ON u.id = s.user_id
           WHERE s.expires_at > ?`;
  const params = [now()];
  if (!isSuperadmin) {
    sql += ' AND u.id = ?';
    params.push(req.user.id);
  }
  sql += ' ORDER BY u.username, s.created_at DESC';
  const rows = await db.prepare(sql).all(...params);

  const groups = {};
  for (const r of rows) {
    const key = r.user_id;
    if (!groups[key]) {
      groups[key] = {
        userId: r.user_id,
        username: r.username,
        role: r.role,
        disabled: !!r.disabled,
        sessions: [],
      };
    }
    groups[key].sessions.push({
      token: r.token,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
    });
  }
  return ok(res, Object.values(groups));
});

// DELETE /api/sessions/:token  踢出单个会话
router.delete('/:token', async (req, res) => {
  const { token } = req.params;
  const row = await db.prepare('SELECT user_id FROM sessions WHERE token=?').get(token);
  if (!row) return fail(res, '会话不存在', 404);
  if (req.user.role !== 'superadmin' && row.user_id !== req.user.id) {
    return fail(res, '只能踢出自己的会话', 403);
  }
  await db.prepare('DELETE FROM sessions WHERE token=?').run(token);
  await audit(req.user.username, 'session.kick', `token:${token}`, `user:${row.user_id}`);
  return ok(res, { kicked: true });
});

// DELETE /api/sessions/user/:userId  踢出某用户的所有会话（仅超级管理员）
router.delete('/user/:userId', async (req, res) => {
  if (req.user.role !== 'superadmin') {
    return fail(res, '仅超级管理员可踢出其他用户的全部会话', 403);
  }
  const userId = parseInt(req.params.userId, 10);
  const u = await db.prepare('SELECT username FROM users WHERE id=?').get(userId);
  if (!u) return fail(res, '用户不存在', 404);
  const result = await db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
  await audit(req.user.username, 'session.kick_all', `user:${userId}`, `踢出 ${result.changes || 0} 个会话`);
  return ok(res, { kicked: result.changes || 0, username: u.username });
});

export default router;
