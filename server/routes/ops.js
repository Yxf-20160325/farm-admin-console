import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, audit, BACKUP_DIR, DB_PATH } from '../db.js';
import { ok, fail, now, hashPassword, jsonParse, jsonStringify, paginate } from '../util.js';
import { auth, PERMISSIONS } from '../middleware.js';

const router = express.Router();

// ---------- 用户管理 ----------
router.get('/users', auth(), (req, res) => {
  const rows = db.prepare('SELECT id,username,role,disabled,must_change_password,created_at FROM users ORDER BY id').all();
  return ok(res, rows.map(u => ({
    id: u.id, username: u.username, role: u.role, disabled: !!u.disabled,
    mustChangePassword: !!u.must_change_password, permissions: PERMISSIONS[u.role] || [], createdAt: u.created_at,
  })));
});
router.post('/users', auth(), (req, res) => {
  if (req.user.role !== 'admin') return fail(res, '仅管理员可管理账号', 403);
  const { username, password, role } = req.body || {};
  if (!username || !password || !['admin', 'planner', 'support', 'ops'].includes(role)) return fail(res, '参数错误');
  if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) return fail(res, '用户名已存在');
  db.prepare('INSERT INTO users(username,password_hash,role,disabled,must_change_password,created_at) VALUES(?,?,?,0,1,?)')
    .run(username, hashPassword(password), role, now());
  audit(req.user.username, 'user.create', username, role);
  return ok(res, { created: true });
});
router.put('/users/:id', auth(), (req, res) => {
  if (req.user.role !== 'admin') return fail(res, '仅管理员可管理账号', 403);
  const id = parseInt(req.params.id, 10);
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  if (!u) return fail(res, '用户不存在', 404);
  const { role, disabled, password } = req.body || {};
  if (role && ['admin', 'planner', 'support', 'ops'].includes(role)) db.prepare('UPDATE users SET role=? WHERE id=?').run(role, id);
  if (disabled != null) db.prepare('UPDATE users SET disabled=? WHERE id=?').run(disabled ? 1 : 0, id);
  if (password) db.prepare('UPDATE users SET password_hash=?,must_change_password=1 WHERE id=?').run(hashPassword(password), id);
  audit(req.user.username, 'user.update', u.username, JSON.stringify({ role, disabled }));
  return ok(res, { updated: true });
});
router.delete('/users/:id', auth(), (req, res) => {
  if (req.user.role !== 'admin') return fail(res, '仅管理员可管理账号', 403);
  const id = parseInt(req.params.id, 10);
  if (id === req.user.id) return fail(res, '不能删除自己');
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  if (!u) return fail(res, '用户不存在', 404);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
  db.prepare('DELETE FROM users WHERE id=?').run(id);
  audit(req.user.username, 'user.delete', u.username, '');
  return ok(res, { deleted: true });
});

// ---------- 审计 ----------
router.get('/audit', auth(), (req, res) => {
  const { page, limit, offset } = paginate(req.query);
  const q = `%${String(req.query.q || '').trim()}%`;
  const total = db.prepare('SELECT COUNT(*) n FROM audit WHERE actor LIKE ? OR action LIKE ? OR target LIKE ?').get(q, q, q).n;
  const rows = db.prepare('SELECT * FROM audit WHERE actor LIKE ? OR action LIKE ? OR target LIKE ? ORDER BY id DESC LIMIT ? OFFSET ?').all(q, q, q, limit, offset);
  return ok(res, {
    total, page,
    items: rows.map(a => ({ id: a.id, actor: a.actor, action: a.action, target: a.target, detail: a.detail, createdAt: a.created_at })),
  });
});

