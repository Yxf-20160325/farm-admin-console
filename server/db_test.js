import mysql from 'mysql2/promise';
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword, now, jsonStringify } from './util.js';
import { xmlToForm } from './xml.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(__dirname, '../data');
export const BACKUP_DIR = path.join(DATA_DIR, 'backups');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

// 优先用环境变量；线上未配置时回退到已部署的 filess.io 连接串。
const DEFAULT_DB_URL = 'mysql://11_sunlightor:0466cba860dfedb6354c0f44e70cd576221538e7@urljx5.h.filess.io:3307/11_sunlightor';
export const DB_URL = process.env.DATABASE_URL || DEFAULT_DB_URL;

// ---------- 连接重试 ----------
// filess.io 免费层在连接数占满或限流时会临时拒绝/超时新连接，
// 这里对可重试的错误做退避重试，避免服务因瞬时故障直接退出。
const RETRYABLE_CODES = new Set([
  'ER_USER_LIMIT_REACHED',   // max_user_connections 占满
  'ER_TOO_MANY_USER_CONNECTIONS',
  'ETIMEDOUT',               // 建连超时
  'ECONNRESET',
  'ECONNREFUSED',
  'PROTOCOL_CONNECTION_LOST',
  'EPIPE',
]);

function isRetryable(err) {
  if (!err) return false;
  if (RETRYABLE_CODES.has(err.code)) return true;
  if (err.errno === 1226) return true;   // ER_USER_LIMIT_REACHED
  const msg = String(err.message || '');
  return /ETIMEDOUT|Connection refused|too many connections|max_user_connections|reset by peer/i.test(msg);
}

