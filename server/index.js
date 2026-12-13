import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { db, audit, DATA_DIR, BACKUP_DIR, DB_PATH } from './db.js';
import {
  ok, fail, hashPassword, verifyPassword, newToken, now, today,
  jsonParse, jsonStringify, toCSV, randomCode, paginate,
} from './util.js';
import { xmlToForm, formToXml, validateXML } from './xml.js';
await import('./backup-scheduler.js');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '20mb' }));

// ============ 认证 / 权限中间件（共享） ============
import { auth, clientAuth, PERMISSIONS } from './middleware.js';

// ============ 健康检查 & 静态前端 ============
app.get('/api/health', (_, res) => ok(res, { status: 'ok', time: now() }));
const distDir = path.resolve(__dirname, '../dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
}

// ============ 认证 ============
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(String(username || ''));
  if (!u || u.disabled || !verifyPassword(password, u.password_hash)) return fail(res, '用户名或密码错误', 401);
  const token = newToken();
  db.prepare('INSERT INTO sessions(token,user_id,created_at) VALUES(?,?,?)').run(token, u.id, now());
  audit(u.username, 'login', 'auth', '登录成功');
  return ok(res, { token, role: u.role, username: u.username, mustChangePassword: !!u.must_change_password });
});
app.post('/api/auth/change-password', auth(), (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  if (!verifyPassword(oldPassword, req.user.password_hash)) return fail(res, '原密码错误');
  if (!newPassword || String(newPassword).length < 6) return fail(res, '新密码至少 6 位');
  db.prepare('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?')
    .run(hashPassword(newPassword), req.user.id);
  audit(req.user.username, 'change-password', 'auth', '修改密码');
  return ok(res, { changed: true });
});
app.get('/api/auth/me', auth(), (req, res) => {
  return ok(res, {
    id: req.user.id, username: req.user.username, role: req.user.role,
    permissions: PERMISSIONS[req.user.role] || [],
    mustChangePassword: !!req.user.must_change_password,
  });
});
app.post('/api/auth/logout', auth(), (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token=?').run(req.token);
  return ok(res, { loggedOut: true });
});

