# 多人联机模式 — 服务器架构说明

本模块为 Unity 单机农场游戏增加多人联机（访友农场 / 合作农场）服务端。服务端基于现有 Node.js + Express + MySQL 后台（`web/` 目录），新增 **REST 管理接口（8787 端口）** + **WebSocket 游戏服务（8788 端口）**。

---

## 一、架构概览

```
Unity 客户端
   ├─ HTTPS/HTTP  ——>  Express REST API  (8787)   /api/farm/*
   │                    (创建/加入/离开房间、查地块、查玩家)
   │
   └─ WebSocket   ——>  ws-farm.js        (8788)   join_room / field_update / chat
                    (实时同步：种地、收割、聊天、玩家进出)

Express 服务 (index.js)         WebSocket 服务 (ws-farm.js)
   ├── /api/farm/rooms              wss.on('connection')
   ├── /api/farm/rooms/:id            join_room  ->  room_joined / player_join
   ├── /api/farm/rooms/:id/join       field_update -> field_sync (广播)
   ├── /api/farm/rooms/:id/leave      chat        -> chat (广播)
   ├── /api/farm/fields               leave_room   -> room_left / player_leave
   └── /api/farm/me
```

- **REST（8787）**：幂等、可查询，适合房间列表、房间详情、地块状态拉取、玩家信息。
- **WS（8788）**：长连接、低延迟广播，适合种地/收割状态实时同步、聊天、玩家进出通知。
- 两端共享同一个 MySQL 数据库（`farm_*` 表），数据一致。
- WS 服务器在 HTTP `listen` 之后启动，不阻塞 HTTP 服务；MySQL 连接暂不可用时，HTTP 仍可启动（WS 涉及 DB 的操作会报错返回客户端）。

---

## 二、数据库表（自动建立）

服务器启动时会自动执行 `CREATE TABLE IF NOT EXISTS`（位于 `web/server/db.js`），幂等，可重复部署。

| 表 | 用途 |
|---|---|
| `farm_rooms` | 房间：id、owner_id、name、code(8 位邀请码)、max_players、status(open/closed)、created_at |
| `farm_room_members` | 房间成员：room_id、player_id、joined_at、is_host、is_ready、(room_id,player_id) 唯一 |
| `farm_fields` | 农场地块：room_id、player_id、field_id(1-8)、crop_type、level、status(idle/planting/ready)、growth、planted_at、(room_id,player_id,field_id) 唯一 |
| `farm_visits` | 访问记录：visitor_id、host_id、farm_id、visited_at |

现有 `players`、`saves` 表复用，无需改动。

---

## 三、REST API（前缀 `/api/farm`）

所有涉及玩家操作的接口需先通过 `clientAuth`（带 `playerId`，可放在 body / query / `x-player-id` header）。

### 3.1 获取房间列表
```
GET /api/farm/rooms
```
返回当前 `status='open'` 的房间，带成员人数。

### 3.2 创建房间
```
POST /api/farm/rooms
Body: { playerId, name?, maxPlayers? }   // maxPlayers 2-8，默认 4
Resp: { roomId, code, name, maxPlayers }
```
服务端生成唯一 8 位房间码，初始化该玩家 8 块空地（field_id 1-8），玩家自动成为房主(is_host=1)。

### 3.3 房间详情（含成员）
```
GET /api/farm/rooms/:id
Resp: { room: {...}, members: [{playerId, platform, mission, coin, diamond, heart, isHost, isReady, joinedAt}] }
```

### 3.4 加入房间
```
POST /api/farm/rooms/:id/join
Body: { playerId }
Resp: { joined: true, roomId, code }
```
检查房间是否开放、是否已满、玩家是否已在房中。加入后自动为玩家初始化 8 块地。

### 3.5 离开房间
```
DELETE /api/farm/rooms/:id/leave
Body: { playerId }
Resp: { left: true, roomId }
```
房间成员归零时自动删除房间及其地块数据。

### 3.6 查房间所有地块
```
GET /api/farm/fields?roomId=1
Resp: [{id, roomId, playerId, fieldId, cropType, level, plantedAt, status, growth}, ...]
```

### 3.7 保存单块地（REST 兜底）
```
POST /api/farm/fields
Body: { playerId, roomId, fieldId, cropType, level, status, growth }
Resp: { saved: true }
```
服务端 authoritative 写入，用于客户端断线重连后拉取状态或定期落盘。

### 3.8 我的农场概况
```
GET /api/farm/me?playerId=3   (或 body/header 传 playerId)
Resp: { playerId, mission, coin, diamond, heart, lastSeen, save: {...} }
```

---

## 四、WebSocket 协议（端口 8788）

连接 `ws://<host>:8788`，收发 JSON 消息，每条消息有一个字段 `type`。

### 4.1 客户端 → 服务端

| type | 说明 | 字段 |
|---|---|---|
| `join_room` | 加入房间并同步状态 | `roomId`, `playerId`, `name?` |
| `field_update` | 种植/收割/改地块状态（服务端入库+广播） | `fieldId`, `cropType`, `level`, `status`, `growth` |
| `chat` | 房间内聊天 | `text` |
| `leave_room` | 离开房间 | — |

