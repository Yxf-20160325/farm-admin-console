# Farm 管理后台

老 Unity 农场游戏的全功能 Web 管理后台：关卡配置、玩家存档、数据看板、CDKEY、活动公告、权限审计、配置热更新。

技术栈：React 18 + Vite 6 + Node 24 内置 `node:sqlite`（零外部数据库依赖）。

## 快速开始

```bash
cd web
npm install
npm run dev
```

- 前端：http://localhost:5173
- API：http://localhost:8787/api
- 健康检查：http://localhost:8787/api/health

生产模式：
```bash
npm run build        # 生成 dist/
npm start            # Express 同时托管静态页面 + API（8787 端口）
```

## 初始账号

`admin` / `admin123` —— 首次登录强制修改密码。

角色：`admin`（全部）、`planner`（关卡/审批）、`support`（玩家/客服）、`ops`（运营/活动/设置/备份）。

## 目录

```
web/
├── API.md                  # 完整 API 契约
├── index.html
├── vite.config.js
├── src/                    # React 前端
│   ├── api.js              # fetch 封装
│   ├── App.jsx             # 布局与页面切换
│   ├── components/         # 各功能页面
│   └── styles.css
└── server/
    ├── index.js            # Express 入口 + 认证 + 关卡配置路由
    ├── db.js               # SQLite 建表 + 种子
    ├── middleware.js       # 鉴权 / 角色权限
    ├── xml.js              # DataMission XML 解析/序列化/表单互转
    ├── util.js             # 工具
    ├── backup-scheduler.js # 每日自动备份（保留 30 份）
    └── routes/
        ├── players.js      # 玩家/存档/发奖/封禁/快照
        ├── analytics.js    # 看板数据
        ├── cdkeys.js       # CDKEY 管理
        ├── redeem.js       # 游戏侧核销
        ├── client.js       # 客户端上报 + 配置拉取
        └── ops.js          # 用户/审计/审批/设置/备份/活动/公告
```

数据存放：`web/data/farm.db`，备份在 `web/data/backups/`。

## Unity 客户端接入

客户端模块在 `Assets/Scripts/Common/AnalyticsReporter.cs`。部署步骤：

1. 在后台「系统设置」把 `remoteBaseUrl` 改成真实域名（当前占位 `https://api.example.com`）。
2. 在 `AnalyticsReporter.cs` 里把 `BaseUrl` 常量改成同一地址，并设 `enabled = true`。
3. 游戏启动后自动按设备 ID 注册、定时上报存档与拉取配置（默认 5 分钟，可在后台改 `pollIntervalSec`）。

接口见 [API.md](API.md) 的「游戏客户端上报」一节。

## 配置热更新流程

1. 关卡配置页编辑 → 保存草稿（生成版本）。
2. 发布：管理员直接生效；策划提交审批单，管理员在「审批」页通过后生效。
3. 游戏客户端轮询 `GET /client/config` 拉取已发布配置。
4. 任意时刻可在版本列表回滚。

## 常见操作

- 改管理员密码：登录后顶部菜单，或「权限审计」→ 用户管理。
- 备份/恢复：系统设置 → 备份管理。恢复会先自动备份当前库，需重启服务。
- 导出玩家/CDKEY：对应页面「导出 CSV」按钮。

## 部署持久化（重要）

SQLite 数据库位于 `data/farm.db`。默认它随项目目录存放，**每次重新部署都会重置**。

- 本地 / 自有服务器：项目目录持久，数据不会丢，无需额外配置。
- Render 免费层：**不支持持久磁盘**，每次部署会清空 `data/`，数据库回到初始状态（含默认密码、50 关草稿重新导入）。
- Render 付费层：在 `render.yaml` 的服务配置里添加持久磁盘，挂载到 `/opt/render/project/src/data`，即可跨部署保留数据：

```yaml
disk:
  name: farm-admin-data
  mountPath: /opt/render/project/src/data
  sizeGB: 1
```

注意：50 个关卡 XML 随仓库发布，服务启动时若数据库为空会自动导入，因此即使磁盘重置，关卡内容也不会缺失；但玩家数据、关卡编辑、CDKEY 等运营数据会丢失。
