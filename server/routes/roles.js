import express from 'express';
import { db, audit } from '../db.js';
import { ok, fail, now } from '../util.js';
import { auth, PERMISSIONS, hasPerm } from '../middleware.js';

const router = express.Router();

// 所有接口仅 superadmin 可用
router.use(async (req, res, next) => {
  if (req.user.role !== 'superadmin') {
    return fail(res, '仅超级管理员可访问自定义角色接口', 403);
  }
  next();
});

// 确保 custom_roles 表存在
async function ensureCustomRolesTable() {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS custom_roles (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(64) UNIQUE NOT NULL,
      permissions TEXT NOT NULL DEFAULT '[]',
      description TEXT,
      created_at VARCHAR(40) NOT NULL,
      updated_at VARCHAR(40) NOT NULL
    )
  `).run();
}

// GET /api/roles  列出所有自定义角色
router.get('/', async (req, res) => {
  await ensureCustomRolesTable();
  const rows = await db.prepare('SELECT * FROM custom_roles ORDER BY id DESC').all();
  return ok(res, rows.map(r => ({
    id: r.id,
    name: r.name,
    permissions: JSON.parse(r.permissions || '[]'),
    description: r.description || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  })));
});

// POST /api/roles  创建自定义角色
router.post('/', async (req, res) => {
  const { name, permissions, description } = req.body || {};
  if (!name || !Array.isArray(permissions)) {
    return fail(res, '缺少 name 或 permissions', 400);
  }
  await ensureCustomRolesTable();
  const exists = await db.prepare('SELECT 1 FROM custom_roles WHERE name=?').get(name);
  if (exists) return fail(res, '角色名称已存在', 409);
  const t = now();
  await db.prepare(
    'INSERT INTO custom_roles(name,permissions,description,created_at,updated_at) VALUES(?,?,?,?,?)'
  ).run(name, JSON.stringify(permissions || []), description || '', t, t);
  await audit(req.user.username, 'role.create', `role:${name}`, JSON.stringify(permissions));
  return ok(res, { created: true, name });
});

// PUT /api/roles/:id  更新自定义角色
router.put('/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { name, permissions, description } = req.body || {};
  await ensureCustomRolesTable();
  const row = await db.prepare('SELECT * FROM custom_roles WHERE id=?').get(id);
  if (!row) return fail(res, '角色不存在', 404);
  const t = now();
  await db.prepare(
    'UPDATE custom_roles SET name=?,permissions=?,description=?,updated_at=? WHERE id=?'
  ).run(name || row.name, permissions != null ? JSON.stringify(permissions) : row.permissions, description != null ? description : row.description, t, id);
  await audit(req.user.username, 'role.update', `role:${id}`, JSON.stringify({ name, permissions, description }));
  return ok(res, { updated: true });
});

// DELETE /api/roles/:id  删除自定义角色
router.delete('/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  await ensureCustomRolesTable();
  const row = await db.prepare('SELECT * FROM custom_roles WHERE id=?').get(id);
  if (!row) return fail(res, '角色不存在', 404);
  // 防止删除正在被用户使用的角色
  const usersUsing = await db.prepare('SELECT COUNT(*) n FROM users WHERE role=?').get(row.name);
  if (usersUsing.n > 0) {
    return fail(res, `有 ${usersUsing.n} 个用户正使用此角色，无法删除`, 400);
  }
  await db.prepare('DELETE FROM custom_roles WHERE id=?').run(id);
  await audit(req.user.username, 'role.delete', `role:${id}:${row.name}`, '');
  return ok(res, { deleted: true });
});

// GET /api/roles/builtin  内置权限列表（供前端选择）
router.get('/builtin', async (req, res) => {
  const builtin = Object.entries(PERMISSIONS).map(([role, perms]) => ({
    name: role,
    permissions: perms.includes('*') ? ['*'] : perms,
    builtin: true,
  }));
  return ok(res, builtin);
});

export default router;
