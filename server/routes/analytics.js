import express from 'express';
import { db } from '../db.js';
import { ok, today } from '../util.js';
import { auth } from '../middleware.js';

const router = express.Router();
router.use(auth('analytics'));

router.get('/overview', async (req, res) => {
  const dau = (await db.prepare(`SELECT COUNT(*) n FROM players WHERE date(last_seen)=date('now')`).get()).n;
  const newPlayers = (await db.prepare(`SELECT COUNT(*) n FROM players WHERE date(created_at)=date('now')`).get()).n;
  const totalPlayers = (await db.prepare('SELECT COUNT(*) n FROM players').get()).n;
  const totalEvents = (await db.prepare('SELECT COUNT(*) n FROM events').get()).n;
  const errorsToday = (await db.prepare("SELECT COALESCE(SUM(`count`),0) n FROM errors WHERE date(last_seen)=CURDATE()").get()).n;
  const cdkeyRedeemed = (await db.prepare('SELECT COUNT(*) n FROM redemptions').get()).n;
  return ok(res, { dau, newPlayers, totalPlayers, totalEvents, errorsToday, cdkeyRedeemed });
});

router.get('/funnel', async (req, res) => {
  const entered = {};
  const passed = {};
  for (const r of await db.prepare(`SELECT level,COUNT(*) n FROM events WHERE type='level_enter' GROUP BY level`).all()) entered[r.level] = r.n;
  for (const r of await db.prepare(`SELECT level,COUNT(*) n FROM events WHERE type='level_pass' GROUP BY level`).all()) passed[r.level] = r.n;
  const levels = [...new Set([...Object.keys(entered), ...Object.keys(passed)])].map(Number).sort((a, b) => a - b);
  return ok(res, levels.map(level => {
    const e = entered[level] || 0, p = passed[level] || 0;
    return { level, entered: e, passed: p, rate: e ? Math.round(p / e * 1000) / 10 : 0, dropRate: e ? Math.round((e - p) / e * 1000) / 10 : 0 };
  }));
});

router.get('/economy', async (req, res) => {
  const rows = await db.prepare(`SELECT date(created_at) day,
    SUM(CASE WHEN type='coin_in' THEN CAST(json_extract(payload_json,'$.amount') AS SIGNED) ELSE 0 END) coinIn,
    SUM(CASE WHEN type='coin_out' THEN CAST(json_extract(payload_json,'$.amount') AS SIGNED) ELSE 0 END) coinOut,
    SUM(CASE WHEN type='diamond_in' THEN CAST(json_extract(payload_json,'$.amount') AS SIGNED) ELSE 0 END) diamondIn,
    SUM(CASE WHEN type='diamond_out' THEN CAST(json_extract(payload_json,'$.amount') AS SIGNED) ELSE 0 END) diamondOut
    FROM events WHERE type IN ('coin_in','coin_out','diamond_in','diamond_out')
    GROUP BY day ORDER BY day DESC LIMIT 30`).all();
  return ok(res, rows.map(r => ({ date: r.day, coinIn: r.coinIn || 0, coinOut: r.coinOut || 0, diamondIn: r.diamondIn || 0, diamondOut: r.diamondOut || 0 })));
});

router.get('/retention', async (req, res) => {
  // 按注册日分组：D1 = 注册次日仍有 last_seen 的占比；D7 = 注册后第7天仍有的占比
  // created_at/last_seen 均为 ISO 字符串，MySQL DATE() 可直接解析；全量在 SQL 侧聚合，避免拉全表进内存
  const rows = await db.prepare(`
    SELECT
      DATE(created_at) AS day,
      COUNT(*) AS players,
      SUM(CASE WHEN DATE(last_seen) = DATE_ADD(DATE(created_at), INTERVAL 1 DAY) THEN 1 ELSE 0 END) AS d1_count,
      SUM(CASE WHEN DATE(last_seen) >= DATE_ADD(DATE(created_at), INTERVAL 7 DAY) THEN 1 ELSE 0 END) AS d7_count
    FROM players
    GROUP BY DATE(created_at)
    ORDER BY day DESC
    LIMIT 30
  `).all();
  const out = rows.map((r) => {
    const total = Number(r.players) || 0;
    const d1 = Number(r.d1_count) || 0;
    const d7 = Number(r.d7_count) || 0;
    return {
      day: r.day,
      players: total,
      d1: total ? Math.round(d1 / total * 1000) / 10 : 0,
      d7: total ? Math.round(d7 / total * 1000) / 10 : 0,
    };
  });
  return ok(res, out);
});

router.get('/errors', async (req, res) => {
  const rows = await db.prepare('SELECT message,MAX(stack) stack,SUM(`count`) AS cnt,MAX(last_seen) last_seen FROM errors GROUP BY message ORDER BY cnt DESC LIMIT 100').all();
  return ok(res, rows.map(r => ({ message: r.message, stack: r.stack, count: r.cnt, lastSeen: r.last_seen })));
});

router.get('/crashes', async (req, res) => {
  const rows = await db.prepare('SELECT hash,SUM(1) AS cnt,MAX(summary) summary,MAX(created_at) created_at FROM crashes GROUP BY hash ORDER BY cnt DESC LIMIT 100').all();
  return ok(res, rows.map(r => ({ hash: r.hash, summary: r.summary, count: r.cnt, createdAt: r.created_at })));
});

// 按玩家分组的报错：每个玩家下面挂着他自己的错误列表。
router.get('/player-errors', async (req, res) => {
  const rows = await db.prepare(`SELECT e.player_id, e.message, e.stack, e.\`count\`, e.last_seen,
      p.device_id, p.platform, p.app_version, p.mission
    FROM errors e LEFT JOIN players p ON p.id=e.player_id
    ORDER BY e.last_seen DESC LIMIT 500`).all();
  const groups = {};
  for (const r of rows) {
    const pid = r.player_id || 0;
    if (!groups[pid]) groups[pid] = {
      playerId: pid,
      deviceId: r.device_id || null,
      platform: r.platform || null,
      appVersion: r.app_version || null,
      mission: r.mission ?? null,
      total: 0,
      errors: [],
    };
    groups[pid].total += Number(r.count) || 0;
    groups[pid].errors.push({
      message: r.message, stack: r.stack, count: r.count, lastSeen: r.last_seen,
    });
  }
  const out = Object.values(groups).sort((a, b) => b.total - a.total);
  return ok(res, out);
});

export default router;
