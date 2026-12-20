import express from 'express';
import { db, audit } from '../db.js';
import { ok, fail, now } from '../util.js';
import { auth } from '../middleware.js';

const router = express.Router();

// 所有接口仅 superadmin 可用
router.use(async (req, res, next) => {
  if (req.user.role !== 'superadmin') {
    return fail(res, '仅超级管理员可访问客户端热更新接口', 403);
  }
  next();
});

const SETTING_FORCE_VERSION = 'client_force_version';
const SETTING_HOT_UPDATE = 'hot_update_enabled';
const SETTING_CDN_URL = 'client_cdn_url';

// ---------- 客户端版本强制更新 ----------
// GET /api/client-update/version  查看强制更新版本
router.get('/version', async (req, res) => {
  const row = await db.prepare('SELECT value FROM settings WHERE `key`=?').get(SETTING_FORCE_VERSION);
  const forceVersion = row ? row.value : '';
  const hotUpdate = await db.prepare('SELECT value FROM settings WHERE `key`=?').get(SETTING_HOT_UPDATE);
  const hotUpdateEnabled = hotUpdate ? hotUpdate.value !== '0' : true;
  const cdnUrl = await db.prepare('SELECT value FROM settings WHERE `key`=?').get(SETTING_CDN_URL);
  return ok(res, {
    forceVersion,
    hotUpdateEnabled,
    cdnUrl: cdnUrl ? cdnUrl.value : '',
  });
});

// POST /api/client-update/version  设置强制更新版本（{ forceVersion, hotUpdateEnabled, cdnUrl }）
router.post('/version', async (req, res) => {
  const { forceVersion, hotUpdateEnabled, cdnUrl } = req.body || {};
  const t = now();
  if (forceVersion !== undefined) {
    await db.prepare(
      'INSERT INTO settings(`key`,value) VALUES(?,?) ON DUPLICATE KEY UPDATE value=VALUES(value),updated_at=?'
    ).run(SETTING_FORCE_VERSION, String(forceVersion), t);
  }
  if (hotUpdateEnabled !== undefined) {
    await db.prepare(
      'INSERT INTO settings(`key`,value) VALUES(?,?) ON DUPLICATE KEY UPDATE value=VALUES(value),updated_at=?'
    ).run(SETTING_HOT_UPDATE, hotUpdateEnabled ? '1' : '0', t);
  }
  if (cdnUrl !== undefined) {
    await db.prepare(
      'INSERT INTO settings(`key`,value) VALUES(?,?) ON DUPLICATE KEY UPDATE value=VALUES(value),updated_at=?'
    ).run(SETTING_CDN_URL, String(cdnUrl), t);
  }
  await audit(req.user.username, 'client.update.config', 'client', JSON.stringify({ forceVersion, hotUpdateEnabled, cdnUrl }));
  return ok(res, { updated: true });
});

// ---------- 资源/CDN 管理 ----------
// GET /api/client-update/assets  查看资源列表（当前无独立资源表，返回 settings 中的 cdn 相关配置）
router.get('/assets', async (req, res) => {
  const cdnUrl = await db.prepare('SELECT value FROM settings WHERE `key`=?').get(SETTING_CDN_URL);
  return ok(res, {
    cdnUrl: cdnUrl ? cdnUrl.value : '',
    note: '资源文件上传功能需结合对象存储（如 OSS/COS），此处仅管理 CDN 域名地址',
  });
});

// POST /api/client-update/assets  设置 CDN 地址（{ cdnUrl }）
router.post('/assets', async (req, res) => {
  const { cdnUrl } = req.body || {};
  if (cdnUrl === undefined) return fail(res, '缺少 cdnUrl', 400);
  const t = now();
  await db.prepare(
    'INSERT INTO settings(`key`,value) VALUES(?,?) ON DUPLICATE KEY UPDATE value=VALUES(value),updated_at=?'
  ).run(SETTING_CDN_URL, String(cdnUrl), t);
  await audit(req.user.username, 'client.assets.cdn', 'cdn', cdnUrl);
  return ok(res, { cdnUrl });
});

export default router;