// ============ 关卡配置 ============
app.get('/api/missions', auth('missions'), (req, res) => {
  const rows = db.prepare(`SELECT level, version, published_version, form_json, published_form_json, updated_at FROM missions ORDER BY level`).all();
  const items = rows.map(r => {
    // 列表优先展示当前草稿表单；未发布时也显示真实数值，而不是空白。
    const f = jsonParse(r.form_json, {}) || jsonParse(r.published_form_json, {}) || {};
    return {
      level: r.level, version: r.version, publishedVersion: r.published_version,
      startMoney: f.target?.startMoney ?? 0,
      targetMoney: f.target?.targetMoney ?? 0,
      maxTime: f.target?.maxTime ?? 0,
      updatedAt: r.updated_at,
      published: r.published_version > 0,
    };
  });
  return ok(res, items);
});
app.get('/api/missions/active', auth('missions'), (req, res) => {
  const rows = db.prepare('SELECT level,published_version,published_xml,published_form_json FROM missions WHERE published_version>0 ORDER BY level').all();
  const out = {};
  for (const r of rows) out[r.level] = { version: r.published_version, xml: r.published_xml, form: jsonParse(r.published_form_json, {}) };
  return ok(res, out);
});
app.get('/api/missions/:level', auth('missions'), (req, res) => {
  const level = parseInt(req.params.level, 10);
  let m = db.prepare('SELECT * FROM missions WHERE level=?').get(level);
  if (!m) {
    // 首次打开：优先读仓库内 config/missions（部署环境），
    // 再退回原项目 Assets 路径（本地开发）。找到后导入数据库。
    const candidates = [
      path.resolve(__dirname, `../config/missions/DataMission${level}.xml`),
      path.resolve(__dirname, `../../Assets/Resources/Mission/DataMission${level}.xml`),
    ];
    let xml = null;
    for (const src of candidates) {
      if (fs.existsSync(src)) { xml = fs.readFileSync(src, 'utf8'); break; }
    }
    if (!xml) return fail(res, `第 ${level} 关不存在：未找到 DataMission${level}.xml`, 404);
    const form = xmlToForm(xml);
    db.prepare(`INSERT INTO missions(level,xml,form_json,version,updated_at) VALUES(?,?,?,1,?)`)
      .run(level, xml, jsonStringify(form), now());
    m = db.prepare('SELECT * FROM missions WHERE level=?').get(level);
  }
  const versions = db.prepare('SELECT id,version,author,note,published,created_at FROM mission_versions WHERE level=? ORDER BY id DESC').all(level)
    .map(v => ({ id: v.id, version: v.version, author: v.author, note: v.note, published: !!v.published, createdAt: v.created_at }));
  return ok(res, {
    level, xml: m.xml, form: jsonParse(m.form_json, {}), version: m.version,
    publishedVersion: m.published_version, versions,
  });
});
app.post('/api/missions/:level/validate', auth('missions'), (req, res) => {
  const { xml } = req.body || {};
  if (!xml) return fail(res, '缺少 xml');
  return ok(res, validateXML(xml));
});
app.put('/api/missions/:level', auth('missions'), (req, res) => {
  const level = parseInt(req.params.level, 10);
  const { xml, form, note } = req.body || {};
  if (!xml) return fail(res, '缺少 xml');
  const v = validateXML(xml);
  if (!v.ok) return fail(res, 'XML 校验失败：' + v.errors.join('; '));
  const m = db.prepare('SELECT * FROM missions WHERE level=?').get(level);
  if (!m) return fail(res, '关卡不存在', 404);
  const newVersion = m.version + 1;
  const formJson = jsonStringify(form || xmlToForm(xml));
// 保存草稿：更新当前内容并追加一个不可变版本，便于回滚与审计。
  db.prepare(`UPDATE missions SET xml=?,form_json=?,version=?,updated_at=? WHERE level=?`)
    .run(xml, formJson, newVersion, now(), level);
  db.prepare(`INSERT INTO mission_versions(level,version,xml,form_json,author,note,created_at) VALUES(?,?,?,?,?,?,?)`)
    .run(level, newVersion, xml, formJson, req.user.username, note || '', now());
  audit(req.user.username, 'mission.save', `level:${level}`, `保存草稿 v${newVersion}${note ? ' - ' + note : ''}`);
  return ok(res, { level, version: newVersion });
});
app.get('/api/missions/:level/versions', auth('missions'), (req, res) => {
  const level = parseInt(req.params.level, 10);
  const rows = db.prepare('SELECT id,version,author,note,published,created_at FROM mission_versions WHERE level=? ORDER BY id DESC').all(level);
  return ok(res, rows.map(v => ({ id: v.id, version: v.version, author: v.author, note: v.note, published: !!v.published, createdAt: v.created_at })));
});
app.post('/api/missions/:level/rollback', auth('missions'), (req, res) => {
  const level = parseInt(req.params.level, 10);
  const vid = parseInt(req.body?.versionId, 10);
  const v = db.prepare('SELECT * FROM mission_versions WHERE id=? AND level=?').get(vid, level);
  if (!v) return fail(res, '版本不存在', 404);
  db.prepare('UPDATE missions SET xml=?,form_json=?,version=version+1,updated_at=? WHERE level=?')
    .run(v.xml, v.form_json, now(), level);
  audit(req.user.username, 'mission.rollback', `level:${level}`, `回滚到 v${v.version}`);
  return ok(res, { rolledBackTo: v.version });
});
app.post('/api/missions/:level/publish', auth('missions'), (req, res) => {
  const level = parseInt(req.params.level, 10);
  const vid = parseInt(req.body?.versionId, 10);
  let v;
  if (vid) v = db.prepare('SELECT * FROM mission_versions WHERE id=? AND level=?').get(vid, level);
  else v = db.prepare('SELECT * FROM mission_versions WHERE level=? ORDER BY id DESC LIMIT 1').get(level);
  if (!v) return fail(res, '没有可发布的版本', 404);
  if (req.user.role === 'admin') {
    db.prepare(`UPDATE missions SET published_version=?,published_xml=?,published_form_json=? WHERE level=?`)
      .run(v.version, v.xml, v.form_json, level);
    db.prepare('UPDATE mission_versions SET published=1 WHERE id=?').run(v.id);
    audit(req.user.username, 'mission.publish', `level:${level}`, `直接发布 v${v.version}`);
    return ok(res, { published: v.version, direct: true });
  }
  db.prepare(`INSERT INTO approvals(type,target,version_id,payload_json,submitter,status,created_at)
              VALUES('mission_publish',?,?,?,?,'pending',?)`)
    .run(`level:${level}`, v.id, jsonStringify({ level, version: v.version }), req.user.username, now());
  audit(req.user.username, 'mission.publish_request', `level:${level}`, `申请发布 v${v.version}`);
  return ok(res, { submitted: true, version: v.version });
});
app.post('/api/missions/import', auth('missions'), (req, res) => {
  const level = parseInt(req.body?.level, 10);
  const xml = req.body?.xml;
  const note = req.body?.note || '导入';
  if (!level || !xml) return fail(res, '缺少 level 或 xml');
  const v = validateXML(xml);
  if (!v.ok) return fail(res, 'XML 校验失败：' + v.errors.join('; '));
  const form = xmlToForm(xml);
  const exists = db.prepare('SELECT level FROM missions WHERE level=?').get(level);
  if (exists) {
    const nv = exists.version + 1;
    db.prepare('UPDATE missions SET xml=?,form_json=?,version=?,updated_at=? WHERE level=?').run(xml, jsonStringify(form), nv, now(), level);
    db.prepare('INSERT INTO mission_versions(level,version,xml,form_json,author,note,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(level, nv, xml, jsonStringify(form), req.user.username, note, now());
  } else {
    db.prepare('INSERT INTO missions(level,xml,form_json,version,updated_at) VALUES(?,?,?,1,?)').run(level, xml, jsonStringify(form), now());
    db.prepare('INSERT INTO mission_versions(level,version,xml,form_json,author,note,created_at) VALUES(1,?,?,?,?,?)')
      .run(level, xml, jsonStringify(form), req.user.username, note, now());
  }
  audit(req.user.username, 'mission.import', `level:${level}`, note);
  return ok(res, { level });
});

// 继续加载子路由模块
const subroutes = [
  ['./routes/players.js', '/api/players'],
  ['./routes/analytics.js', '/api/analytics'],
  ['./routes/cdkeys.js', '/api/cdkeys'],
  ['./routes/ops.js', '/api'],
  ['./routes/client.js', '/api/client'],
];
for (const [mod, base] of subroutes) {
  const router = (await import(mod)).default;
  app.use(base, router);
}

// 客户端公开接口挂在 /api 根（redeem）
const redeemRouter = (await import('./routes/redeem.js')).default;
app.use('/api', redeemRouter);

// 全局错误处理
app.use((err, req, res, next) => {
  console.error('[error]', err);
  if (res.headersSent) return next(err);
  return fail(res, err?.message || '服务器内部错误', 500);
});

const PORT = process.env.PORT || 8787;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`[farm-admin] API 已启动: http://0.0.0.0:${PORT}`);
});
