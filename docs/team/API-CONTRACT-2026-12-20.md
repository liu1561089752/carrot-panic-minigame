# 团队接口契约（2026-12-20）

所有新接口均使用现有 `Authorization: Bearer <token>`。错误统一 `{ ok:false, code, error, retryAfterMs? }`。
`requestId` 必填于奖励/结算类接口，服务端按“端点 + requestId”幂等。

## 1. 配置

服务端新增环境变量（生产模式缺失即拒绝启动）：

- `WX_AD_SSV_TOKEN`：微信流量主后台「服务端奖励回调」配置的 Token。
- `WX_AD_SSV_ENCODING_AES_KEY`：同一处的 EncodingAESKey（43 字符）。
- 可选 `WX_LOGIN_TIMEOUT_MS`，默认 3500。

`createAppServer(options)` 新增测试可调参数：

- `adIntentTtlMs`（默认 10 分钟）
- `levelSessionTtlMs`（默认 30 分钟）
- `levelMinClearMs`（默认 10000）
- `endlessMinWaveMs`（默认 1500）
- `runTtlMs`（默认 1 小时）

## 2. 广告服务端验证（SSV）

### GET `/api/ad/ssv`

微信广告服务端回调，不要求登录，不参与全局 IP 限流。

- URL 验证：`echostr` + `signature/timestamp/nonce`（签名不含 echostr）→ 200 `{"echostr":"..."}`。
- 奖励回调：`encrypt` + `signature/timestamp/nonce`；签名为 `sha256(sort([Token,timestamp,nonce,encrypt]).join(''))`。
- 解密：`AES-256-CBC`，`AESKey = Base64Decode(EncodingAESKey + '=')`，`encrypt` base64 解码后前 16 字节 IV。
- 明文 JSON：`transaction_id / user_id / reward_item / reward_amount / custom_data`；`custom_data = adIntentId`。
- 校验广告位、一次性 intent、有效期、transaction 去重；归属以 `custom_data` 指向、服务端签发给特定用户的 intent 为准。官方未保证回调 `user_id` 与传入 `userId` 完全一致，因此不把二者不等作为硬拒绝条件（仅记录风控）。
- 同一 `transaction_id` 重放返回 `{"is_valid":true}` 以幂等确认，但绝不重复发奖；已失效/被替代/未知 intent 返回 200 `{"is_valid":false}`。
- 非法签名 403；临时内部错误 5xx（让平台重试）。失败风控事件只留内存，不触发全库同步写盘，避免未鉴权噪声造成 DoS。
- 成功后**在回调内原子发放奖励**。

### POST `/api/ad/intent`

登录后，展示激励视频之前调用。请求：
`{ placement, requestId, winToken? }`

支持的服务端奖励广告位：
- `daily_checkin_3x`
- `win_double_coins`（必须携带通关 `winToken`）

响应：`{ ok:true, intentId, placement, expiresAt, ssvRequired:true }`。
同用户同广告位限制未完成 intent 数量与每日次数；过期/被替代/跨用户不可用。

客户端展示前必须调用：

```js
ad.setServerSideVerificationData({
  userId: databus.save.openId,
  rewardItem: placement,
  rewardAmount: 1,
  customData: intentId,
})
```

### 奖励发放

- 签到：`POST /api/checkin`，body `{ withAd:false, requestId }` 或 `{ withAd:true, adIntentId, requestId }`。
  - 只用 `withAd` 不给广告奖励：400 `AD_PROOF_REQUIRED`。
  - 广告奖励在 SSV 回调中入账；接口若发现 intent 尚未回调，返回 202
    `{ ok:false, pending:true, code:'AD_VERIFICATION_PENDING', retryAfterMs:700 }`；客户端轮询。
- 双倍：`POST /api/level/double`，body `{ winToken, adIntentId, requestId }`。
  - 只有 `winToken` 不给奖励：400 `AD_PROOF_REQUIRED`。
  - 奖励同样由 SSV 回调入账；接口返回 202/最终结果，不重复加币。

