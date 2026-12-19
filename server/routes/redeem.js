import express from 'express';
import { db } from '../db.js';
import { ok, fail, now, jsonParse } from '../util.js';
import { clientAuth } from '../middleware.js';

const router = express.Router();

// 兑换码核销（游戏侧调用）
router.post('/redeem', clientAuth, async (req, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase();
  if (!code) return fail(res, '请输入兑换码');
  const c = await db.prepare('SELECT * FROM cdkeys WHERE code=?').get(code);
  if (!c) return fail(res, '兑换码不存在');
  if (c.status !== 'unused') return fail(res, c.status === 'redeemed' ? '兑换码已被使用' : '兑换码已撤销');
  if (c.expires_at && c.expires_at < now()) return fail(res, '兑换码已过期');

  const reward = jsonParse(c.reward_json, {}) || {};
  const p = req.player;
  const diamond = parseInt(reward.diamond, 10) || 0;
  const coin = parseInt(reward.coin, 10) || 0;
  const heart = parseInt(reward.heart, 10) || 0;

// 事务式核销：先标记（原子去重），失败即冲突
  const upd = await db.prepare(`UPDATE cdkeys SET status='redeemed' WHERE code=? AND status='unused'`).run(code);
  if (upd.changes === 0) return fail(res, '兑换码状态冲突，请重试');
  const updated = await db.prepare('SELECT status FROM cdkeys WHERE code=?').get(code);
  await db.prepare('UPDATE players SET diamond=diamond+?,coin=coin+?,heart=heart+?,last_seen=? WHERE id=?')
    .run(diamond, coin, heart, now(), p.id);
  await db.prepare('INSERT INTO redemptions(cdkey_id,player_id,created_at) VALUES(?,?,?)').run(c.id, p.id, now());
  await db.prepare('INSERT INTO grant_log(player_id,kind,amount,reason,actor,created_at) VALUES(?,?,?,?,?,?)')
    .run(p.id, 'redeem', diamond + coin + heart, `CDKEY:${code}`, 'system', now());

  return ok(res, { reward: { diamond, coin, heart }, message: '兑换成功' });
});

export default router;
