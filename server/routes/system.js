import express from 'express';
import { db, audit } from '../db.js';
import { ok, fail, now } from '../util.js';
import { auth } from '../middleware.js';

const router = express.Router();

// 所有接口仅 superadmin 可用
router.use(async (req, res, next) => {
  if (req.user.role !== 'superadmin') {
    return fail(res, '仅超级管理员可访问系统运维接口', 403);
  }
  next();
});

// GET /api/system/status  服务器运行状态
router.get('/status', async (req, res) => {
  const mem = process.memoryUsage();
  const uptime = process.uptime();
  const nodeVersion = process.version;
  const platforms = process.platform;
  const cpuCount = require('os').cpus().length;
  const freeMem = require('os').freemem();
  const totalMem = require('os').totalmem();

  // 数据库连接状态
  let dbStatus = 'unknown';
  try {
    await db.prepare('SELECT 1 AS ping').get();
    dbStatus = 'ok';
  } catch (e) {
    dbStatus = 'error:' + e.code;
  }

  return ok(res, {
    status: 'running',
    nodeVersion,
    platform: platforms,
    cpuCount,
    uptimeSec: Math.floor(uptime),
    memory: {
      rss: Math.round(mem.rss / 1024 / 1024),
      heapUsed: Math.round(mem.heapUsed / 1024 / 1024),
      heapTotal: Math.round(mem.heapTotal / 1024 / 1024),
      freeMB: Math.round(freeMem / 1024 / 1024),
      totalMB: Math.round(totalMem / 1024 / 1024),
    },
    database: dbStatus,
    serverTime: now(),
  });
});

// POST /api/system/restart  重启服务（仅超级管理员）
router.post('/restart', async (req, res) => {
  const { confirm } = req.body || {};
  if (confirm !== 'RESTART_CONFIRM') {
    return fail(res, '缺少重启确认标记', 400);
  }
  await audit(req.user.username, 'system.restart', 'server', '超级管理员触发重启');
  // 延迟退出，给 HTTP 响应发出时间
  setTimeout(() => {
    process.exit(0);
  }, 1000);
  return ok(res, { message: '服务将在 1 秒后重启' });
});

// GET /api/system/backup  查看备份状态（filess.io 托管，返回说明）
router.get('/backup', async (req, res) => {
  return ok(res, {
    provider: 'filess.io',
    note: '数据库由 filess.io 托管，备份/恢复请在 filess.io 控制台执行',
    supported: false,
  });
});

// POST /api/system/backup  触发备份（返回说明，实际由托管平台负责）
router.post('/backup', async (req, res) => {
  await audit(req.user.username, 'system.backup', 'database', '超级管理员触发备份');
  return ok(res, {
    message: '备份请求已记录，实际备份由 filess.io 平台执行，请在 filess.io 控制台查看',
  });
});

// GET /api/system/version  版本信息
router.get('/version', async (req, res) => {
  return ok(res, {
    appVersion: '1.0.0',
    apiVersion: 'v-mysql-fix2-20261213',
    buildTime: '2026-12-20',
  });
});

export default router;
