import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_DIR, DB_PATH } from './db.js';

// 每日自动备份：启动时执行一次，之后每 24 小时一次。保留最近 30 份。
function backup() {
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(DB_PATH, path.join(BACKUP_DIR, `auto-${stamp}.db`));
    const files = fs.readdirSync(BACKUP_DIR).filter(f => f.startsWith('auto-') && f.endsWith('.db')).sort();
    while (files.length > 30) {
      fs.unlinkSync(path.join(BACKUP_DIR, files.shift()));
    }
    console.log('[backup] 自动备份完成');
  } catch (e) {
    console.warn('[backup] 自动备份失败:', e.message);
  }
}

backup();
setInterval(backup, 24 * 60 * 60 * 1000).unref();
