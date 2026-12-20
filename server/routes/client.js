import express from 'express';
import crypto from 'node:crypto';
import { db } from '../db.js';
import { ok, fail, now, jsonStringify } from '../util.js';
import { clientAuth } from '../middleware.js';

const router = express.Router();

// 注册 / 登录（按设备 ID 幂等）
router.post('/register', async (req, res) => {
  const { deviceId, platform, appVersion } = req.body || {};
  if (!deviceId) return fail(res, '缺少 deviceId');
  let p = await db.prepare('SELECT * FROM players WHERE device_id=?').get(deviceId);
  if (!p) {
    const r = await db.prepare(`INSERT INTO players(device_id,platform,app_version,last_seen,created_at) VALUES(?,?,?,?,?)`)
      .run(deviceId, platform || 'unknown', appVersion || 'unknown', now(), now());
    p = await db.prepare('SELECT * FROM players WHERE id=?').get(Number(r.lastInsertRowid));
  } else {
    await db.prepare('UPDATE players SET platform=?,app_version=?,last_seen=? WHERE id=?')
      .run(platform || p.platform, appVersion || p.app_version, now(), p.id);
  }
  if (p.banned) return fail(res, '账号已被封禁', 403);
  return ok(res, { playerId: p.id });
});

// 存档上报
router.post('/save', clientAuth, async (req, res) => {
  const b = req.body || {};
  const p = req.player;
  await db.prepare(`UPDATE players SET mission=?,diamond=?,heart=?,coin=?,last_seen=? WHERE id=?`)
    .run(parseInt(b.mission, 10) || 0, parseInt(b.diamond, 10) || 0, parseInt(b.heart, 10) || 0, parseInt(b.coin, 10) || 0, now(), p.id);
  await db.prepare(`INSERT INTO saves(player_id,mission,diamond,heart,coin,materials_json,products_json,guided_json,raw_json,created_at)
              VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .run(p.id, b.mission ?? 0, b.diamond ?? 0, b.heart ?? 0, b.coin ?? 0,
      jsonStringify(b.materials || []), jsonStringify(b.products || []),
      jsonStringify(b.guidedLevels || []), jsonStringify(b.raw || {}), now());
  return ok(res, { saved: true });
});

// 事件上报
router.post('/event', clientAuth, async (req, res) => {
  const b = req.body || {};
  const type = String(b.type || '');
  if (!type) return fail(res, '缺少 type');
  const level = parseInt(b.level, 10) || null;
  await db.prepare('INSERT INTO events(player_id,type,level,payload_json,created_at) VALUES(?,?,?,?,?)')
    .run(req.player.id, type, level, jsonStringify(b.payload || {}), now());
  if (type === 'level_enter') {
    await db.prepare('UPDATE players SET mission=?,last_seen=? WHERE id=?').run(level, now(), req.player.id);
  }
  return ok(res, { reported: true });
});

// 错误上报（按消息聚合）
router.post('/error', clientAuth, async (req, res) => {
  const b = req.body || {};
  const message = String(b.message || '').slice(0, 2000);
  if (!message) return fail(res, '缺少 message');
  const row = await db.prepare('SELECT * FROM errors WHERE player_id=? AND message=?').get(req.player.id, message);
  if (row) {
    await db.prepare('UPDATE errors SET count=count+1,last_seen=?,stack=? WHERE id=?').run(now(), b.stack || row.stack, row.id);
  } else {
    await db.prepare('INSERT INTO errors(player_id,message,stack,count,last_seen) VALUES(?,?,?,1,?)')
      .run(req.player.id, message, b.stack || '', now());
  }
  return ok(res, { reported: true });
});

// 崩溃上报
router.post('/crash', clientAuth, async (req, res) => {
  const b = req.body || {};
  const hash = String(b.hash || crypto.createHash('md5').update(String(b.summary || '') + Date.now()).digest('hex'));
  let size = 0;
  if (b.blobBase64) {
    try { size = Buffer.from(b.blobBase64, 'base64').length; } catch { size = 0; }
  }
  await db.prepare('INSERT INTO crashes(player_id,hash,summary,size,created_at) VALUES(?,?,?,?,?)')
    .run(req.player.id, hash.slice(0, 64), String(b.summary || '').slice(0, 500), size, now());
  return ok(res, { reported: true });
});

// 配置拉取（热更新）
router.get('/config', async (req, res) => {
  const settingRows = await db.prepare('SELECT `key`,value FROM settings').all();
  const settings = {};
  for (const r of settingRows) settings[r.key] = r.value;
  const missions = {};
  for (const r of await db.prepare('SELECT level,published_version,published_xml,published_form_json FROM missions WHERE published_version>0').all()) {
    missions[r.level] = { version: r.published_version, xml: r.published_xml, form: JSON.parse(r.published_form_json || '{}') };
  }
  const t = now();
  const isActive = (row) => {
    if (!row.enabled) return false;
    if (row.start_at && row.start_at > t) return false;
    if (row.end_at && row.end_at < t) return false;
    return true;
  };
  const events = (await db.prepare('SELECT * FROM events_config').all()).filter(isActive).map(e => ({
    id: e.id, title: e.title, type: e.type, config: JSON.parse(e.config_json || '{}'),
    startAt: e.start_at, endAt: e.end_at,
  }));
const announcementsList = (await db.prepare('SELECT * FROM announcements').all()).filter(isActive).map(a => ({
    id: a.id, title: a.title, content: a.content, bannerUrl: a.banner_url,
  }));
  const announcements = {};
  announcementsList.forEach((a, i) => { announcements[String(i)] = a; });
  const tableRows = await db.prepare('SELECT `type`,`key`,value_json FROM farm_tables').all();
  const tables = {};
  for (const r of tableRows) {
    if (!tables[r.type]) tables[r.type] = {};
    tables[r.type][r.key] = jsonParse(r.value_json, {});
  }
  const lotteryRows = await db.prepare('SELECT * FROM lottery_pool WHERE enabled=1 ORDER BY id ASC').all();
  const lottery = {};
  lotteryRows.forEach((r, i) => { lottery[String(i)] = {
    id: r.id, itemId: r.item_id, itemType: r.item_type, weight: r.weight,
    rewardKind: r.reward_kind, rewardAmount: r.reward_amount, minLevel: r.min_level,
    isFreeSpin: !!r.is_free_spin, enabled: !!r.enabled, createdAt: r.created_at,
  }; });
  return ok(res, {
    serverTime: t,
    pollIntervalSec: parseInt(settings.pollIntervalSec, 10) || 300,
    settings: {
      analyticsEnabled: settings.analyticsEnabled !== '0',
      saveUploadEnabled: settings.saveUploadEnabled !== '0',
      crashUploadEnabled: settings.crashUploadEnabled !== '0',
      hotUpdateEnabled: settings.hotUpdateEnabled !== '0',
    },
    missions, events, announcements, tables, lottery,
  });
});

// ---------- 客户端上传数值表（farm_tables） ----------
router.post('/tables', clientAuth, async (req, res) => {
  const { type, key, value } = req.body || {};
  if (!type || !key) return fail(res, '缺少 type 或 key');
  const valueJson = jsonStringify(value || {});
  const t = now();
  const exists = await db.prepare('SELECT 1 FROM farm_tables WHERE `type`=? AND `key`=?').get(type, key);
  if (exists) {
    await db.prepare('UPDATE farm_tables SET value_json=?,updated_at=? WHERE `type`=? AND `key`=?').run(valueJson, t, type, key);
  } else {
    await db.prepare('INSERT INTO farm_tables(`type`,`key`,value_json,updated_at) VALUES(?,?,?,?)').run(type, key, valueJson, t);
  }
  await audit(`client:player:${req.player.id}`, 'client.table.upsert', `${type}:${key}`, valueJson);
  return ok(res, { upserted: true, type, key, value });
});

// ---------- 客户端账号管理（四：存档/进度 + 六：注销/隐私） ----------
// 登录后输入 playerId 即可访问，所有接口走 clientAuth 鉴权

// GET /api/client/player/profile  查询玩家基础信息与当前进度
router.get('/player/profile', clientAuth, async (req, res) => {
  const p = req.player;
  const save = await db.prepare('SELECT * FROM saves WHERE player_id=? ORDER BY created_at DESC LIMIT 1').get(p.id);
  return ok(res, {
    playerId: p.id,
    deviceId: p.device_id,
    platform: p.platform,
    appVersion: p.app_version,
    mission: p.mission,
    diamond: p.diamond,
    heart: p.heart,
    coin: p.coin,
    banned: !!p.banned,
    banReason: p.ban_reason,
    lastSeen: p.last_seen,
    createdAt: p.created_at,
    lastSave: save ? {
      saveId: save.id,
      mission: save.mission,
      diamond: save.diamond,
      heart: save.heart,
      coin: save.coin,
      createdAt: save.created_at
    } : null,
  });
});

// GET /api/client/player/saves  查看云端存档列表
router.get('/player/saves', clientAuth, async (req, res) => {
  const rows = await db.prepare('SELECT * FROM saves WHERE player_id=? ORDER BY created_at DESC').all(req.player.id);
  return ok(res, rows.map(r => ({
    saveId: r.id,
    mission: r.mission,
    diamond: r.diamond,
    heart: r.heart,
    coin: r.coin,
    createdAt: r.created_at
  })));
});

// POST /api/client/player/restore  从云端恢复存档（覆盖当前进度）
router.post('/player/restore', clientAuth, async (req, res) => {
  const { saveId } = req.body || {};
  if (!saveId) return fail(res, '缺少 saveId');
  const save = await db.prepare('SELECT * FROM saves WHERE id=? AND player_id=?').get(saveId, req.player.id);
  if (!save) return fail(res, '存档不存在', 404);
  await db.prepare('UPDATE players SET mission=?,diamond=?,heart=?,coin=?,last_seen=? WHERE id=?')
    .run(save.mission, save.diamond, save.heart, save.coin, now(), req.player.id);
  await audit(`player:${req.player.id}`, 'player.restore_save', `save:${saveId}`, `恢复存档 mission=${save.mission}`);
  return ok(res, {
    restored: true,
    mission: save.mission,
    diamond: save.diamond,
    heart: save.heart,
    coin: save.coin
  });
});

// POST /api/client/player/delete  申请注销账号（软删除：封禁 + 标记）
router.post('/player/delete', clientAuth, async (req, res) => {
  const { reason } = req.body || {};
  await db.prepare('UPDATE players SET banned=1, ban_reason=?, last_seen=? WHERE id=?')
    .run(reason || '用户申请注销', now(), req.player.id);
  await audit(`player:${req.player.id}`, 'player.delete', `player:${req.player.id}`, reason || '用户申请注销');
  return ok(res, { deleted: true, message: '账号已注销，数据将在保留期后清理' });
});

// GET /api/client/player/export  导出个人数据（JSON 下载）
router.get('/player/export', clientAuth, async (req, res) => {
  const pid = req.player.id;
  const player = await db.prepare('SELECT * FROM players WHERE id=?').get(pid);
  const saves = await db.prepare('SELECT * FROM saves WHERE player_id=?').all(pid);
  const events = await db.prepare('SELECT * FROM events WHERE player_id=? ORDER BY created_at DESC LIMIT 100').all(pid);
  const errors = await db.prepare('SELECT * FROM errors WHERE player_id=? ORDER BY last_seen DESC LIMIT 50').all(pid);
  const crashes = await db.prepare('SELECT * FROM crashes WHERE player_id=? ORDER BY created_at DESC LIMIT 50').all(pid);
  const snapshots = await db.prepare('SELECT * FROM snapshots WHERE player_id=? ORDER BY created_at DESC LIMIT 20').all(pid);
  const redemptions = await db.prepare('SELECT * FROM redemptions WHERE player_id=? ORDER BY created_at DESC LIMIT 50').all(pid);
  const exportData = {
    exportedAt: now(),
    player: {
      id: player.id, deviceId: player.device_id, platform: player.platform,
      appVersion: player.app_version, mission: player.mission,
      diamond: player.diamond, heart: player.heart, coin: player.coin,
      createdAt: player.created_at
    },
    saves, events, errors, crashes, snapshots, redemptions
  };
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="player_${pid}_export_${now().replace(/:/g,'-')}.json"`);
  return res.json(exportData);
});

