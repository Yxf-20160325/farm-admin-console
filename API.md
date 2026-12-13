# Farm 管理后台 API 契约 v1

Base URL: `/api`。除标注 public 的接口外，全部需要请求头 `Authorization: Bearer <token>`。
响应统一 `{ ok: true, data: ... }`，失败 `{ ok: false, error: "..." }`（HTTP 4xx/5xx）。

## 角色与权限
- `admin`：全部
- `planner`：missions / approvals(提交) / analytics(读)
- `support`：players / cdkeys(读) / analytics(读)
- `ops`：cdkeys / events / announcements / analytics / settings / backups

## 认证
| 方法 | 路径 | body | 说明 |
|---|---|---|---|
| POST | /auth/login | `{username,password}` | `{token,role,mustChangePassword}` |
| POST | /auth/change-password | `{oldPassword,newPassword}` | |
| GET | /auth/me | | `{id,username,role,permissions}` |
| POST | /auth/logout | | |

## 关卡 / XML 配置
| 方法 | 路径 | body | 说明 |
|---|---|---|---|
| GET | /missions | | `[{level,fileName,startMoney,targetMoney,maxTime,updatedAt,published}]` |
| GET | /missions/:level | | `{level,xml,form,versions:[{id,author,note,createdAt,published}]}` |
| PUT | /missions/:level | `{xml,form,note}` | 保存草稿并生成版本 |
| POST | /missions/:level/validate | `{xml}` | `{ok,errors:[string]}` |
| GET | /missions/:level/versions | | `[version]` |
| POST | /missions/:level/rollback | `{versionId}` | |
| POST | /missions/:level/publish | `{versionId}` | 生成审批单（planner 需审批） |
| POST | /missions/import | `{level,xml,note}` | |
| GET | /missions/active | | 客户端可见的已发布配置摘要 |

`form` 结构：
```
{ target:{startMoney,targetMoney,maxTime,maxCustomer,targetCustomerRate,startScene},
  star:{twoStar,threeStar,reward:[a,b,c]},
  tip:{vi,en,cn},
  farm:{fields:[{id,startNumber,currentNumber,maxLevel,startLevel,currentLevel,targetNumber,targetLevel}],
        breeds:[{idBreed,startNumber,targetNumber}], isCanSick},
  factory:{countPosition,machines:[{id,startNumber,maxLevel,startLevel,currentLevel,targetNumber,targetLevel}],
           positionUnlock:{positionUnLockBegin,currentNumber,targetPositionUnlock,isCanBreak}},
  shop:{products:[{id,startNumber,currentNumber,targetSell,targetProduction}]},
  city:{buildingsOpen:[int],targetNumberLoterry,isCanSick,training:{targetNumber,targetLevel}} }
```

## 玩家 / 存档
| 方法 | 路径 | body | 说明 |
|---|---|---|---|
| GET | /players?q&page&limit | | `{items:[{id,deviceId,platform,appVersion,mission,diamond,heart,coin,lastSeen,banned,createdAt}],total}` |
| GET | /players/:id | | `{player,saves:[...],events:[...],errors:[...],redemptions:[...]}` |
| POST | /players/:id/grant | `{kind:"diamond"\|"coin"\|"heart",amount,reason}` | |
| POST | /players/:id/ban | `{reason}` | |
| POST | /players/:id/unban | | |
| POST | /players/:id/reset-save | | |
| GET | /players/:id/snapshots | | |
| POST | /players/:id/snapshots | `{note}` | 手动快照 |
| POST | /players/:id/snapshots/:snapshotId/restore | | |
| GET | /players/export.csv | | |

## 数据看板
| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /analytics/overview | `{dau,newPlayers,totalPlayers,totalEvents,errorsToday,cdkeyRedeemed}` |
| GET | /analytics/funnel | `[{level,entered,passed,rate,dropRate}]` |
| GET | /analytics/economy | `[{date,coinIn,coinOut,diamondIn,diamondOut}]` |
| GET | /analytics/retention | `[{day,d1,d7}]` |
| GET | /analytics/errors | `[{message,count,lastSeen,stack}]` |
| GET | /analytics/crashes | `[{id,hash,summary,count,createdAt}]` |

## CDKEY
| 方法 | 路径 | body | 说明 |
|---|---|---|---|
| GET | /cdkeys?q&status&page&limit | | `{items,total}` |
| GET | /cdkeys/stats | | `{generated,redeemed,unused,revoked}` |
| POST | /cdkeys/generate | `{count,batch,reward:{diamond,coin,heart},expiresAt,note}` | 返回生成的码数组 |
| GET | /cdkeys/:code | | 详情 + 核销记录 |
| POST | /cdkeys/:code/revoke | | |
| POST | /cdkeys/export.csv | | |
| POST | /redeem (public) | `{code,playerId}` | 游戏侧核销 `{ok,reward,message}` |

## 活动 / 公告
| 方法 | 路径 | 说明 |
|---|---|---|
| GET/POST | /events | CRUD，字段 `{id,title,type,config,startAt,endAt,enabled}` |
| PUT/DELETE | /events/:id | |
| GET/POST | /announcements | `{id,title,content,bannerUrl,startAt,endAt,enabled}` |
| PUT/DELETE | /announcements/:id | |

## 权限 / 审计 / 审批 / 设置
| 方法 | 路径 | 说明 |
|---|---|---|
| GET/POST | /users | `{id,username,role,disabled,createdAt}` |
| PUT/DELETE | /users/:id | |
| GET | /audit?q&page&limit | `[{id,actor,action,target,detail,createdAt}]` |
| GET | /approvals | `[{id,type,target,submitter,status,createdAt}]` |
| POST | /approvals/:id/approve | |
| POST | /approvals/:id/reject | `{reason}` |
| GET/PUT | /settings | 键值设置（含 remoteBaseUrl、pollIntervalSec） |
| GET/POST | /backups | 列出 / 手动备份 |
| GET | /backups/:name/download | |
| POST | /backups/:name/restore | |

## 游戏客户端上报（public）
| 方法 | 路径 | body | 说明 |
|---|---|---|---|
| POST | /client/register | `{deviceId,platform,appVersion}` | `{playerId,token}` |
| POST | /client/save | `{playerId,mission,diamond,heart,coin,materials:[],products:[],guidedLevels:[],raw}` | 存档快照 |
| POST | /client/event | `{playerId,type,level,payload}` | type: `level_enter`,`level_pass`,`level_fail`,`purchase`,`grant` |
| POST | /client/error | `{playerId,message,stack}` | MessageLog 错误聚合 |
| POST | /client/crash | `{playerId,hash,summary,blobBase64}` | mono_crash blob |
| GET | /client/config?appVersion&deviceId | | `{serverTime,pollIntervalSec,missions:{level:{version,xml,form}},events:[],announcements:[],settings:{}}` |
