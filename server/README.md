# 《萝卜别慌！》独立 Node.js 后端服务（非云开发）

纯原生 Node.js `http/https` 服务（零外部依赖），负责：

- 微信小游戏 `wx.login` → `code2Session` 真 `openid` 鉴权与 HMAC 会话令牌签发（`/api/login`）
- 玩家进度校验与同步（`/api/sync`、`/api/profile`）
- 每日签到与广告服务端验证（SSV）奖励（`/api/checkin`、`/api/ad/intent`、`/api/ad/ssv`）
- 关卡开局会话与一次性结算凭证（`/api/level/start`、`/api/level/complete`、`/api/level/fail`、`/api/level/double`）
- 无尽模式开局、逐波进度与按周新高度结算（`/api/endless/start`、`/progress`、`/finish`）
- 周赛无尽排行榜（按周自动重置，`/api/leaderboard`）
- 在线热更新配置与公告（`/api/config`）、流量主广告转化埋点（`/api/ad-event`）
- 风控风险事件记录（`riskEvents`，只记录哈希后的玩家标识和数值元数据，不保存 token）
- 自有数据分析计数（`metrics.days`，配合 `scripts/analytics-report.mjs` 生成日报；不把客户端广告埋点当收入）

## 环境变量配置（切勿提交真实 `.env` 到仓库）

复制示例配置并填入真实 `AppID` 与 `AppSecret`：

```bash
cd server
cp .env.example .env
# 编辑 .env，设置 WX_APP_ID、WX_APP_SECRET、随机 TOKEN_SECRET
# 并设置流量主后台的 WX_AD_SSV_TOKEN / WX_AD_SSV_ENCODING_AES_KEY
node server.js
```

生产模式（`NODE_ENV=production`）启动时强制校验：

- `WX_APP_ID`、`WX_APP_SECRET`、`TOKEN_SECRET`（≥16 字符）
- `WX_AD_SSV_TOKEN` 与 `WX_AD_SSV_ENCODING_AES_KEY`（43 字符 Base64）
- `ALLOW_DEV_GUEST` 不得为 `true`
- 可选 `WX_LOGIN_TIMEOUT_MS`，默认 `3500`

缺少或格式错误会直接拒绝启动（fail-closed），避免无广告凭证验证就发放奖励。默认监听 `http://127.0.0.1:3000`；上线微信小游戏时在 [js/config/ads.js](../js/config/ads.js) 配置已备案 HTTPS 域名并在微信公众平台配置 request 合法域名。

## 微信广告服务端验证（SSV）接入

1. 微信公众平台 → 流量主后台 →「服务端奖励回调」，填写公网 HTTPS 回调地址：
   `https://<你的域名>/api/ad/ssv`
2. 将同一处的 Token 与 EncodingAESKey 写入服务端环境变量。
3. 客户端在展示激励视频前调用 `POST /api/ad/intent` 获取 `intentId`，展示前调用：

```js
ad.setServerSideVerificationData({
  userId: databus.save.openId,
  rewardItem: placement,
  rewardAmount: 1,
  customData: intentId,
})
```

`GET /api/ad/ssv` 不要求登录，也不计入全局 IP 限流：

- `echostr` URL 验证：`sha256(sort([Token, timestamp, nonce]).join(''))`
- 奖励回调：`sha256(sort([Token, timestamp, nonce, encrypt]).join(''))`
- 加密：AES-256-CBC；`AESKey = Base64Decode(EncodingAESKey + '=')`；`encrypt` Base64 解码后前 16 字节为 IV
- 明文 JSON：`transaction_id / user_id / reward_item / reward_amount / custom_data`
- `custom_data` 是服务端签发的 `intentId`，归属和一次性由服务端 intent 决定（不假设回调 `user_id` 与 `openid` 完全同形）
- 合法且未处理的回调在回调内同步原子发奖并返回 `{"is_valid":true}`；同一 `transaction_id` 重试返回 `{"is_valid":true}` 但不重复发奖；已失效/被替代/未知 intent、广告位不匹配或 transaction 绑定到别的 intent 返回 200 `{"is_valid":false}`
- 非法签名返回 403；处理过程保持同步，避免超过微信约 1 秒回调超时；意外内部错误返回 5xx 让平台重试

