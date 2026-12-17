// 联机服务器与管理服务器之间的内部共享密钥。
// 生产环境请通过环境变量 FARM_WS_SECRET 覆盖，默认值为本地开发用。
import 'dotenv/config';

export const WS_SECRET = process.env.FARM_WS_SECRET || 'farm-local-ws-secret-2026';
export const NODE_ID = process.env.FARM_WS_NODE_ID || 'farm-ws-node-1';
export const ADMIN_API_BASE = process.env.FARM_ADMIN_API_BASE || 'https://farm-admin-console-production.up.railway.app';