## 3. 关卡结算

### POST `/api/level/start`

登录后、战斗开始前调用。请求 `{ levelId, requestId? }`。
响应 `{ ok:true, levelId, levelToken, startedAt, expiresAt }`。
校验 1..24 与前置关卡；同用户同关旧 active 会话失效。

### POST `/api/level/complete`

请求 `{ levelToken, levelId, stars, goldenCarrot, allClear, obstaclesCleared, mysteryBoxesCleared, requestId }`。
服务端：
- 校验 token 归属/关卡/一次性/未过期/最短时长；
- 忽略客户端 `rewardCoins`；
- 首通才发奖并签发 `winToken`，重打返回 `firstClear:false, rewardCoins:0, winToken:null`；
- 同 token 不同 requestId 拒绝；同 requestId 返回缓存结果。

响应 `{ ok:true, firstClear, rewardCoins, winToken, levelId, stars, goldenCarrot, allClear, user }`。

### POST `/api/level/fail`

请求 `{ levelToken, requestId }`。只用于关卡漏斗统计（不再重复发奖）；将 session 标记为 failed，同一 token 之后不能再结算胜利。幂等 requestId。

## 4. 无尽模式

### POST `/api/endless/start`

返回 `{ ok:true, runToken, startedAt, expiresAt }`。同用户新开会使旧 active run 失效。

### POST `/api/endless/progress`

请求 `{ runToken, wave, requestId? }`。`wave` 必须为 `lastWave + 1`，且距上次进度至少 `endlessMinWaveMs`。
响应 `{ ok:true, wave, nextWaveAt }`；过快返回 425 并带 `retryAfterMs`。

### POST `/api/endless/finish`

请求 `{ runToken, waves, requestId }`。服务端只认 `run.lastWave`，要求 `waves === run.lastWave`；单波上限 500，单日无尽奖励上限 2000 金币。
奖励仅按本周新高度增量计算：`min(max(0, waves - oldWeeklyBest) * 25, 当日剩余奖励上限)`，并设置周榜最佳。
重放同 runToken 拒绝；同 requestId 返回缓存或服务端保存的紧凑结果。

## 5. 客户端网络层要求

- `NetworkClient.ensureSession(databus)` 返回单例 promise；`initSession` 走它。
- `authState`: `initializing | authenticated | guest | offline | failed | retrying`。
- 登录请求超时 6000ms；业务请求超时 5000ms；`code2Session` 3500ms（服务端先于客户端失败）。
- 登录码每次重试重新 `wx.login`；带 requestId 的业务请求允许原 requestId 重试。
- 无尽开始必须 `await ensureSession`；离线/未登录返回失败原因，不允许静默空 token。
- `wx.onNetworkStatusChange` 恢复后重新 `ensureSession`。
- 所有广告奖励接口遇到 `AD_VERIFICATION_PENDING` 时轮询（约 800ms，最多 15s），只在服务端确认后展示最终到账。

## 6. 配置分环境（`js/config/ads.js`）

- 根据 `wx.getAccountInfoSync().miniProgram.envVersion` 选择 `develop/trial/release`。
- `develop` 允许 `http://127.0.0.1:3000` 与占位广告位。
- `trial/release` 必须填入真实 HTTPS 域名；未填时 `configValid=false`，**禁用登录/联机但不阻止单机、不崩溃**。广告位缺失只禁用对应广告（`adsEnabled` 仅在至少一个真实广告位时开启），不连带禁止登录。
- 不填写任何虚构生产域名/广告位/密钥。

## 7. 客户端离线金币

- 在线时服务端 `user.coins` 为权威余额。
- 离线时产生的金币进入独立的 `offlineCoins`（本地单机钱包），不自动并入服务端余额，不随 `/api/sync` 上传。
- `DataBus.applyServerProfile` 不得再次用服务端金币覆盖未结算的离线收入；离线钱包保留并单独展示/记录。
