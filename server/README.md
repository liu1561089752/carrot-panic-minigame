# 《萝卜别慌！》独立 Node.js 后端服务（非云开发）

纯原生 Node.js `http` 服务（零外部依赖），负责：
- 账号登录与会话令牌签发（`/api/login`）
- 玩家进度校验与同步（`/api/sync`、`/api/endless/start`）
- 在线热更新广告策略、周赛词缀与活动公告（`/api/config`）
- 每日签到校验（`/api/checkin`）
- 全服摸鱼排行榜（`/api/leaderboard`）
- 流量主广告转化埋点记录（`/api/ad-event`）

## 启动方式
```bash
cd server
node server.js
```
默认监听 `http://127.0.0.1:3000`。上线微信小游戏时只需在 [js/config/ads.js](../js/config/ads.js) 中把 `SERVER_BASE_URL` 改为已备案 HTTPS 域名，并在微信公众平台配置 `request 合法域名` 即可；本地未启动后端时小游戏会自动降级为单机存档 + 示例榜单。
