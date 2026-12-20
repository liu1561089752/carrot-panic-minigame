# 萝卜别慌！（Carrot Panic）

一款基于原生 HTML5 Canvas 2D 构建的**竖屏单手塔防微信小游戏**，采用马卡龙粗描边纯矢量手绘卡通风格（全项目零系统 Emoji），融合了波间肉鸽三选一秘宝、盲盒障碍物、WiFi 超频格、虫洞传送阵、炮塔永久科研、无尽周赛排行榜与独立 Node.js 非云开发后端。

## 核心特色

- **竖屏单手操作**：全界面单手拇指热区设计，支持单手点选草地建塔、连续升阶不关窗、`1x / 2x / 3x` 极速倍速及障碍物/怪物点击集火。
- **4 大主题章节 × 24 关战役 + 无尽周赛**：
  - 第 1 章：绿野摸鱼村（1-1 ~ 1-6）
  - 第 2 章：蜜糖甜品街（2-1 ~ 2-6）
  - 第 3 章：赛博星夜城（3-1 ~ 3-6）
  - 第 4 章：海底摸鱼馆（4-1 ~ 4-6）
- **整活机制与肉鸽构筑**：
  - 6 种特色炮塔，支持图鉴 Lv.1~8 永久科研与 Lv.5 觉醒 + Lv.6~8 大师精研加成。
  - 盲盒开塔/暴富/冻屏、煤气罐连锁爆破、冰冻罐群体暴雪、WiFi 攻速超频格与虫洞折跃。
  - 12 种波间三选一脑洞秘宝与 7 项成长成就。
- **流量主接入（默认 fail-closed）**：
  - 环境按 `wx.getAccountInfoSync().miniProgram.envVersion` 区分 `develop / trial / release`；`trial/release` 域名缺失/非法时禁用联机，广告位缺失只禁用对应广告；均不阻止单机、不崩溃。
  - `AdManager` 校验微信 `adUnitId`、加载状态、防重入、每日次数、新用户保护、插屏冷却/每日上限/激励后抑制；没有真实广告位时自动隐藏广告入口。
  - `daily_checkin_3x` / `win_double_coins` 使用微信激励视频**服务端验证（SSV）**：展示前创建一次性 intent，调用 `setServerSideVerificationData`，奖励只在微信可信回调后入账。
- **独立 Node.js 后端（非云开发）**：
  - `server/server.js` 零第三方依赖；微信登录、HMAC 会话、服务端权威经济、关卡开局/结算凭证、无尽逐波进度、排行榜、SSV 回调、风控事件。
  - 关卡首通才发奖，重打零金币；无尽奖励只按本周新高度增量发放，不能反复刷同一成绩。
  - `/api/ad-event` 仅作为客户端广告行为埋点；真实广告收入以微信流量主后台/广告数据接口为准。

## 目录结构

```
├── audio/                  # 音效与 BGM 资源
├── js/
│   ├── config/             # 主题、24关关卡、炮塔、怪物、秘宝、皮肤、成就与环境广告配置
│   ├── core/               # 存档 DataBus、广告 AdManager、音效 AudioManager、网络 NetworkClient
│   ├── entities/           # 萝卜、炮塔、怪物、障碍物、弹道与电弧
│   ├── scenes/             # 主大厅 HomeScene、选关页 StageSelectScene、战斗场景 BattleScene
│   ├── systems/            # 离屏地图渲染 MapRenderer、粒子系统 ParticleSystem
│   ├── ui/                 # 马卡龙组件 kit.js 与纯矢量图标 icons.js
│   ├── main.js             # 游戏主循环与场景调度
│   └── render.js           # 屏幕适配与微信胶囊安全区计算
├── server/                 # 独立 Node.js 服务端
│   ├── scripts/            # 关卡配置校验、离线数据分析报告
│   └── tests/              # 服务端 node:test 自动化测试
├── tests/client/           # 客户端模块/场景 mock 测试与端到端契约测试
├── docs/team/              # 安全审查基线、接口契约、广告平台评估
├── .eslintrc.js
├── game.js                 # 微信小游戏入口
├── game.json               # 竖屏配置
└── project.config.json     # 微信开发者工具工程配置
```

## 快速启动

### 1. 小游戏客户端

使用微信开发者工具导入项目根目录即可预览调试。`develop` 环境默认使用 `http://127.0.0.1:3000` 与占位广告位（广告自动禁用）。

发布前必须修改 `js/config/ads.js`：

- `PRODUCTION_SERVER_BASE_URL`：真实 HTTPS 公网域名；不得使用 IP、localhost 或占位域名。
- `PRODUCTION_AD_UNIT_IDS.REWARDED_VIDEO` / `INTERSTITIAL`：流量主后台创建的真实 `adunit-*`。
- 在微信公众平台把 API 域名加入 `request 合法域名`。

未填写时 `trial/release` 会 fail-closed：缺少有效 API 域名则禁用联机；广告位缺失只禁用对应广告；单机始终可玩。仓库中不包含任何真实生产域名、广告位或密钥。