### 4.2 服务端 → 客户端

| type | 说明 | 字段 |
|---|---|---|
| `room_joined` | 加入成功，下发房间与当前全量状态 | `room`, `members[]`, `fields[]` |
| `player_join` | 广播：有玩家加入 | `roomId`, `playerId`, `name`, `at` |
| `player_leave` | 广播：有玩家离开 | `roomId`, `playerId`, `at` |
| `field_sync` | 广播：某玩家地块变更 | `playerId`, `name`, `fieldId`, `cropType`, `level`, `status`, `growth`, `plantedAt`, `at` |
| `chat` | 广播：聊天消息 | `playerId`, `name`, `text`, `at` |
| `room_left` | 确认离开 | — |
| `error` | 错误提示 | `error` |

WS 通过心跳（ping/pong，30 秒）保持连接，空闲连接会被终止。

---

## 五、启动与运行

```bash
cd /Users/test/Desktop/Farm/web

# 安装依赖（已含 ws）
npm install

# 启动（开发：API + 前端）
npm run dev

# 仅启动 API + WS 联机服务
npm run server
# 或直接
node server/index.js
```

启动日志示例：
```
[db] 表结构就绪
[farm-admin] API 已启动: http://0.0.0.0:8787
[farm-ws] 联机农场 WebSocket 已启动: ws://0.0.0.0:8788
```

环境变量：
- `PORT`：HTTP 端口（默认 8787）
- `FARM_WS_PORT`：WS 端口（默认 8788）
- `DATABASE_URL`：MySQL 连接串（已在 `.env` 配置）

---

## 六、Unity 客户端对接建议

1. **玩家身份**：登录后取得 `playerId`（现有 `players` 表 id），所有联机请求携带 `playerId`。
2. **房间流程**：
   - 创建房间 → 取得 `code` 分享给好友；或输入好友 `code`（需另建“按 code 加入”接口，当前支持按房间 id 加入）。
   - 加入房间 → WS `join_room`，收到 `room_joined` 后本地建立房间与 8 块地 UI。
   - 种地/收割 → 先本地预测表现，同时发 WS `field_update`；收到 `field_sync` 后统一所有客户端地块状态（服务端 authoritative，以服务端为准）。
   - 退出房间 → WS `leave_room` 或连接断开，服务端自动清理并广播 `player_leave`。
3. **断线重连**：重新 WS 连接，`join_room` 后服务端下发全量 `fields[]`，恢复地块状态；调用 `GET /api/farm/fields?roomId=` 兜底拉取。
4. **防作弊**：关键操作（收割产出、货币变更）在 WS handler 中仅记录地块状态，货币/产出结算建议在 REST `/api/farm/fields` 或独立结算接口再做服务端校验，避免客户端造假。

---

## 七、后续可扩展方向

| 功能 | 实现思路 |
|---|---|
| 按房间码加入 | 新增 `POST /api/farm/rooms/join-by-code?code=XXXX`，按 `code` 查 `farm_rooms` 再 join |
| 房主特权 | `is_host` 可踢人、设置房间密码、开始/结束游戏 |
| 作物成长定时器 | 服务端定时扫描 `status='planting'` 且超时的地块，自动改为 `ready` 并广播 `field_sync` |
| 访友农场 | 玩家 A 访问玩家 B 的个人农场，记录 `farm_visits`，限制可操作地块（仅浇水/除虫，不收割） |
| 货币结算 | 收割后在 REST 接口校验产出，更新 `players.coin/diamond` 并写入 `saves` |
| 防作弊/审计 | 所有 `field_update` 写入 `events` 表，异常增长（growth 突增）触发审计日志 |
| 房间持久化 | 房间满员后自动 `status='closed'`，支持定时任务清理空房间 |

---

## 八、已验证接口（本地测试通过）

- `POST /api/farm/rooms` 创建房间 ✓
- `GET /api/farm/rooms` 列表 ✓
- `GET /api/farm/rooms/:id` 房间详情+成员 ✓
- `POST /api/farm/rooms/:id/join` 加入（重复加入返回 409）✓
- `GET /api/farm/fields?roomId=` 8 块地初始状态 ✓
- `GET /api/farm/me` 玩家概况 ✓
- WS `join_room` / `field_update` / `chat` 双客户端同房广播 ✓

文件清单：
- `web/server/db.js` — 新增 `farm_*` 表建表语句
- `web/server/routes/farm.js` — REST 路由（新建）
- `web/server/ws-farm.js` — WebSocket 联机服务（新建）
- `web/server/index.js` — 接入 `./ws-farm.js` 与 `/api/farm` 路由
- `web/server/schema-farm.sql` — 独立建表 SQL（供手动/部署时执行）

---

## 九、Admin 管理面板 — 多人联机管理（侧边栏）