// ---------- 审批 ----------
router.get('/approvals', auth('approvals'), (req, res) => {
  const rows = db.prepare(`SELECT * FROM approvals ORDER BY
    CASE status WHEN 'pending' THEN 0 ELSE 1 END, id DESC`).all();
  return ok(res, rows.map(a => ({
    id: a.id, type: a.type, target: a.target, versionId: a.version_id,
    payload: jsonParse(a.payload_json, {}), submitter: a.submitter,
    status: a.status, reason: a.reason, createdAt: a.created_at,
  })));
});
router.post('/approvals/:id/approve', auth('approvals'), (req, res) => {
  if (req.user.role !== 'admin') return fail(res, '仅管理员可审批', 403);
  const id = parseInt(req.params.id, 10);
  const a = db.prepare('SELECT * FROM approvals WHERE id=?').get(id);
  if (!a || a.status !== 'pending') return fail(res, '审批单不存在或已处理', 404);
  const payload = jsonParse(a.payload_json, {});
  if (a.type === 'mission_publish' && a.version_id) {
    const v = db.prepare('SELECT * FROM mission_versions WHERE id=?').get(a.version_id);
    if (!v) return fail(res, '版本不存在', 404);
    db.prepare('UPDATE missions SET published_version=?,published_xml=?,published_form_json=? WHERE level=?')
      .run(v.version, v.xml, v.form_json, payload.level);
    db.prepare('UPDATE mission_versions SET published=1 WHERE id=?').run(v.id);
  }
  db.prepare(`UPDATE approvals SET status='approved',reason=? WHERE id=?`).run(req.body?.reason || '', id);
  audit(req.user.username, 'approval.approve', `approval:${id}`, a.target);
  return ok(res, { approved: true });
});
router.post('/approvals/:id/reject', auth('approvals'), (req, res) => {
  if (req.user.role !== 'admin') return fail(res, '仅管理员可审批', 403);
  const id = parseInt(req.params.id, 10);
  const a = db.prepare('SELECT * FROM approvals WHERE id=?').get(id);
  if (!a || a.status !== 'pending') return fail(res, '审批单不存在或已处理', 404);
  db.prepare(`UPDATE approvals SET status='rejected',reason=? WHERE id=?`).run(req.body?.reason || '', id);
  audit(req.user.username, 'approval.reject', `approval:${id}`, req.body?.reason || '');
  return ok(res, { rejected: true });
});

// ---------- 设置 ----------
router.get('/settings', auth('settings'), (req, res) => {
  const rows = db.prepare('SELECT key,value FROM settings ORDER BY key').all();
  const out = {};
  for (const r of rows) out[r.key] = r.value;
  return ok(res, out);
});
router.put('/settings', auth('settings'), (req, res) => {
  const body = req.body || {};
  for (const [key, value] of Object.entries(body)) {
    db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
  }
  audit(req.user.username, 'settings.update', 'settings', Object.keys(body).join(','));
  return ok(res, { updated: true });
});

// ---------- 备份 ----------
router.get('/backups', auth('backups'), (req, res) => {
  const files = fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.db')).sort().reverse();
  return ok(res, files.map(f => {
    const st = fs.statSync(path.join(BACKUP_DIR, f));
    return { name: f, size: st.size, createdAt: st.mtime.toISOString() };
  }));
});
router.post('/backups', auth('backups'), (req, res) => {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `farm-${stamp}.db`;
  const dest = path.join(BACKUP_DIR, name);
  fs.copyFileSync(DB_PATH, dest);
  audit(req.user.username, 'backup.create', name, '');
  return ok(res, { name });
});
router.get('/backups/:name/download', auth('backups'), (req, res) => {
  const name = path.basename(req.params.name);
  const file = path.join(BACKUP_DIR, name);
  if (!fs.existsSync(file)) return fail(res, '备份不存在', 404);
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  return res.sendFile(file);
});
router.post('/backups/:name/restore', auth('backups'), (req, res) => {
  if (req.user.role !== 'admin') return fail(res, '仅管理员可恢复备份', 403);
  const name = path.basename(req.params.name);
  const file = path.join(BACKUP_DIR, name);
  if (!fs.existsSync(file)) return fail(res, '备份不存在', 404);
  // 先备份当前库
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.copyFileSync(DB_PATH, path.join(BACKUP_DIR, `before-restore-${stamp}.db`));
  fs.copyFileSync(file, DB_PATH);
  audit(req.user.username, 'backup.restore', name, '');
  return ok(res, { restored: true, note: '数据库已替换，请重启服务以重载连接' });
});