### 2. 联机后端

```bash
cd server
cp .env.example .env
# 编辑 .env：WX_APP_ID、WX_APP_SECRET、TOKEN_SECRET
# 并填写流量主后台的 WX_AD_SSV_TOKEN、WX_AD_SSV_ENCODING_AES_KEY
node server.js
```

默认监听 `http://127.0.0.1:3000`。生产模式（`NODE_ENV=production`）要求：

- `WX_APP_ID`、`WX_APP_SECRET`、`TOKEN_SECRET`（≥16 字符）
- `WX_AD_SSV_TOKEN`、`WX_AD_SSV_ENCODING_AES_KEY`（43 字符 Base64）
- `ALLOW_DEV_GUEST` 不得为 `true`

流量主后台「服务端奖励回调」URL 填 `https://<你的域名>/api/ad/ssv`，不能使用 IP。详见 [server/README.md](server/README.md)。

## 测试

在项目根目录执行：

```bash
npm test
```

该命令会依次执行：

1. `server` 18 项 `node:test`：SSV 签名/解密/伪造/重放与持久化回滚、签到、关卡会话、双倍广告凭证、intent 频控/取消、无尽进度、排行榜、经济、周重置、幂等墓碑、数据分析、旧缓存迁移等。
2. 24 关配置校验（`server/scripts/validate-levels.mjs`）：路径连续性、越界、传送门、障碍冲突、敌人/塔类型、空波次、可建造区等；当前输出 `levels=24 waves=130 enemySpawns=1860 obstacles=193 wifiTiles=64 portals=7 buildableCells=716`。
3. 客户端 mock/契约测试（`tests/client/`，33 项）：配置 fail-closed、打包隔离与广告合规文案、DataBus 迁移/离线钱包/待对账广告、NetworkClient 状态机/重试/202 轮询/对账、AdManager SSV 预检/关闭看门狗/配置解耦/重试/冷却/插屏 BGM、BattleScene/HomeScene 结算与插屏暂停、真实 AdManager + 真实 NetworkClient + 真实服务端的端到端流程，以及 15 秒轮询超时后的延迟到账恢复。
4. 端到端测试会临时监听 `127.0.0.1:3000`，请确保该端口空闲。

单独执行：

```bash
cd server && npm test
cd server && npm run validate:levels
npm run test:client
```

> 客户端测试是 Node mock，不替代微信开发者工具真机/真实流量主后台 SSV 联调。`npm test` 通过不等于“真机广告已到账”。

## 数据分析

```bash
cd server
node scripts/analytics-report.mjs --days 7
```

（在 cmd/bash 下也可用 `npm run analytics -- --days 7`；PowerShell 对 `--` 参数传递可能与 npm 冲突，推荐直接调 node。）

读取 `server/data.json`，输出 DAU、新用户、注册队列 D1/D7、广告行为漏斗、关卡通过率/平均时长、无尽结算等。口径与限制见 `server/scripts/analytics-report.mjs` 头部和 `docs/team/ADS-PLATFORM-REVIEW-2026-12-20.md`：

- 项目 DAU/留存是**服务端自有登录/请求数据**，不等于微信平台 DAU/留存。
- 客户端 `/api/ad-event` 是行为埋点，**不能作为广告曝光、收入或 ARPDAU 依据**。
- ARPDAU 需要从微信流量主后台/广告数据接口导入真实 `income` 后再计算；报告支持 `--revenue revenue.json`，未导入时显示 `N/A`。

## 安全边界（务必阅读）

- 关卡星级/金萝卜/全清仍由客户端上报。服务端只强制“金萝卜当且仅当 3 星”、一次性会话、最短时长、前置关卡、首通唯一奖励、金额不参与计算。要彻底防止伪造结果，需要服务端权威战斗模拟或可复现输入日志（后续工作）。
- 无尽波次进度仍由客户端逐波上报；服务端强制 `lastWave+1` 与最小间隔，能阻止“开局直接 60 波”，但不能证明客户端真的在战斗。
- 广告奖励依赖微信 SSV 回调；未在流量主后台配置 Token/AESKey/回调 URL 时，正式环境会拒绝启动或拒绝广告奖励（有意 fail-closed）。
- 离线钱包 `offlineCoins` 只在本机使用，不上传、不与服务端余额相加；联机失败结算可通过原始 requestId 待同步队列重放。离线购买/进度不保证同步到服务端。
- 微信平台「畅玩权益」/1004 兜底分享页是否触发 SSV 回调需真机验证；未验证前不要把“所有广告奖励”视为 100% 覆盖。

## 相关文档

- [服务端接入与接口安全说明](server/README.md)
- [未解决问题单独记录](docs/team/OPEN-ISSUES-2026-12-20.md)
- [广告平台评估（Banner/插屏/SSV/收入口径）](docs/team/ADS-PLATFORM-REVIEW-2026-12-20.md)
- [基线审查与优先级](docs/team/AUDIT-BASELINE-2026-12-20.md)
- [本轮接口契约](docs/team/API-CONTRACT-2026-12-20.md)