支持的奖励广告位：`daily_checkin_3x`、`win_double_coins`（后者必须在 `/api/ad/intent` 中携带有效通关 `winToken`）。同用户同广告位新 intent 会替代尚未完成的旧 intent；每个广告位有每日创建次数上限。

## 接口安全约定

- 所有业务接口仍使用 `Authorization: Bearer <token>`。
- 奖励/结算接口必须提供 `requestId`，服务端按“端点 + requestId”幂等；重复提交同一请求返回缓存结果。
- `/api/checkin`：
  - 普通签到 100 金币；只传 `withAd:true` 而没有已验证广告凭证返回 400 `AD_PROOF_REQUIRED`。
  - 广告签到总奖励 300 金币，由合法 SSV 回调入账（若当天普通签到已领 100，则回调只补 200），同一天只发一次。
  - 广告回调尚未到达时返回 202 `AD_VERIFICATION_PENDING` 与 `retryAfterMs:700`，客户端应轮询。
- `/api/level/start` 签发绑定用户/关卡/时限的一次性 `levelToken`；同用户同关新开局会使旧会话失效。
- `/api/level/complete` 校验 token 归属、关卡、一次性、有效期、最短通关时间与前置关卡；首通才发奖并签发 `winToken`，重打奖励为 0 且无 `winToken`。客户端 `rewardCoins` 永远不参与计算。
- `/api/level/fail` 仅用于结算漏斗统计（一次性 session、幂等 requestId），不发放/不扣除任何奖励；已标记失败的 session 不能再用同一 token 结算胜利。
- 星级/金萝卜/全清仍由客户端上报：服务端只强制约束“金萝卜当且仅当 3 星”，无法真正验证玩法过程，并会写入 `riskEvents` 供后续审计。真正消除伪造需要服务端权威战斗模拟或可复现输入日志。
- `/api/level/double` 同时要求有效 `winToken` 与已验证、广告位为 `win_double_coins` 且绑定同一 `winToken` 的 SSV intent；仅 `winToken` 返回 400 `AD_PROOF_REQUIRED`；奖励只由 SSV 回调发放一次。
- `/api/endless/start` 每次新开局使旧 active run 失效；run 默认 1 小时过期。
- `/api/endless/progress` 强制 `wave === lastWave + 1` 且距上次进度至少 `endlessMinWaveMs`（默认 1500ms）；过快返回 425 与 `retryAfterMs`。
- `/api/endless/finish` 只接受服务端 `lastWave`，要求请求 `waves` 与之相等；奖励仅为 `max(0, waves - 本周旧最佳) * 25`，重放拒绝。

`createAppServer(options)` 测试/部署可调参数：`adIntentTtlMs`（默认 10 分钟）、`levelSessionTtlMs`（默认 30 分钟）、`levelMinClearMs`（默认 10000）、`endlessMinWaveMs`（默认 1500）、`runTtlMs`（默认 1 小时）。测试中合法流程可传 `0` 时长门槛。

## 数据分析

```bash
cd server
node scripts/analytics-report.mjs --days 7
# 导入真实广告收入（必须是微信流量主后台/广告数据接口口径）：
node scripts/analytics-report.mjs --days 7 --revenue revenue.json
```

（`npm run analytics` 在 cmd/bash 下也支持追加参数；PowerShell 参数转发不稳定时请直接调 node。）

`revenue.json` 示例：`{"rows":[{"date":"2026-12-20","incomeYuan":12.34}]}`。
报告中的 DAU/D1/D7 来自服务端自有登录/请求活跃记录（不等于微信平台口径）；广告行为来自客户端埋点；SSV 奖励来自可信回调；收入未导入时为 `N/A`。

## 测试

```bash
cd server
npm test
npm run validate:levels
node --check server.js
```

测试使用临时数据文件，不会读写 `server/data.json`，也不会启动长期服务。覆盖 SSV 签名/解密/重放、广告授权过期与跨用户、关卡会话与奖励篡改、双倍广告凭证、无尽波次/重放/奖励增量、风控记录持久化，以及签到、塔升级、皮肤、成就、同步、排行榜、广告埋点、种子用户和周重置等既有功能。
