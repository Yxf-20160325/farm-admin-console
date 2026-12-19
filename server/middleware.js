import { db, audit } from './db.js';
import { now, fail } from './util.js';

export const PERMISSIONS = {
  admin: ['*'],
  superadmin: ['*'],
  planner: ['missions', 'approvals', 'analytics'],
  support: ['players', 'cdkeys.read', 'analytics'],
  ops: ['cdkeys', 'events', 'announcements', 'analytics', 'settings', 'backups', 'approvals', 'multiplayer', 'tables', 'lottery'],
};

export function hasPerm(user, perm) {
  if (!user) return false;
  const p = PERMISSIONS[user.role] || [];
  if (p.includes('*')) return true;
  if (p.includes(perm)) return true;
  if (perm.endsWith('.write') && p.includes(perm.slice(0, -6))) return true;
  return false;
}

export function auth(perm) {
  return async (req, res, next) => {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    const row = token ? await db.prepare(`SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?`).get(token) : null;
    if (!row) return fail(res, '未登录或登录已过期', 401);
    if (row.expires_at && new Date(row.expires_at) <= new Date()) {
      await db.prepare('DELETE FROM sessions WHERE token=?').run(token);
      return fail(res, '会话已过期，请重新登录', 401);
    }
    if (row.disabled) return fail(res, '账号已禁用', 403);
    if (perm && !hasPerm(row, perm)) return fail(res, '没有权限执行此操作', 403);
    req.user = row;
    req.token = token;
    next();
  };
}

export async function clientAuth(req, res, next) {
  const raw = req.body?.playerId ?? req.query?.playerId ?? req.headers['x-player-id'];
  const id = parseInt(raw, 10);
  if (!id) return fail(res, '缺少 playerId', 401);
  const p = await db.prepare('SELECT * FROM players WHERE id=?').get(id);
  if (!p) return fail(res, '玩家不存在', 404);
  req.player = p;
  next();
}

export async function auditAction(req, action, target, detail = '') {
  await audit(req.user?.username || 'system', action, target, detail);
}
