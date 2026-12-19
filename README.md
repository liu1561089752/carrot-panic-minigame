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
  - 6 种特色炮塔（泡泡加特林、太阳花大喇叭、冰镇柠檬塔、广场舞大风车、噼里啪啦电柱、追命窜天猴），支持图鉴 Lv.1~8 永久科研与 Lv.5 觉醒 + Lv.6~8 大师精研加成。
  - 盲盒开塔/暴富/冻屏、煤气罐连锁爆破、冰冻罐群体暴雪、WiFi 攻速超频格与虫洞折跃。
  - 12 种波间三选一脑洞秘宝与 7 项成长成就。
- **流量主无感化变现接入**：
  - `AdManager` 严格校验微信 `adUnitId` 与加载就绪状态；**未接入或加载未就绪时自动无感隐藏全部广告按钮与引导提示，且绝不模拟发奖**；正式接入并加载成功后自动显现激励与温和插屏变现位。
- **独立 Node.js 后端（非云开发）**：
  - `server/server.js` 零第三方依赖，提供鉴权与权威结算接口（`/api/config`、`/api/login`、`/api/auth/refresh`、`/api/profile`、`/api/level/complete`、`/api/level/double`、`/api/tower/upgrade`、`/api/skin/unlock`、`/api/achievement/claim`、`/api/checkin`、`/api/endless/start`、`/api/endless/finish`、`/api/leaderboard`、`/api/ad-event`），支持断网自动无缝降级单机运行。

## 目录结构

```
├── audio/                  # 音效与 BGM 资源
├── js/
│   ├── config/             # 主题、24关关卡、炮塔、怪物、秘宝、皮肤、成就与广告配置
│   ├── core/               # 存档 DataBus、广告 AdManager、音效 AudioManager、网络 NetworkClient
│   ├── entities/           # 萝卜、炮塔、怪物、障碍物、弹道与电弧
│   ├── scenes/             # 主大厅 HomeScene、选关页 StageSelectScene、战斗场景 BattleScene
│   ├── systems/            # 离屏地图渲染 MapRenderer、粒子系统 ParticleSystem
│   ├── ui/                 # 马卡龙组件 kit.js 与纯矢量图标 icons.js
│   ├── main.js             # 游戏主循环与场景调度
│   └── render.js           # 屏幕适配与微信胶囊安全区计算
├── server/                 # 独立 Node.js 联机服务端（零外部依赖）
├── .eslintrc.js
├── game.js                 # 微信小游戏入口
├── game.json               # 竖屏配置
└── project.config.json     # 微信开发者工具工程配置
```

## 快速启动

### 1. 小游戏客户端
使用**微信开发者工具**导入项目根目录即可预览调试。上线前请在 `js/config/ads.js` 中替换真实流量主 `adUnitId` 与正式 HTTPS 后端域名。

### 2. 联机后端与测试（可选）
```bash
cd server
npm start      # 默认监听 127.0.0.1:3000
npm test       # 运行服务端自动化单测与接口集成测试 (node:test)
npm run check  # 服务端测试 + 24关配置校验
```
默认监听 `http://127.0.0.1:3000`（生产环境 `NODE_ENV=production` 需配置 `WX_APP_ID`、`WX_APP_SECRET` 与 >= 16 位 `TOKEN_SECRET`）。
