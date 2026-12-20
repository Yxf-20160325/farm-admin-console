# Farm 管理后台

老 Unity 农场游戏的全功能 Web 管理后台：关卡配置、玩家存档、数据看板、CDKEY、活动公告、权限审计、配置热更新。

技术栈：React 18 + Vite 6 + Node 24 + MySQL（mysql2 驱动，数据存 filess.io 托管数据库）。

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
- 备份/恢复：数据由 filess.io 托管，请在 filess.io 控制台操作。
- 导出玩家/CDKEY：对应页面「导出 CSV」按钮。

## 数据库配置（filess.io MySQL）

数据持久化在 filess.io 托管 MySQL，重启/重新部署都不会丢。

**环境变量**：只需一个 `DATABASE_URL`（filess.io 面板复制的 mysql:// 连接串）：

```
DATABASE_URL=mysql://user:pass@host:port/dbname
```

- 本地开发：在项目根 `web/.env` 里填（已 gitignore，不会上传）。
- Render 线上：在服务的 Environment 里加同名变量。

**表隔离**：本应用所有表统一加 `farm_` 前缀（farm_users / farm_missions / farm_players 等），
与同一数据库里的其他应用数据完全隔离，互不干扰。

**建表与种子**：服务启动时自动建表、创建 admin/admin123 账号、导入 50 个关卡 XML（仅导入缺失的）。
注意 filess.io 免费层响应较慢，冷启动约需 30-40 秒（50 关导入约 100 次查询）。

**备份**：由 filess.io 平台负责，后台「备份管理」接口保留但仅返回说明提示。

## 初始账号

`admin` / `admin123` —— 首次登录强制修改密码。
角色：`admin`（全部）、`planner`（关卡/审批）、`support`（玩家/客服）、`ops`（运营/活动/设置）。

> 提示：如果数据库里已有旧的非 farm_ 前缀数据（其他应用），本应用不会读取或改动它们。

构建触发：重新编译前端 dist，修复 Y.sessions.list 未定义问题。
