import { WebSocketServer } from 'ws';
import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.js';
import { now } from './util.js';
import { WS_SECRET, NODE_ID, ADMIN_API_BASE } from './ws-secret.js';

const WSS_PORT = Number(process.env.FARM_WS_PORT || 8788);

// ---------- 内存房间：ws -> {roomId, playerId, name} ----------
const clients = new Map();
const roomClients = new Map(); // roomId -> Set<ws>

function broadcastRoom(roomId, message, exceptWs = null) {
  const set = roomClients.get(roomId);
  if (!set) return;
  const payload = JSON.stringify(message);
  for (const ws of set) {
    if (ws === exceptWs) continue;
    if (ws.readyState === 1) ws.send(payload);
  }
}

function leaveRoom(ws) {
  const info = clients.get(ws);
  if (!info) return;
  const set = roomClients.get(info.roomId);
  if (set) set.delete(ws);
  clients.delete(ws);
  broadcastRoom(info.roomId, {
    type: 'player_leave',
    roomId: info.roomId, playerId: info.playerId, at: now(),
  });
}

let wss = null;
let interval = null;

// ============ 静默连接管理服务器（注册 + 心跳 + 执行管理指令） ============
let adminTimer = null;
let bridgeStarted = false;

async function adminPost(path, body) {
  const res = await fetch(`${ADMIN_API_BASE}/api/multiplayer${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-farm-ws-secret': WS_SECRET },
    body: JSON.stringify(body || {}),
  });
  return res.json();
}

// 统计当前实时连接数 / 房间数 / 玩家数
function liveStats() {
  return {
    connections: (wss ? wss.clients.size : 0) + (sharedWss ? sharedWss.clients.size : 0),
    rooms: roomClients.size,
    players: clients.size,
  };
}

// 执行管理服务器下发的指令
async function executeCommand(cmd) {
  const { id, command, payload } = cmd || {};
  let success = false;
  const result = {};
  try {
    const roomId = payload?.roomId;
    const playerId = payload?.playerId;
    if (command === 'kick_player' && roomId && playerId) {
      const set = roomClients.get(roomId);
      if (set) {
        for (const ws of [...set]) {
          const info = clients.get(ws);
          if (info && info.playerId === playerId) {
            ws.send(JSON.stringify({ type: 'kicked', reason: payload.reason || '管理员踢出', at: now() }));
            leaveRoom(ws);
            try { ws.close(); } catch {} 
          }
        }
      }
      success = true;
    } else if (command === 'dissolve_room' && roomId) {
      const set = roomClients.get(roomId) || [];
      for (const ws of [...set]) {
        ws.send(JSON.stringify({ type: 'room_dissolved', roomId, reason: payload.reason || '管理员解散', at: now() }));
        leaveRoom(ws);
        try { ws.close(); } catch {}
      }
      roomClients.delete(roomId);
      success = true;
    } else {
      result.reason = '未知指令';
    }
  } catch (e) {
    result.error = e.message;
  }
  try { await adminPost('/internal/ws/command-result', { commandId: id, success, result }); } catch {}
}

async function startAdminBridge() {
  if (bridgeStarted) return;
  bridgeStarted = true;
  const register = async () => {
    try {
      await adminPost('/internal/ws/register', { nodeId: NODE_ID, host: '0.0.0.0', port: WSS_PORT });
    } catch (e) { /* 静默：管理服务器暂不可用时不影响联机服务 */ }
  };
  await register();
  adminTimer = setInterval(async () => {
    try {
      const started = Date.now();
      const stats = liveStats();
      const resp = await adminPost('/internal/ws/heartbeat', {
        nodeId: NODE_ID, ...stats, latencyMs: Date.now() - started,
      });
      const commands = resp?.data?.commands || [];
      for (const cmd of commands) executeCommand(cmd);
    } catch (e) { /* 静默重试 */ }
  }, 15000);
}

// ---------- WS 服务器 ----------
let sharedWss = null; // 复用 HTTP 端口的 WS（Railway/Render 等只暴露单个 HTTPS 端口时使用）

function allWsClients() {
  const arr = [];
  if (wss) for (const ws of wss.clients) arr.push(ws);
  if (sharedWss) for (const ws of sharedWss.clients) arr.push(ws);
  return arr;
}

function handleConnection(ws) {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    ws.on('message', async (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      const { type } = msg || {};

      if (type === 'join_room') {
        const { roomId, playerId, name } = msg;
        if (!roomId || !playerId) {
          ws.send(JSON.stringify({ type: 'error', error: '缺少 roomId/playerId' }));
          return;
        }
        const room = await db.prepare('SELECT * FROM farm_rooms WHERE id=?').get(roomId);
        if (!room) { ws.send(JSON.stringify({ type: 'error', error: '房间不存在' })); return; }
        if (room.status !== 'open') { ws.send(JSON.stringify({ type: 'error', error: '房间已关闭' })); return; }
        const member = await db.prepare('SELECT * FROM farm_room_members WHERE room_id=? AND player_id=?').get(roomId, playerId);
        if (!member) { ws.send(JSON.stringify({ type: 'error', error: '不在该房间' })); return; }

        leaveRoom(ws);
        clients.set(ws, { roomId, playerId, name: name || `玩家${playerId}` });
        if (!roomClients.has(roomId)) roomClients.set(roomId, new Set());
        roomClients.get(roomId).add(ws);

        const members = await db.prepare(`
          SELECT m.player_id, m.is_host, m.is_ready
          FROM farm_room_members m WHERE m.room_id=?
        `).all(roomId);
        const fields = await db.prepare('SELECT * FROM farm_fields WHERE room_id=? ORDER BY player_id, field_id').all(roomId);
        ws.send(JSON.stringify({
          type: 'room_joined',
          room: { id: room.id, code: room.code, name: room.name, maxPlayers: room.max_players },
          members: members.map(m => ({ playerId: m.player_id, isHost: !!m.is_host, isReady: !!m.is_ready })),
          fields: fields.map(f => ({
            playerId: f.player_id, fieldId: f.field_id, cropType: f.crop_type,
            level: f.level, status: f.status, growth: f.growth, plantedAt: f.planted_at,
          })),
        }));
        broadcastRoom(roomId, {
          type: 'player_join', roomId, playerId, name: name || `玩家${playerId}`, at: now(),
        }, ws);
        return;
      }

      if (type === 'field_update') {
        const info = clients.get(ws);
        if (!info) { ws.send(JSON.stringify({ type: 'error', error: '未加入房间' })); return; }
        const { fieldId, cropType, level, status, growth } = msg;
        if (fieldId == null || !status) {
          ws.send(JSON.stringify({ type: 'error', error: '参数缺失' })); return;
        }
        const member = await db.prepare('SELECT 1 FROM farm_room_members WHERE room_id=? AND player_id=?').get(info.roomId, info.playerId);
        if (!member) { ws.send(JSON.stringify({ type: 'error', error: '不在该房间' })); return; }
        await db.prepare(`
          INSERT INTO farm_fields(room_id, player_id, field_id, crop_type, level, status, growth, planted_at)
          VALUES(?,?,?,?,?,?,?,?)
          ON DUPLICATE KEY UPDATE crop_type=VALUES(crop_type), level=VALUES(level),
            status=VALUES(status), growth=VALUES(growth),
            planted_at=CASE WHEN VALUES(status)='planting' THEN VALUES(planted_at) ELSE planted_at END
        `).run(info.roomId, 0, fieldId, cropType || 'empty', level || 1, status, growth || 0,
          status === 'planting' ? now() : null); // player_id=0：房间共享地块行（所有成员看到同一份农场状态）
        broadcastRoom(info.roomId, {
          type: 'field_sync',
          playerId: info.playerId, name: info.name,
          fieldId, cropType: cropType || 'empty', level: level || 1, status,
          growth: growth || 0, plantedAt: status === 'planting' ? now() : null, at: now(),
        }, ws);
        return;
      }

      if (type === 'chat') {
        const info = clients.get(ws);
        if (!info) return;
        broadcastRoom(info.roomId, {
          type: 'chat', playerId: info.playerId, name: info.name,
          text: String(msg.text || '').slice(0, 200), at: now(),
        });
        return;
      }

      if (type === 'leave_room') {
        leaveRoom(ws);
        ws.send(JSON.stringify({ type: 'room_left' }));
        return;
      }
    });

    ws.on('close', () => leaveRoom(ws));
    ws.on('error', () => leaveRoom(ws));
}

function start(httpServer) {
  if (wss || sharedWss) return wss || sharedWss;

  // 独立端口（本地开发仍可用 ws://host:8788）
  try {
    wss = new WebSocketServer({ port: WSS_PORT });
    wss.on('connection', handleConnection);
    wss.on('error', (e) => { console.warn('[farm-ws] 独立端口 ' + WSS_PORT + ' 不可用: ' + e.message); });
  } catch (e) {
    console.warn('[farm-ws] 独立端口启动失败: ' + e.message);
    wss = null;
  }

  // 同端口 WebSocket：部署在只暴露一个端口的平台（Railway 等）时走 wss://域名/
  if (httpServer) {
    sharedWss = new WebSocketServer({ noServer: true });
    sharedWss.on('connection', handleConnection);
    sharedWss.on('error', (e) => { console.warn('[farm-ws] 同端口 WS 异常: ' + e.message); });
    httpServer.on('upgrade', (req, socket, head) => {
      try {
        sharedWss.handleUpgrade(req, socket, head, (ws) => sharedWss.emit('connection', ws, req));
      } catch (e) {
        try { socket.destroy(); } catch (e2) { /* ignore */ }
      }
    });
  }

  interval = setInterval(() => {
    for (const ws of allWsClients()) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);

  console.log(`[farm-ws] 联机农场 WebSocket 已启动: ws://0.0.0.0:${WSS_PORT}`
    + (sharedWss ? '（并在 HTTP 端口上接收同域 wss/ws 连接）' : ''));
  startAdminBridge();
  return wss || sharedWss;
}

export { start };