// ---------- 活动配置 ----------
router.get('/events', auth('events'), (req, res) => {
  return ok(res, db.prepare('SELECT * FROM events_config ORDER BY id DESC').all().map(toEvent));
});
router.post('/events', auth('events'), (req, res) => {
  const b = req.body || {};
  if (!b.title) return fail(res, '标题必填');
  const r = db.prepare('INSERT INTO events_config(title,type,config_json,start_at,end_at,enabled,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(b.title, b.type || 'double_reward', jsonStringify(b.config || {}), b.startAt || null, b.endAt || null, b.enabled ? 1 : 0, now());
  audit(req.user.username, 'event.create', b.title, '');
  return ok(res, { id: Number(r.lastInsertRowid) });
});
router.put('/events/:id', auth('events'), (req, res) => {
  const id = parseInt(req.params.id, 10);
  const b = req.body || {};
  db.prepare('UPDATE events_config SET title=?,type=?,config_json=?,start_at=?,end_at=?,enabled=? WHERE id=?')
    .run(b.title, b.type || 'double_reward', jsonStringify(b.config || {}), b.startAt || null, b.endAt || null, b.enabled ? 1 : 0, id);
  audit(req.user.username, 'event.update', `event:${id}`, '');
  return ok(res, { updated: true });
});
router.delete('/events/:id', auth('events'), (req, res) => {
  const id = parseInt(req.params.id, 10);
  db.prepare('DELETE FROM events_config WHERE id=?').run(id);
  audit(req.user.username, 'event.delete', `event:${id}`, '');
  return ok(res, { deleted: true });
});
function toEvent(e) {
  return { id: e.id, title: e.title, type: e.type, config: jsonParse(e.config_json, {}), startAt: e.start_at, endAt: e.end_at, enabled: !!e.enabled, createdAt: e.created_at };
}

// ---------- 公告 ----------
router.get('/announcements', auth('announcements'), (req, res) => {
  return ok(res, db.prepare('SELECT * FROM announcements ORDER BY id DESC').all().map(toAnn));
});
router.post('/announcements', auth('announcements'), (req, res) => {
  const b = req.body || {};
  if (!b.title) return fail(res, '标题必填');
  const r = db.prepare('INSERT INTO announcements(title,content,banner_url,start_at,end_at,enabled,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(b.title, b.content || '', b.bannerUrl || null, b.startAt || null, b.endAt || null, b.enabled ? 1 : 0, now());
  audit(req.user.username, 'announcement.create', b.title, '');
  return ok(res, { id: Number(r.lastInsertRowid) });
});
router.put('/announcements/:id', auth('announcements'), (req, res) => {
  const id = parseInt(req.params.id, 10);
  const b = req.body || {};
  db.prepare('UPDATE announcements SET title=?,content=?,banner_url=?,start_at=?,end_at=?,enabled=? WHERE id=?')
    .run(b.title, b.content || '', b.bannerUrl || null, b.startAt || null, b.endAt || null, b.enabled ? 1 : 0, id);
  audit(req.user.username, 'announcement.update', `announcement:${id}`, '');
  return ok(res, { updated: true });
});
router.delete('/announcements/:id', auth('announcements'), (req, res) => {
  const id = parseInt(req.params.id, 10);
  db.prepare('DELETE FROM announcements WHERE id=?').run(id);
  audit(req.user.username, 'announcement.delete', `announcement:${id}`, '');
  return ok(res, { deleted: true });
});
function toAnn(a) {
  return { id: a.id, title: a.title, content: a.content, bannerUrl: a.banner_url, startAt: a.start_at, endAt: a.end_at, enabled: !!a.enabled, createdAt: a.created_at };
}

export default router;
