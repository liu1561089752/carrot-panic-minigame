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
- `handleWxAdSsv` 发奖前对本次可变状态做局部快照（复核补修后，见下）；金币/intent/transaction 更新后必须先同步落盘成功才返回 `is_valid:true`；失败恢复局部快照并返回 500 `SSV_PERSIST_FAILED`。
- 临时错误 500 让平台重试；永久无效 200 false；重复 transaction 幂等 true 不发第二次。
- 测试：注入磁盘失败 → 500/文件不变/金币未变；恢复后重试仅发一次且返回前文件已更新；重启恢复；重启后重复回调不重复发奖。

### 2. ad intent 额度（P1）

- `AD_INTENT_CREATE_RATE_LIMITS`：分钟/小时短时创建频控（含失败/取消/被替代尝试）。
- `AD_REWARD_DAILY_LIMITS` + `user.adRewardCounts`：只有 SSV 成功回调才累计每日真实领奖（签到 1、双倍 30）。
- 新增 `/api/ad/intent/cancel`，支持 load_fail/show_error/user_cancel/user_skipped/timeout/preflight_fail；已完成 409；取消幂等；跨用户拒绝；不扣每日真实额度。
- AdManager 在加载失败、展示失败、提前关闭、SSV 配置失败等路径调用 cancel 并清理 pending；CLOSE_TIMEOUT 复核补修后改为保留 pending、不取消，见下。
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
- AdManager 插屏前暂停 BGM；`onClose`、show reject、close-guard 超时、onForeground 均恢复，`interstitialBgmPaused` 防重复；`showing` 状态下 `onError` 复核补修后不提前恢复/退出，仅遥测并等 onClose/guard，见下。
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

## 复核补修（2026-12-20 独立复核后，工作区待审核，不 commit）

独立复核确认并完成以下补修（仅改 `server/server.js`、`server/tests/server.test.mjs`、`js/core/adManager.js`、`js/core/network.js`、`js/main.js`、`js/scenes/homeScene.js`、`js/scenes/battleScene.js`、`tests/client/core.mjs`、`tests/client/home.mjs`、`tests/client/scenes.mjs`，外加本文件）：

- **P1-1**：`pruneStaleState()` 过期 pending 改为标记 `status='expired'`、`expiredAt`，保留至 `expiresAt + 24h`，status 返回 `200 expired`；新增 user 内部 `adIntentCreateLog`（按 placement 的成功创建时间戳，1 小时窗口、每 placement 上限 200），频控不再依赖 intent 表；字段不进入 `sanitizeProfile()`。
- **P1-2（修正原描述）**：`CLOSE_TIMEOUT` 保持原 120s 常量，**不调用 `cancelAdIntent`、不删除本地 pending**；仍释放 UI/BGM 并触发 `reconcilePendingAdIntents()`。`load_fail / preflight_fail / user_skipped` 仍照常取消。Main 抽出 `handleAdReconcileResult(result)` 并注入 AdManager notifier，确保 `doubleClaimed`/`claimingCheckin` 刷新。
- **P1-3**：`flushSaveSync()` 仅在 `fs.renameSync` 成功后才清理 `saveTimer`；SSV 失败回滚后会 `scheduleSave()` 保底，避免普通请求中已排队的保存丢失。
- **P1-4**：SSV 热路径改为字段级局部回滚快照（user 8 字段含 `ledger`/`adRewardCounts` 深拷贝、intent 6 字段、`plan.wt`、metrics 三层存在性与 day 深拷贝、transaction 键存在性），并在快照前预计算 `rewardDay`；`flushSaveSync` 改为 compact JSON。**边界**：这消除了整库深拷贝和缩进开销，但仍保留整库 `JSON.stringify` + 同步 `fsync` 的 O(数据量) 成本；大 DB 仍需后续独立 SSV journal/SQLite 或异步落盘架构，不能据此宣称 1s 超时风险已完全消除。
- **P2-5**：`loadRewarded()` / `loadInterstitial()` 加可配置加载超时（默认 10000ms，测试可注入短值），超时清 promise、state 置 `failed`、调度 retry、resolve false；show 重试中的 raw load 同样有超时，避免 `intentPending`/`loading` 永久死锁。
- **P2-6（确认选②）**：插屏 `showing` 状态 `onError` 仅记录 `error_while_showing`，不恢复 BGM、不退出 showing、不清 close-guard、不重试；`show()` reject 的 catch 仍立即失败并恢复 BGM。
- **P2-7/P3**：衣橱 `isTrial` 不进入 `hitboxes.trialSkins`，`handleTap` 增加 `trialSkinId` 防御；试用按钮接入统一 helper，紧凑文案保持“广告/看视频”字样；`getPolicy()` 兜底引用 `DEFAULT_AD_POLICY.*`；修复 `main.js` 缺换行；`reconcilePendingAdIntents` 统一返回 `{ ok, recovered, terminal, remaining }`，Home/Battle 在无 recovered 且命中当前 placement 终态时提示“该广告奖励已失效，请重新尝试”。

## 实际测试

```text
npm test
  server: 21 pass / 0 fail（含 analytics；server.test.mjs 20 项）
  levels: 24 OK (waves=130, enemySpawns=1860, obstacles=193, wifiTiles=64, portals=7, buildableCells=716)
  client core: 13/13
  client scenes: 11/11
  client home: 11/11
  client integration: 4/4
  client delayed-recovery: 1/1 (poll timeout ~15000ms)
npm run test:levels: exit 0
node --check 所有改动 JS/MJS: 通过（10 个改动文件）
git diff --ignore-space-at-eol --check: 通过
```

> 说明：上表为本轮复核补修后的测试结果；此前的 18/9/10/9 是首轮记录，二者批次不同。当前 10 个代码/测试文件为待用户审核的工作区改动，未 commit、未 push。

## 未决真机联调项

- 真实流量主权限/真实 adunit、HTTPS 域名与 SSV 回调 URL/Token/EncodingAESKey 需用户提供。
- 真机验证激励视频拉取/审核/展示、微信 SSV 真实回调与 1 秒超时重试、`user_id` 映射、关闭/失败/重放。
- 真机验证插屏关闭后 BGM 恢复与关卡不偷跑；开发者工具重新打开项目确认 `packOptions.ignore` 上传产物。
- 本轮按要求不做服务端权威战斗模拟/输入回放；关卡战果客户端自述保留为 P2，真机灰度需接受该残余风险。