在 admin 管理控制台侧边栏新增「多人联机」菜单（仅 admin / ops 角色可见），对应前端组件 `web/src/components/Multiplayer.jsx`。数据每 15 秒定时轮询刷新。

### 9.1 界面功能
| 标签页 | 内容 |
|---|---|
| 服务器状态 | 联机节点在线/离线、连接数、房间数、玩家数、心跳延迟、最后心跳时间；顶部汇总卡片 |
| 房间管理 | 所有房间列表（房间名/邀请码/房主/成员/地块/状态），支持搜索；点击「详情」查看成员与地块 |
| 在线玩家 | 房间内玩家实时监控（玩家ID/房间/平台/关卡/货币/加入时间），支持「踢出」 |

管理操作：**踢出玩家**（强制断开 WS 连接 + 删除成员）、**解散房间**（断开全部成员 + 删除房间数据），均有二次确认弹窗，并写入审计日志。

### 9.2 联机服务器静默连接管理服务器
`ws-farm.js` 启动后通过内部共享密钥（`x-farm-ws-secret` 请求头）静默连接管理服务器，**全程无控制台噪音**：
1. 启动即 `POST /api/multiplayer/internal/ws/register` 注册节点（nodeId / host / port）。
2. 每 15 秒 `POST /api/multiplayer/internal/ws/heartbeat` 上报实时连接数/房间数/玩家数/延迟，**并顺带拉取待执行管理指令**，一次请求完成上报+取指令。
3. 管理服务器下发 `kick_player` / `dissolve_room` 指令后，节点在下次心跳取回并执行，随后 `POST /internal/ws/command-result` 回传结果。
4. 管理服务器 90 秒未收到心跳即判定节点离线；管理面板状态页实时反映。
5. 管理服务器暂不可用时，联机服务照常运行，心跳静默重试。

### 9.3 管理 REST API（权限 admin/ops）
前缀 `/api/multiplayer`，需 Bearer Token，`ops` 角色增加 `multiplayer` 权限点：

| 接口 | 说明 |
|---|---|
| `GET /api/multiplayer/status` | 联机节点状态与汇总 |
| `GET /api/multiplayer/rooms?q=` | 房间列表（搜索） |
| `GET /api/multiplayer/rooms/:id` | 房间详情（成员 + 地块） |
| `GET /api/multiplayer/online-players` | 在线玩家实时监控 |
| `POST /api/multiplayer/kick` | `{roomId, playerId, reason}` 踢出玩家 |
| `POST /api/multiplayer/dissolve` | `{roomId}` 解散房间 |

内部接口（密钥认证，非 Token）：
- `POST /api/multiplayer/internal/ws/register`
- `POST /api/multiplayer/internal/ws/heartbeat`（返回 pending commands）
- `POST /api/multiplayer/internal/ws/command-result`

### 9.4 配置项（`server/ws-secret.js` / `.env`）
| 环境变量 | 说明 | 默认值 |
|---|---|---|
| `FARM_WS_SECRET` | 内部共享密钥 | `farm-local-ws-secret-2026` |
| `FARM_WS_NODE_ID` | 节点ID | `farm-ws-node-1` |
| `FARM_ADMIN_API_BASE` | 管理服务器地址 | `http://127.0.0.1:8787` |

生产部署务必修改 `FARM_WS_SECRET`，与管理服务器保持一致。

### 9.5 新增/修改文件（管理面板部分）
- `web/server/db.js` — 新增 `farm_ws_nodes`、`farm_ws_commands` 表
- `web/server/ws-secret.js` — 共享密钥与节点配置（新建）
- `web/server/routes/multiplayer.js` — 内部注册/心跳接口 + 管理 REST 接口（新建）
- `web/server/ws-farm.js` — 静默注册、心跳上报、指令执行（修改）
- `web/server/middleware.js` — ops 角色增加 multiplayer 权限（修改）
- `web/server/index.js` — 挂载 `/api/multiplayer` 路由（修改）
- `web/src/components/Layout.jsx` — 侧边栏「多人联机」入口（修改）
- `web/src/components/Multiplayer.jsx` — 管理面板组件（新建）
- `web/src/api.js` — multiplayer API 封装（修改）
- `web/src/App.jsx` — 注册页面路由（修改）
- `web/src/styles.css` — 节点状态点样式（修改）

## 十、单端口部署（Railway 等）

- `server/index.js` 将 `app.listen()` 返回的 `httpServer` 传给 `start(httpServer)`；
- `server/ws-farm.js` 除独立 `FARM_WS_PORT`（默认 8788）外，还用 `WebSocketServer({ noServer: true })` 监听 HTTP 的 `upgrade` 事件，因此单端口平台可通过 `wss://<域名>/` 直接联机；
- Unity 客户端填写 `https://farm-admin-console-production.up.railway.app` 时会自动使用同域 `wss://`。
- 内部默认管理地址（`server/ws-secret.js` 的 `ADMIN_API_BASE`、`unity/AnalyticsReporter.cs` 的 `baseUrl`）已指向 Railway 线上地址。