async function withRetry(label, fn, { attempts = 6, baseDelayMs = 1500 } = {}) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isRetryable(err) || i === attempts - 1) throw err;
      const delay = baseDelayMs * Math.pow(2, i) + Math.floor(Math.random() * 400);
      console.warn(`[db] ${label} 失败(${err.code || err.errno || err.message})，${delay}ms 后重试 ${i + 1}/${attempts - 1}`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

// 连接池；filess.io 免费层对同一用户的并发连接数限制很严（max_user_connections=5），
// 而 Render 上的管理服务也会连同一个库，所以本地联机服只占 1 条连接，
// 并设置 idleTimeout 让空闲连接主动释放，避免长期占满配额。
export const pool = mysql.createPool({
  uri: DB_URL,
  waitForConnections: true,
  connectionLimit: Number(process.env.FARM_DB_POOL_LIMIT || 1),
  queueLimit: 0,
  charset: 'utf8mb4',
  // 空闲超过 30 秒自动断开，把配额让给远端管理服务
  idleTimeout: 30000,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000,
  // 时区统一：存储用 UTC 字符串，读取不偏移
  timezone: 'Z',
});

// ---------- SQL 方言转换：SQLite -> MySQL ----------
function toMysqlSQL(sql) {
  let s = String(sql);
  // 建表方言
  s = s.replace(/INTEGER PRIMARY KEY AUTOINCREMENT/g, 'BIGINT AUTO_INCREMENT PRIMARY KEY');
  s = s.replace(/INTEGER PRIMARY KEY/g, 'BIGINT PRIMARY KEY');
  s = s.replace(/CREATE INDEX IF NOT EXISTS/g, 'CREATE INDEX IF NOT EXISTS');
  // SQLite: CREATE TABLE IF NOT EXISTS  MySQL 也支持，保留
  // 主键为 TEXT 的 settings.key 需要长度
  s = s.replace(/key TEXT PRIMARY KEY/, '`key` VARCHAR(191) PRIMARY KEY');
  s = s.replace(/`key` TEXT NOT NULL/, '`key` VARCHAR(191) NOT NULL');
  // INSERT OR IGNORE
  s = s.replace(/INSERT OR IGNORE/g, 'INSERT IGNORE');
  // date('now') -> CURDATE()
  s = s.replace(/date\('now'\)/g, 'CURDATE()');
  s = s.replace(/date\(last_seen\)/g, 'DATE(last_seen)');
  s = s.replace(/date\(created_at\)/g, 'DATE(created_at)');
  // json_extract 语法 MySQL 一致（>=5.7），保留
  // `key` 是 MySQL 保留字的地方已用反引号；settings 表读写需要反引号
  // 给本应用所有表加 farm_ 前缀，与同一数据库里的其他应用数据隔离。
  const TABLES = ['users','sessions','login_attempts','audit','missions','mission_versions','approvals',
    'players','saves','events','errors','crashes','snapshots','grant_log',
    'cdkeys','redemptions','events_config','announcements','settings','farm_tables','lottery_pool'];
  for (const t of TABLES) {
    // 匹配 SQL 上下文中作为表名的出现（FROM/JOIN/INTO/UPDATE/TABLE/INDEX ON 之后）
    const re = new RegExp('\\b(FROM|JOIN|INTO|UPDATE|TABLE(?:\\s+IF\\s+NOT\\s+EXISTS)?|ON|EXISTS)\\s+(`?)' + t + '\\2\\b', 'gi');
    s = s.replace(re, (m, kw, q) => `${kw} ${q}farm_${t}${q}`);
  }
  // CREATE INDEX 名加前缀，避免与其他应用的索引重名
  s = s.replace(/\bCREATE INDEX (idx_\w+) ON/gi, 'CREATE INDEX farm_$1 ON');
  return s;
}

// ---------- 兼容层：模拟 node:sqlite 的 db.prepare(sql).run/get/all ----------
// 所有方法返回 Promise，路由侧需 await。
function prepare(sqlRaw) {
  const sql = toMysqlSQL(sqlRaw);
  return {
    async run(...args) {
      const [result] = await withRetry('run', () => pool.execute(sql, args));
      return {
        lastInsertRowid: result.insertId,
        changes: result.affectedRows,
        affectedRows: result.affectedRows,
      };
    },
    async get(...args) {
      const [rows] = await withRetry('get', () => pool.execute(sql, args));
      return rows[0] || undefined;
    },
    async all(...args) {
      const [rows] = await withRetry('all', () => pool.execute(sql, args));
      return rows;
    },
  };

}

async function exec(sqlRaw) {
  // 支持多语句：用 query（非 prepared）逐条执行
  const sql = toMysqlSQL(sqlRaw);
  const statements = sql.split(/;\s*\n/).map(s => s.trim()).filter(Boolean);
  return withRetry('exec', async () => {
    const conn = await pool.getConnection();
    try {
      for (const st of statements) {
        if (!st) continue;
        try { await conn.query(st); }
        catch (e) {
          // 索引/表已存在属于幂等场景，忽略；其余错误照常抛出。
          if (e.code === 'ER_DUP_KEYNAME' || e.code === 'ER_TABLE_EXISTS_ERROR') continue;
          throw e;
        }
      }
    } finally {
      conn.release();
    }
  });
}

export const db = { prepare, exec, pool };

// ---------- 建表（MySQL DDL） ----------
await exec(`
CREATE TABLE IF NOT EXISTS users (
CREATE TABLE IF NOT EXISTS login_attempts (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(191) NOT NULL,
  success INT NOT NULL DEFAULT 0,
  created_at VARCHAR(40) NOT NULL
);
CREATE INDEX idx_login_attempts_user ON login_attempts(username);

  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(191) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role VARCHAR(32) NOT NULL DEFAULT 'support',
  disabled INT NOT NULL DEFAULT 0,
  must_change_password INT NOT NULL DEFAULT 0,
  created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token VARCHAR(128) PRIMARY KEY,
  user_id BIGINT NOT NULL,
  created_at VARCHAR(40) NOT NULL,
  expires_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  actor VARCHAR(191) NOT NULL,
  action VARCHAR(191) NOT NULL,
  target VARCHAR(300) NOT NULL,
  detail TEXT,
  created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS missions (
  level INT PRIMARY KEY,
  xml MEDIUMTEXT NOT NULL,
  form_json MEDIUMTEXT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  published_version INT NOT NULL DEFAULT 0,
  published_xml MEDIUMTEXT,
  published_form_json MEDIUMTEXT,
  updated_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS mission_versions (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  level INT NOT NULL,
  version INT NOT NULL,
  xml MEDIUMTEXT NOT NULL,
  form_json MEDIUMTEXT NOT NULL,
  author VARCHAR(191) NOT NULL,
  note TEXT,
  published INT NOT NULL DEFAULT 0,
  created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS approvals (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  type VARCHAR(64) NOT NULL,
  target VARCHAR(300) NOT NULL,
  version_id BIGINT,
  payload_json TEXT,
  submitter VARCHAR(191) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending',
  reason TEXT,
  created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS players (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  device_id VARCHAR(191) UNIQUE NOT NULL,
  platform VARCHAR(64) NOT NULL DEFAULT 'unknown',
  app_version VARCHAR(64) NOT NULL DEFAULT 'unknown',
  mission INT NOT NULL DEFAULT 0,
  diamond INT NOT NULL DEFAULT 0,
  heart INT NOT NULL DEFAULT 0,
  coin INT NOT NULL DEFAULT 0,
  banned INT NOT NULL DEFAULT 0,
  ban_reason TEXT,
  last_seen VARCHAR(40) NOT NULL,
  created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS saves (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  player_id BIGINT NOT NULL,
  mission INT, diamond INT, heart INT, coin INT,
  materials_json TEXT, products_json TEXT, guided_json TEXT, raw_json MEDIUMTEXT,
  created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  player_id BIGINT NOT NULL,
  type VARCHAR(64) NOT NULL,
  level INT,
  payload_json TEXT,
  created_at VARCHAR(40) NOT NULL
);
CREATE INDEX idx_events_type ON events(type, level);
CREATE INDEX idx_events_created ON events(created_at);
CREATE TABLE IF NOT EXISTS errors (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  player_id BIGINT,
  message VARCHAR(2000) NOT NULL,
  stack TEXT,
  ${'`'}count${'`'} INT NOT NULL DEFAULT 1,
  last_seen VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS crashes (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  player_id BIGINT,
  hash VARCHAR(64) NOT NULL,
  summary VARCHAR(500),
  size INT NOT NULL DEFAULT 0,
  created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS snapshots (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  player_id BIGINT NOT NULL,
  note TEXT,
  data_json TEXT NOT NULL,
  created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS grant_log (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  player_id BIGINT NOT NULL,
  kind VARCHAR(32) NOT NULL, amount INT NOT NULL, reason TEXT, actor VARCHAR(191) NOT NULL,
  created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS cdkeys (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(64) UNIQUE NOT NULL,
  batch VARCHAR(191),
  reward_json TEXT NOT NULL,
  expires_at VARCHAR(40),
  status VARCHAR(32) NOT NULL DEFAULT 'unused',
  note TEXT,
  created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS redemptions (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  cdkey_id BIGINT NOT NULL,
  player_id BIGINT NOT NULL,
  created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS events_config (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(300) NOT NULL,
  type VARCHAR(64) NOT NULL DEFAULT 'double_reward',
  config_json VARCHAR(1000) NOT NULL DEFAULT '{}',
  start_at VARCHAR(40), end_at VARCHAR(40),
  enabled INT NOT NULL DEFAULT 1,
  created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS announcements (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(300) NOT NULL,
  content VARCHAR(2000) NOT NULL DEFAULT '',
  banner_url TEXT,
  start_at VARCHAR(40), end_at VARCHAR(40),
  enabled INT NOT NULL DEFAULT 1,
  created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS farm_tables (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  type VARCHAR(64) NOT NULL,
  `key` VARCHAR(191) NOT NULL,
  value_json TEXT NOT NULL,
  updated_at VARCHAR(40) NOT NULL,
  UNIQUE KEY uniq_type_key (type, `key`)
);
CREATE INDEX idx_farm_tables_type ON farm_tables(type);
CREATE TABLE IF NOT EXISTS settings (
  ${'`'}key${'`'} VARCHAR(191) PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS farm_rooms (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  owner_id BIGINT NOT NULL,
  name VARCHAR(100) NOT NULL DEFAULT '联机农场',
  code VARCHAR(16) UNIQUE NOT NULL,
  max_players INT NOT NULL DEFAULT 4,
  status VARCHAR(16) NOT NULL DEFAULT 'open',
  created_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS farm_room_members (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  room_id BIGINT NOT NULL,
  player_id BIGINT NOT NULL,
  joined_at VARCHAR(40) NOT NULL,
  is_host INT NOT NULL DEFAULT 0,
  is_ready INT NOT NULL DEFAULT 0,
  UNIQUE KEY uniq_room_player (room_id, player_id)
);
CREATE TABLE IF NOT EXISTS farm_fields (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  room_id BIGINT NOT NULL,
  player_id BIGINT NOT NULL,
  field_id INT NOT NULL,
  crop_type VARCHAR(32) NOT NULL DEFAULT 'empty',
  level INT NOT NULL DEFAULT 1,
  planted_at VARCHAR(40),
  status VARCHAR(16) NOT NULL DEFAULT 'idle',
  growth INT NOT NULL DEFAULT 0,
  UNIQUE KEY uniq_room_player_field (room_id, player_id, field_id)
);
CREATE TABLE IF NOT EXISTS farm_visits (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  visitor_id BIGINT NOT NULL,
  host_id BIGINT NOT NULL,
  farm_id BIGINT NOT NULL,
  visited_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS lottery_pool (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  item_id INT NOT NULL,
  item_type VARCHAR(32) NOT NULL DEFAULT 'product',
  weight INT NOT NULL DEFAULT 1,
  reward_kind VARCHAR(32) NOT NULL DEFAULT 'product',
  reward_amount INT NOT NULL DEFAULT 0,
  min_level INT NOT NULL DEFAULT 1,
  is_free_spin INT NOT NULL DEFAULT 0,
  enabled INT NOT NULL DEFAULT 1,
  created_at VARCHAR(40) NOT NULL,
  UNIQUE KEY uniq_lottery_item (item_id, item_type)
);
CREATE INDEX idx_lottery_pool_enabled ON lottery_pool(enabled);
CREATE INDEX idx_farm_fields_room ON farm_fields(room_id);
CREATE INDEX idx_farm_members_room ON farm_room_members(room_id);
CREATE INDEX idx_farm_rooms_code ON farm_rooms(code);
CREATE TABLE IF NOT EXISTS farm_ws_nodes (
  id VARCHAR(64) PRIMARY KEY,
  token VARCHAR(128) NOT NULL,
  host VARCHAR(191) NOT NULL DEFAULT '',
  port INT NOT NULL DEFAULT 8788,
  status VARCHAR(16) NOT NULL DEFAULT 'offline',
  connections INT NOT NULL DEFAULT 0,
  rooms INT NOT NULL DEFAULT 0,
  players INT NOT NULL DEFAULT 0,
  latency_ms INT NOT NULL DEFAULT 0,
  last_heartbeat VARCHAR(40) NOT NULL,
  registered_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS farm_ws_commands (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  node_id VARCHAR(64) NOT NULL,
  command VARCHAR(64) NOT NULL,
  payload_json TEXT,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  result_json TEXT,
  created_at VARCHAR(40) NOT NULL,
  executed_at VARCHAR(40)
);
CREATE INDEX idx_players_lastseen ON players(last_seen);
`);
console.log('[db] 表结构就绪');
// 兼容已有数据库：为 farm_sessions 表补充 expires_at 列（若已存在则忽略）
try {
  await db.prepare('ALTER TABLE farm_sessions ADD COLUMN expires_at VARCHAR(40) DEFAULT NULL').run();
} catch (e) {
  if (e.code !== 'ER_DUP_FIELDNAME') throw e;
}

// ---------- 种子设置 ----------
const seedDefaults = [
  ['remoteBaseUrl', 'https://api.example.com'],
  ['pollIntervalSec', '300'],
  ['analyticsEnabled', '1'],
  ['saveUploadEnabled', '1'],
  ['crashUploadEnabled', '1'],
  ['hotUpdateEnabled', '1'],
];
for (const [key, value] of seedDefaults) {
  await db.prepare('INSERT IGNORE INTO settings(`key`,value) VALUES(?,?)').run(key, value);
}

const adminRow = await db.prepare('SELECT id FROM users WHERE username=?').get('admin');
if (!adminRow) {
  await db.prepare(`INSERT INTO users(username,password_hash,role,disabled,must_change_password,created_at)
                    VALUES(?,?,?,0,0,?)`).run('admin', hashPassword('Yxf20160325'), 'admin', now());
  console.log('[db] 已创建种子管理员 admin / Yxf20160325');
}
const saRow = await db.prepare('SELECT id FROM users WHERE username=?').get('superadmin');
if (!saRow) {
  await db.prepare(`INSERT INTO users(username,password_hash,role,disabled,must_change_password,created_at)
                    VALUES(?,?,?,0,0,?)`).run('superadmin', hashPassword('Yxf20160325'), 'superadmin', now());
  console.log('[db] 已创建种子超级管理员 superadmin / Yxf20160325');
}

// ---------- 批量导入关卡 ----------
try {
  const dirs = [
    path.resolve(__dirname, '../config/missions'),
    path.resolve(__dirname, '../../Assets/Resources/Mission'),
  ];
  const dir = dirs.find(d => fs.existsSync(d));
  if (dir) {
    const files = fs.readdirSync(dir).filter(f => /^DataMission\d+\.xml$/.test(f));
    let imported = 0;
    for (const file of files) {
      const level = parseInt(file.match(/\d+/)[0], 10);
      const exists = await db.prepare('SELECT 1 FROM missions WHERE level=?').get(level);
      if (exists) continue;
      const xml = fs.readFileSync(path.join(dir, file), 'utf8');
      try {
        const form = xmlToForm(xml);
        await db.prepare('INSERT INTO missions(level,xml,form_json,version,updated_at) VALUES(?,?,?,1,?)')
          .run(level, xml, jsonStringify(form), now());
        imported++;
      } catch (e) {
        console.warn(`[db] 跳过关卡 ${level}: ${e.message}`);
      }
    }
    if (imported) console.log(`[db] 已导入 ${imported} 个关卡`);
  }
} catch (e) {
  console.warn('[db] 关卡导入失败:', e.message);
}

// ---------- 审计辅助 ----------
export async function audit(actor, action, target, detail = '') {
  await db.prepare('INSERT INTO audit(actor,action,target,detail,created_at) VALUES(?,?,?,?,?)')
    .run(actor, action, String(target), String(detail), now());
}
