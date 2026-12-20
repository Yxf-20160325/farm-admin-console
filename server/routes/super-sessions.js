import express from 'express';
import { db, audit } from '../db.js';
import { ok, fail, now } from '../util.js';
import { auth } from '../middleware.js';

const router = express.Router();

// 所有接口仅 superadmin 可用
router.use(async (req, res, next) => {
  if (req.user.role !== 'superadmin') {
    return fail(res, '仅超级管理员可访问会话强制下线接口', 403);
  }
  next();
});

// GET /api/super/sessions  查看所有活跃会话（按账号分组）
router.get('/', async (req, res) => {
  const sql = `SELECT s.token, s.user_id, s.created_at, s.expires_at,
           u.username, u.role, u.disabled
           FROM sessions s
           JOIN users u ON u.id = s.user_id
           WHERE s.expires_at > ?
           ORDER BY u.username, s.created_at DESC`;
  const rows = await db.prepare(sql).all(now());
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

// DELETE /api/super/sessions/:token  踢出单个会话（superadmin 可踢任意会话）
router.delete('/:token', async (req, res) => {
  const { token } = req.params;
  const row = await db.prepare('SELECT user_id FROM sessions WHERE token=?').get(token);
  if (!row) return fail(res, '会话不存在', 404);
  await db.prepare('DELETE FROM sessions WHERE token=?').run(token);
  await audit(req.user.username, 'super.session.kick', `token:${token}`, `user:${row.user_id}`);
  return ok(res, { kicked: true });
});

// DELETE /api/super/sessions/user/:userId  踢出某用户的全部会话
router.delete('/user/:userId', async (req, res) => {
  const userId = parseInt(req.params.userId, 10);
  const u = await db.prepare('SELECT username FROM users WHERE id=?').get(userId);
  if (!u) return fail(res, '用户不存在', 404);
  const result = await db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
  await audit(req.user.username, 'super.session.kick_all', `user:${userId}`, `踢出 ${result.changes || 0} 个会话`);
  return ok(res, { kicked: result.changes || 0, username: u.username });
});

export default router;
