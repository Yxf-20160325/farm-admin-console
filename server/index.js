import express from 'express';
import { patchAsyncErrors } from './async-wrap.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, audit } from './db.js';
import {
  ok, fail, hashPassword, verifyPassword, newToken, now,
  jsonParse, jsonStringify,
} from './util.js';
import { xmlToForm, validateXML } from './xml.js';
import { auth, PERMISSIONS } from './middleware.js';

import { start as startFarmWs } from './ws-farm.js';
// Express 4 不捕获 async handler 抛出的异常；兜底记录并阻止进程退出。
process.on('unhandledRejection', (err) => {
  console.error('[unhandledRejection]', err?.message || err);
});
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err?.message || err);
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
patchAsyncErrors(express);
const app = express();
app.disable('x-powered-by');
// Body 限制：绝大多数 API 走 100kb；仅关卡 XML 和客户端上报（crash/save）允许 20mb
app.use('/api/missions', express.json({ limit: '20mb' }));
app.use('/api/client', express.json({ limit: '20mb' }));
app.use(express.json({ limit: '100kb' }));
// 简单 CORS 中间件（避免新增 npm 依赖；生产环境可收紧 origin）
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});


// ============ 健康检查 & 静态前端 ============
app.get('/api/health', async (req, res) => ok(res, { status: 'ok', time: now(), version: 'v-mysql-fix2-20261213' }));
// OpenAPI 契约
app.get('/api/openapi.json', async (req, res) => {
  res.json({
    openapi: '3.0.0',
    info: { title: 'Farm Admin Console API', version: '1.0.0' },
    servers: [{ url: '/api' }],
    paths: {
      '/auth/login': { post: { summary: '管理后台登录' } },
      '/auth/me': { get: { summary: '当前用户信息' } },
      '/missions': { get: { summary: '关卡列表' } },
      '/missions/{level}': { get: { summary: '关卡详情' }, put: { summary: '保存关卡草稿' } },
      '/players': { get: { summary: '玩家列表' } },
      '/players/{id}/grant': { post: { summary: '发放奖励' } },
      '/cdkeys': { get: { summary: 'CDKEY 列表' }, post: { summary: '生成 CDKEY' } },
      '/analytics/overview': { get: { summary: '运营概览' } },
      '/analytics/funnel': { get: { summary: '关卡漏斗' } },
      '/analytics/economy': { get: { summary: '货币流水' } },
      '/client/event': { post: { summary: '客户端事件上报' } },
      '/client/save': { post: { summary: '客户端存档上报' } },
      '/sessions': { get: { summary: '会话列表（超级管理员）' }, delete: { summary: '踢出会话' } },
      '/sessions/{token}': { delete: { summary: '踢出单个会话' } },
      '/sessions/user/{userId}': { delete: { summary: '踢出某用户全部会话' } },
    }
  });
});
const distDir = path.resolve(__dirname, '../dist');
if (fs.existsSync(distDir)) app.use(express.static(distDir));

// ============ 认证 ============
app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body || {};
  const name = String(username || '').trim();
  const u = await db.prepare('SELECT * FROM users WHERE username=?').get(name);

  // 连续失败锁定：最近 1 小时内 5 次失败即拒绝
  const failRows = await db.prepare('SELECT COUNT(*) n FROM login_attempts WHERE username=? AND success=0 AND created_at > DATE_SUB(?, INTERVAL 1 HOUR)').all(name, now());
  const recentFails = (failRows && failRows[0] && failRows[0].n) || 0;
  if (recentFails >= 5) {
    await db.prepare('INSERT INTO login_attempts(username,success,created_at) VALUES(?,0,?)').run(name, now());
    return fail(res, '连续登录失败次数过多，账号暂时锁定，请1小时后重试', 403);
  }

  const okPwd = u && !u.disabled && verifyPassword(password, u.password_hash);
  await db.prepare('INSERT INTO login_attempts(username,success,created_at) VALUES(?,?,?)').run(name, okPwd ? 1 : 0, now());

  if (!okPwd) return fail(res, '用户名或密码错误', 401);

  const token = newToken();
  const exp = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await db.prepare('INSERT INTO sessions(token,user_id,created_at,expires_at) VALUES(?,?,?,?)').run(token, u.id, now(), exp);
  await audit(u.username, 'login', 'auth', '登录成功');
  return ok(res, { token, role: u.role, username: u.username, mustChangePassword: !!u.must_change_password });
});
app.post('/api/auth/change-password', auth(), async (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  if (!verifyPassword(oldPassword, req.user.password_hash)) return fail(res, '原密码错误');
  if (!newPassword || String(newPassword).length < 8) return fail(res, '新密码至少 8 位');
  if (!/[A-Za-z]/.test(String(newPassword)) || !/[0-9]/.test(String(newPassword))) return fail(res, '新密码需同时包含字母和数字');
  await db.prepare('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?')
    .run(hashPassword(newPassword), req.user.id);
  await audit(req.user.username, 'change-password', 'auth', '修改密码');
  return ok(res, { changed: true });
});
app.get('/api/auth/me', auth(), async (req, res) => ok(res, {
  id: req.user.id, username: req.user.username, role: req.user.role,
  permissions: PERMISSIONS[req.user.role] || [],
  mustChangePassword: !!req.user.must_change_password,
}));
app.post('/api/auth/logout', auth(), async (req, res) => {
  await db.prepare('DELETE FROM sessions WHERE token=?').run(req.token);
  return ok(res, { loggedOut: true });
});