// POST /api/client/player/feedback  提交反馈
router.post('/player/feedback', clientAuth, async (req, res) => {
  const { type, content, contact } = req.body || {};
  if (!content) return fail(res, '缺少反馈内容');
  await db.prepare('INSERT INTO events(player_id,type,level,payload_json,created_at) VALUES(?,?,?,?,?)')
    .run(req.player.id, 'feedback', 0, JSON.stringify({ type, content, contact }), now());
  await audit(`player:${req.player.id}`, 'player.feedback', `player:${req.player.id}`, content);
  return ok(res, { submitted: true });
});

// POST /api/client/player/ban  封禁用户并保存当前存档数据（超级管理员/管理员）
router.post('/player/ban', clientAuth, async (req, res) => {
  const { playerId, reason } = req.body || {};
  if (!playerId) return fail(res, '缺少 playerId', 400);
  const targetId = parseInt(playerId, 10);
  if (!targetId) return fail(res, 'playerId 无效', 400);
  const target = await db.prepare('SELECT * FROM players WHERE id=?').get(targetId);
  if (!target) return fail(res, '玩家不存在', 404);
  if (target.banned) return fail(res, '该账号已被封禁', 400);

  // 先保存当前存档数据
  const currentPlayer = await db.prepare('SELECT * FROM players WHERE id=?').get(targetId);
  if (currentPlayer) {
    await db.prepare('INSERT INTO saves(player_id,mission,diamond,heart,coin,materials_json,products_json,guided_json,raw_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(targetId, currentPlayer.mission, currentPlayer.diamond, currentPlayer.heart, currentPlayer.coin,
        JSON.stringify({ materials: [], products: [], guidedLevels: [], raw: { bannedAt: now(), banReason: reason || '被管理员封禁' } }),
        now());
  }

  // 封禁账号
  await db.prepare('UPDATE players SET banned=1, ban_reason=?, last_seen=? WHERE id=?')
    .run(reason || '违反游戏规则', now(), targetId);

  await audit(req.user.username, 'player.ban', `player:${targetId}`, reason || '被管理员封禁');
  return ok(res, {
    banned: true,
    playerId: targetId,
    reason: reason || '被管理员封禁',
    message: '账号已被封禁并保存当前数据',
  });
});

// GET /api/client/player/check-ban  检查账号是否被封禁（客户端启动时调用）
router.get('/player/check-ban', async (req, res) => {
  const { playerId } = req.query || {};
  if (!playerId) return fail(res, '缺少 playerId', 400);
  const targetId = parseInt(playerId, 10);
  if (!targetId) return fail(res, 'playerId 无效', 400);
  const player = await db.prepare('SELECT id, username, banned, ban_reason, last_seen FROM players WHERE id=?').get(targetId);
  if (!player) return fail(res, '玩家不存在', 404);
  return ok(res, {
    playerId: player.id,
    username: player.username,
    banned: !!player.banned,
    banReason: player.ban_reason || '',
    lastSeen: player.last_seen,
  });
});

export default router;
