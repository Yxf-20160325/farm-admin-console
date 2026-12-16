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
  // 按注册日分组：D1 = 注册后第 2 天仍有 last_seen 的玩家占比
  const all = await db.prepare('SELECT id,created_at,last_seen FROM players').all();
  const groups = {};
  for (const p of all) {
    const day = String(p.created_at).slice(0, 10);
    (groups[day] ||= []).push(p);
  }
  const out = [];
  for (const [day, list] of Object.entries(groups)) {
    const base = new Date(day + 'T00:00:00Z').getTime();
    const d1 = list.filter(p => {
      const t = new Date(String(p.last_seen)).getTime();
      return t >= base + 86400000 && t < base + 2 * 86400000;
    }).length;
    const d7 = list.filter(p => {
      const t = new Date(String(p.last_seen)).getTime();
      return t >= base + 7 * 86400000;
    }).length;
    out.push({ day, players: list.length, d1: Math.round(d1 / list.length * 1000) / 10, d7: Math.round(d7 / list.length * 1000) / 10 });
  }
  return ok(res, out.sort((a, b) => b.day.localeCompare(a.day)).slice(0, 30));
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
