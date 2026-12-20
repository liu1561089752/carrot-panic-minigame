# 上线前 P0/P1 联合整改记录（2026-12-20）

分支：`fix/prelaunch-p0-p1-2026-12-20`（基线 `main@0aac6ed`，不合并 main）

## 分阶段提交

1. `4bf8007` fix(server): make SSV reward persistence durable and rollback-safe
2. `d80cfcf` fix(server): separate ad-intent rate limits from verified reward quotas
3. `ebcb620` fix(ads): persist pending SSV intents and reconcile delayed rewards
4. `7506851` fix(ads): harden ad retry, interstitial safety, compliance and packaging
5. `01bf0ad` docs: link first-round log to prelaunch remediation
6. `8c332fe` test(ads): cover SSV early-close intent cancellation

## 对应六项整改

### 1. SSV 持久化（P0）

- `flushSaveSync()` 改为：序列化 → 临时文件 → `fsync` → 原子 rename；失败上抛并清理 tmp，不再吞异常。
- `handleWxAdSsv` 发奖前快照整库；金币/intent/transaction 更新后必须先同步落盘成功才返回 `is_valid:true`；失败 `db` 回滚并返回 500 `SSV_PERSIST_FAILED`。
- 临时错误 500 让平台重试；永久无效 200 false；重复 transaction 幂等 true 不发第二次。
- 测试：注入磁盘失败 → 500/文件不变/金币未变；恢复后重试仅发一次且返回前文件已更新；重启恢复；重启后重复回调不重复发奖。

### 2. ad intent 额度（P1）

- `AD_INTENT_CREATE_RATE_LIMITS`：分钟/小时短时创建频控（含失败/取消/被替代尝试）。
- `AD_REWARD_DAILY_LIMITS` + `user.adRewardCounts`：只有 SSV 成功回调才累计每日真实领奖（签到 1、双倍 30）。
- 新增 `/api/ad/intent/cancel`，支持 load_fail/show_error/user_cancel/user_skipped/timeout/preflight_fail；已完成 409；取消幂等；跨用户拒绝；不扣每日真实额度。
- AdManager 在加载失败、展示失败、提前关闭、SSV 配置失败、关闭看门狗等路径调用 cancel 并清理 pending。
- 测试：连续创建触发频控；取消后仍可完成一次真实奖励；取消后 SSV 无效；幂等；完成后拒绝取消；取消不消耗 rewardCounts。

### 3. 延迟到账恢复（P1）

- `DataBus.pendingAdIntents` 持久化待对账 intent（含 placement/intentId/winToken/requestId/时间），旧存档迁移，最多 10 条。
- 服务端 `GET /api/ad/intent/status` 返回状态，completed 时返回当前 profile；跨用户 403。
- `NetworkClient.reconcilePendingAdIntents` 在登录/onShow/网络恢复/场景进入时对账；completed 应用 profile 并清理；取消/过期/被替代清理；瞬态保留。
- Home/Battle 对待确认奖励显示“广告奖励同步中，稍后自动到账”，按钮不可重复看广告，仅触发对账；恢复后显示到账。
- 测试：真实等待 15s 轮询超时后发送 SSV，冷启动新 DataBus 仍保留 pending，对账后 coins 320→620 且记录清除；Home/Battle 同步态禁止二次广告。

### 4. AdManager 死锁/解耦/频控（P0）

- `initWxAds` / `createInterstitialInstance` 不再因后端配置无效禁用广告实例；只要真实 adunit 与 wx API 可用即创建。
- 仅 `daily_checkin_3x` / `win_double_coins` 要求 `serverValid && onlineSession && SSV capability`。
- 新增 `kickRewardedLoad()`，在触发胜利/失败/秘宝/场景切换时重置 3 次失败后的放弃状态并重拉。
- `showRewarded` 在广告未就绪但已配置时先 `load()` 再继续展示；核心按钮（复活、双倍、秘宝全都要/换一批、空降神塔、技能救援等）在 loading/failed 时保留“加载中/点击加载广告”可点击态。
- 实际执行 `rewardedAdCooldownSec`；`canOfferRewarded()` 在每日达限时为 false，三个场景隐藏入口。
- 测试：配置无效仍初始化/展示非 SSV；SSV 配置无效或离线拒绝；3 次失败后 kick；点击 failed 入口重拉并展示；冷却；每日上限 UI。

### 5. 插屏暂停与 BGM（P0）

- `BattleScene.update()` 在 `interstitialState === 'showing'` 时暂停时间/波次。
- AdManager 插屏前暂停 BGM；`onClose`、show reject、close-guard 超时、showing 时 onError、onForeground 均恢复，`interstitialBgmPaused` 防重复。
- 插屏 close-guard 改为 show 前预置、show resolve 后重置，覆盖 show 永不 settle。
- Main onShow/音频中断恢复同时判断 `isAnyAdShowing`。
- 测试：showing 时 update 不推进；close/reject/永不 settle 时 BGM 暂停/恢复计数正确。

### 6. 打包/合规/插屏策略/文档（P0/P1）

- `project.config.json`：`uploadWithSourceMap=false`；`packOptions.ignore` 排除 `server/docs/tests/.eslintrc.js/package.json/js/package.json/README.md`。
- 所有激励按钮补齐“看视频/广告”文字，包括空降、双倍、复活、技能救援、换一批、全都要、签到、皮肤试用、选关随机秘宝；加载/重试/同步态也带广告说明。
- 插屏参数改为 `minLevel=3`、`newUserProtectHours=0`、`cooldown=90`、`dailyLimit=6`、`rewardedSuppress=90`（客户端与服务端同步）。
- 失败且未用复活广告离开（home/restart）纳入插屏计数；用过复活广告的失败/Endless 不计数。
- 文档同步：`ADS-PLATFORM-REVIEW` 1.3/2.3/4.2.1、`OPEN-ISSUES`、`ACCEPTANCE`；注明 mock 测试与真机边界。
- 测试：打包配置和广告文案静态断言；服务端 adPolicy 参数断言；失败未复活计数/复活后不计数；战斗暂停。

## 实际测试

```text
npm test
  server: 18 pass / 0 fail
  levels: 24 OK (waves=130, enemySpawns=1860, obstacles=193, wifiTiles=64, portals=7, buildableCells=716)
  client core: 9/9
  client scenes: 10/10
  client home: 9/9
  client integration: 4/4
  client delayed-recovery: 1/1 (poll timeout 15013ms)
npm run test:levels: exit 0
node --check 所有改动 JS/MJS: 通过
git diff --check: 通过
```

## 未决真机联调项

- 真实流量主权限/真实 adunit、HTTPS 域名与 SSV 回调 URL/Token/EncodingAESKey 需用户提供。
- 真机验证激励视频拉取/审核/展示、微信 SSV 真实回调与 1 秒超时重试、`user_id` 映射、关闭/失败/重放。
- 真机验证插屏关闭后 BGM 恢复与关卡不偷跑；开发者工具重新打开项目确认 `packOptions.ignore` 上传产物。
- 本轮按要求不做服务端权威战斗模拟/输入回放；关卡战果客户端自述保留为 P2，真机灰度需接受该残余风险。