// ============ 关卡配置 ============
app.get('/api/missions', auth('missions'), async (req, res) => {
  const rows = await db.prepare('SELECT level, version, published_version, form_json, published_form_json, updated_at FROM missions ORDER BY level').all();
  const items = rows.map(r => {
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
app.get('/api/missions/active', auth('missions'), async (req, res) => {
  const rows = await db.prepare('SELECT level,published_version,published_xml,published_form_json FROM missions WHERE published_version>0 ORDER BY level').all();
  const out = {};
  for (const r of rows) out[r.level] = { version: r.published_version, xml: r.published_xml, form: jsonParse(r.published_form_json, {}) };
  return ok(res, out);
});
app.get('/api/missions/:level', auth('missions'), async (req, res) => {
  const level = parseInt(req.params.level, 10);
  let m = await db.prepare('SELECT * FROM missions WHERE level=?').get(level);
  if (!m) {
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
    await db.prepare('INSERT INTO missions(level,xml,form_json,version,updated_at) VALUES(?,?,?,1,?)')
      .run(level, xml, jsonStringify(form), now());
    m = await db.prepare('SELECT * FROM missions WHERE level=?').get(level);
  }
  const versions = (await db.prepare('SELECT id,version,author,note,published,created_at FROM mission_versions WHERE level=? ORDER BY id DESC').all(level))
    .map(v => ({ id: v.id, version: v.version, author: v.author, note: v.note, published: !!v.published, createdAt: v.created_at }));
  return ok(res, {
    level, xml: m.xml, form: jsonParse(m.form_json, {}), version: m.version,
    publishedVersion: m.published_version, versions,
  });
});
app.post('/api/missions/:level/validate', auth('missions'), async (req, res) => {
  const { xml } = req.body || {};
  if (!xml) return fail(res, '缺少 xml');
  return ok(res, validateXML(xml));
});
app.put('/api/missions/:level', auth('missions'), async (req, res) => {
  const level = parseInt(req.params.level, 10);
  const { xml, form, note } = req.body || {};
  if (!xml) return fail(res, '缺少 xml');
  const v = validateXML(xml);
  if (!v.ok) return fail(res, 'XML 校验失败：' + v.errors.join('; '));
  const m = await db.prepare('SELECT * FROM missions WHERE level=?').get(level);
  if (!m) return fail(res, '关卡不存在', 404);
  const newVersion = m.version + 1;
  const formJson = jsonStringify(form || xmlToForm(xml));
  await db.prepare('UPDATE missions SET xml=?,form_json=?,version=?,updated_at=? WHERE level=?')
    .run(xml, formJson, newVersion, now(), level);
  await db.prepare('INSERT INTO mission_versions(level,version,xml,form_json,author,note,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(level, newVersion, xml, formJson, req.user.username, note || '', now());
  await audit(req.user.username, 'mission.save', `level:${level}`, `保存草稿 v${newVersion}${note ? ' - ' + note : ''}`);
  return ok(res, { level, version: newVersion });
});
app.get('/api/missions/:level/versions', auth('missions'), async (req, res) => {
  const level = parseInt(req.params.level, 10);
  const rows = await db.prepare('SELECT id,version,author,note,published,created_at FROM mission_versions WHERE level=? ORDER BY id DESC').all(level);
  return ok(res, rows.map(v => ({ id: v.id, version: v.version, author: v.author, note: v.note, published: !!v.published, createdAt: v.created_at })));
});
app.post('/api/missions/:level/rollback', auth('missions'), async (req, res) => {
  const level = parseInt(req.params.level, 10);
  const vid = parseInt(req.body?.versionId, 10);
  const v = await db.prepare('SELECT * FROM mission_versions WHERE id=? AND level=?').get(vid, level);
  if (!v) return fail(res, '版本不存在', 404);
  await db.prepare('UPDATE missions SET xml=?,form_json=?,version=version+1,updated_at=? WHERE level=?')
    .run(v.xml, v.form_json, now(), level);
  await audit(req.user.username, 'mission.rollback', `level:${level}`, `回滚到 v${v.version}`);
  return ok(res, { rolledBackTo: v.version });
});
app.post('/api/missions/:level/publish', auth('missions'), async (req, res) => {
  const level = parseInt(req.params.level, 10);
  const vid = parseInt(req.body?.versionId, 10);
  let v;
  if (vid) v = await db.prepare('SELECT * FROM mission_versions WHERE id=? AND level=?').get(vid, level);
  else v = await db.prepare('SELECT * FROM mission_versions WHERE level=? ORDER BY id DESC LIMIT 1').get(level);
  if (!v) return fail(res, '没有可发布的版本', 404);
  if (req.user.role === 'admin') {
    await db.prepare('UPDATE missions SET published_version=?,published_xml=?,published_form_json=? WHERE level=?')
      .run(v.version, v.xml, v.form_json, level);
    await db.prepare('UPDATE mission_versions SET published=1 WHERE id=?').run(v.id);
    await audit(req.user.username, 'mission.publish', `level:${level}`, `直接发布 v${v.version}`);
    return ok(res, { published: v.version, direct: true });
  }
  await db.prepare(`INSERT INTO approvals(type,target,version_id,payload_json,submitter,status,created_at)
                    VALUES('mission_publish',?,?,?,?,'pending',?)`)
    .run(`level:${level}`, v.id, jsonStringify({ level, version: v.version }), req.user.username, now());
  await audit(req.user.username, 'mission.publish_request', `level:${level}`, `申请发布 v${v.version}`);
  return ok(res, { submitted: true, version: v.version });
});
app.post('/api/missions/import', auth('missions'), async (req, res) => {
  const level = parseInt(req.body?.level, 10);
  const xml = req.body?.xml;
  const note = req.body?.note || '导入';
  if (!level || !xml) return fail(res, '缺少 level 或 xml');
  const v = validateXML(xml);
  if (!v.ok) return fail(res, 'XML 校验失败：' + v.errors.join('; '));
  const form = xmlToForm(xml);
  const exists = await db.prepare('SELECT * FROM missions WHERE level=?').get(level);
  if (exists) {
    const nv = exists.version + 1;
    await db.prepare('UPDATE missions SET xml=?,form_json=?,version=?,updated_at=? WHERE level=?').run(xml, jsonStringify(form), nv, now(), level);
    await db.prepare('INSERT INTO mission_versions(level,version,xml,form_json,author,note,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(level, nv, xml, jsonStringify(form), req.user.username, note, now());
  } else {
    await db.prepare('INSERT INTO missions(level,xml,form_json,version,updated_at) VALUES(?,?,?,1,?)').run(level, xml, jsonStringify(form), now());
    await db.prepare('INSERT INTO mission_versions(level,version,xml,form_json,author,note,created_at) VALUES(1,?,?,?,?,?,?)')
      .run(level, xml, jsonStringify(form), req.user.username, note, now());
  }
  await audit(req.user.username, 'mission.import', `level:${level}`, note);
  return ok(res, { level });
});

// ============ 加载子路由 ============
(async () => {
  for (const [mod, base] of [
    ['./routes/players.js', '/api/players'],
    ['./routes/analytics.js', '/api/analytics'],
    ['./routes/cdkeys.js', '/api/cdkeys'],
    ['./routes/ops.js', '/api'],
    ['./routes/client.js', '/api/client'],
    ['./routes/redeem.js', '/api'],
    ['./routes/farm.js', '/api/farm'],
    ['./routes/multiplayer.js', '/api/multiplayer'],
    ['./routes/tables.js', '/api/tables'],
    ['./routes/lottery.js', '/api/lottery'],
    ['./routes/system.js', '/api/system'],
    ['./routes/roles.js', '/api/roles'],
    ['./routes/super-sessions.js', '/api/super/sessions'],
    ['./routes/data.js', '/api/data'],
    ['./routes/ops-super.js', '/api/ops-super'],
    ['./routes/security.js', '/api/security'],
    ['./routes/client-update.js', '/api/client-update'],
  ]) {
    const router = (await import(mod)).default;
    app.use(base, router);
  }
})();

app.use((err, req, res, next) => {
  console.error('[error]', err);
  if (res.headersSent) return next(err);
  return res.status(500).json({ ok:false, error: err?.message || '服务器内部错误', stack: String(err?.stack||'').split('\n').slice(0,4) });
});

const PORT = process.env.PORT || 8787;
const httpServer = app.listen(PORT, '0.0.0.0', () => {
  console.log(`[farm-admin] API 已启动: http://0.0.0.0:${PORT}`);
  // 传入 httpServer：除独立端口(FARM_WS_PORT)外，也在同一端口接收 WebSocket 升级（Railway 同域 wss）
  startFarmWs(httpServer);
});
