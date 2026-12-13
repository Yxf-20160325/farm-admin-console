import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword, now, jsonStringify } from './util.js';
import { xmlToForm } from './xml.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(__dirname, '../data');
export const DB_PATH = path.join(DATA_DIR, 'farm.db');
export const BACKUP_DIR = path.join(DATA_DIR, 'backups');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
-- 账号 / 会话 / 审计
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'support',
  disabled INTEGER NOT NULL DEFAULT 0,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);

-- 关卡配置
CREATE TABLE IF NOT EXISTS missions (
  level INTEGER PRIMARY KEY,
  xml TEXT NOT NULL,
  form_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  published_version INTEGER NOT NULL DEFAULT 0,
  published_xml TEXT,
  published_form_json TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS mission_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  level INTEGER NOT NULL,
  version INTEGER NOT NULL,
  xml TEXT NOT NULL,
  form_json TEXT NOT NULL,
  author TEXT NOT NULL,
  note TEXT,
  published INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY(level) REFERENCES missions(level)
);
CREATE TABLE IF NOT EXISTS approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  target TEXT NOT NULL,
  version_id INTEGER,
  payload_json TEXT,
  submitter TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  reason TEXT,
  created_at TEXT NOT NULL
);

-- 玩家 / 存档 / 事件
CREATE TABLE IF NOT EXISTS players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT UNIQUE NOT NULL,
  platform TEXT NOT NULL DEFAULT 'unknown',
  app_version TEXT NOT NULL DEFAULT 'unknown',
  mission INTEGER NOT NULL DEFAULT 0,
  diamond INTEGER NOT NULL DEFAULT 0,
  heart INTEGER NOT NULL DEFAULT 0,
  coin INTEGER NOT NULL DEFAULT 0,
  banned INTEGER NOT NULL DEFAULT 0,
  ban_reason TEXT,
  last_seen TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS saves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id INTEGER NOT NULL,
  mission INTEGER, diamond INTEGER, heart INTEGER, coin INTEGER,
  materials_json TEXT, products_json TEXT, guided_json TEXT, raw_json TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY(player_id) REFERENCES players(id)
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  level INTEGER,
  payload_json TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY(player_id) REFERENCES players(id)
);
CREATE INDEX IF NOT EXISTS idx_events_type ON events(type, level);
CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at);
CREATE TABLE IF NOT EXISTS errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id INTEGER,
  message TEXT NOT NULL,
  stack TEXT,
  count INTEGER NOT NULL DEFAULT 1,
  last_seen TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS crashes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id INTEGER,
  hash TEXT NOT NULL,
  summary TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id INTEGER NOT NULL,
  note TEXT,
  data_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY(player_id) REFERENCES players(id)
);
CREATE TABLE IF NOT EXISTS grant_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id INTEGER NOT NULL,
  kind TEXT NOT NULL, amount INTEGER NOT NULL, reason TEXT, actor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY(player_id) REFERENCES players(id)
);

-- CDKEY
CREATE TABLE IF NOT EXISTS cdkeys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  batch TEXT,
  reward_json TEXT NOT NULL,
  expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'unused',
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS redemptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cdkey_id INTEGER NOT NULL,
  player_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY(cdkey_id) REFERENCES cdkeys(id),
  FOREIGN KEY(player_id) REFERENCES players(id)
);

-- 运营
CREATE TABLE IF NOT EXISTS events_config (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'double_reward',
  config_json TEXT NOT NULL DEFAULT '{}',
  start_at TEXT, end_at TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  banner_url TEXT,
  start_at TEXT, end_at TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_players_lastseen ON players(last_seen);
`);

// ---------- 种子 ----------
const seedDefaults = [
  ['remoteBaseUrl', 'https://api.example.com'],
  ['pollIntervalSec', '300'],
  ['analyticsEnabled', '1'],
  ['saveUploadEnabled', '1'],
  ['crashUploadEnabled', '1'],
  ['hotUpdateEnabled', '1'],
];
for (const [key, value] of seedDefaults) {
  db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)').run(key, value);
}

const adminCount = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
if (adminCount === 0) {
  db.prepare(`INSERT INTO users(username,password_hash,role,disabled,must_change_password,created_at)
              VALUES(?,?,?,0,1,?)`).run('admin', hashPassword('admin123'), 'admin', now());
  console.log('[db] 已创建种子管理员 admin / admin123（首次登录强制改密）');
}
// ---------- 首次启动：批量导入关卡 XML ----------
// 从仓库内 config/missions 导入所有 DataMission*.xml（已存在的关卡不覆盖）。
// 本地开发若没有该目录，则退回项目原 Assets 路径。
try {
  const dirs = [
    path.resolve(__dirname, '../config/missions'),
    path.resolve(__dirname, '../../Assets/Resources/Mission'),
  ];
  const dir = dirs.find(d => fs.existsSync(d));
  if (dir) {
    const files = fs.readdirSync(dir).filter(f => /^DataMission\d+\.xml$/.test(f));
    let imported = 0;
    const existsStmt = db.prepare('SELECT 1 FROM missions WHERE level=?');
    const insertStmt = db.prepare('INSERT INTO missions(level,xml,form_json,version,updated_at) VALUES(?,?,?,1,?)');
    for (const file of files) {
      const level = parseInt(file.match(/\d+/)[0], 10);
      if (existsStmt.get(level)) continue;
      const xml = fs.readFileSync(path.join(dir, file), 'utf8');
      try {
        const form = xmlToForm(xml);
        insertStmt.run(level, xml, jsonStringify(form), now());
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
export function audit(actor, action, target, detail = '') {
  db.prepare('INSERT INTO audit(actor,action,target,detail,created_at) VALUES(?,?,?,?,?)')
    .run(actor, action, String(target), String(detail), now());
}
