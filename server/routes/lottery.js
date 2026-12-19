import express from 'express';
import { db, audit } from '../db.js';
import { ok, fail, now } from '../util.js';
import { auth } from '../middleware.js';

const router = express.Router();
router.use(auth('lottery'));

// GET /api/lottery/pool  获取奖池列表（仅 enabled=1）
router.get('/pool', async (req, res) => {
  const rows = await db.prepare('SELECT * FROM lottery_pool WHERE enabled=1 ORDER BY id ASC').all();
  const pool = {};
  rows.forEach((r, i) => { pool[String(i)] = {
    id: r.id, itemId: r.item_id, itemType: r.item_type, weight: r.weight,
    rewardKind: r.reward_kind, rewardAmount: r.reward_amount, minLevel: r.min_level,
    isFreeSpin: !!r.is_free_spin, enabled: !!r.enabled, createdAt: r.created_at,
  }; });
  return ok(res, pool);
});

// POST /api/lottery/pool  创建或更新奖池项：{ itemId, itemType, weight, rewardKind, rewardAmount, minLevel, isFreeSpin, enabled }
router.post('/pool', async (req, res) => {
  const { itemId, itemType = 'product', weight = 1, rewardKind = 'product', rewardAmount = 0, minLevel = 1, isFreeSpin = 0, enabled = 1 } = req.body || {};
  if (!itemId) return fail(res, '缺少 itemId');
  const t = now();
  const exists = await db.prepare('SELECT 1 FROM lottery_pool WHERE item_id=? AND item_type=?').get(itemId, itemType);
  if (exists) {
    await db.prepare(`UPDATE lottery_pool SET weight=?,reward_kind=?,reward_amount=?,min_level=?,is_free_spin=?,enabled=?,created_at=? WHERE item_id=? AND item_type=?`)
      .run(weight, rewardKind, rewardAmount, minLevel, isFreeSpin, enabled, t, itemId, itemType);
  } else {
    await db.prepare(`INSERT INTO lottery_pool(item_id,item_type,weight,reward_kind,reward_amount,min_level,is_free_spin,enabled,created_at)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(itemId, itemType, weight, rewardKind, rewardAmount, minLevel, isFreeSpin, enabled, t);
  }
  await audit(req.user.username, 'lottery.pool.upsert', `item:${itemId}:${itemType}`, JSON.stringify(req.body));
  return ok(res, { upserted: true, itemId, itemType });
});

// DELETE /api/lottery/pool/:itemId/:itemType  删除奖池项
router.delete('/pool/:itemId/:itemType', async (req, res) => {
  const { itemId, itemType } = req.params;
  await db.prepare('DELETE FROM lottery_pool WHERE item_id=? AND item_type=?').run(parseInt(itemId, 10), itemType);
  await audit(req.user.username, 'lottery.pool.delete', `item:${itemId}:${itemType}`, '');
  return ok(res, { deleted: true });
});

export default router;
