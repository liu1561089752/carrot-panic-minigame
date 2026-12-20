# 验收清单与结果（2026-12-20 上线前 P0/P1 联合整改）

- 基线：`main@0aac6ed`（及当时 `origin/main`）
- 开发分支：`fix/prelaunch-p0-p1-2026-12-20`（不合并 main）
- 范围：仅处理任务书的 6 项上线前 P0/P1；**不实现**服务端权威战斗模拟/输入回放（任务书明确降级 P2）。

## 门禁结果（最终提交前实际执行）

- [x] `npm test` 全绿
  - 服务端：18/18
  - 关卡校验：24 关通过（waves=130 / enemySpawns=1860 / obstacles=193 / wifiTiles=64 / portals=7 / buildableCells=716）
  - 客户端：core 9/9、scenes 10/10、home 9/9、integration 4/4、delayed-recovery 1/1（共 33 项）
- [x] `npm run test:levels`（等同 `server` 的 `validate:levels`）
- [x] 所有改动 JS/MJS 通过 `node --check`
- [x] `git diff --check` 通过
- [x] 未写入真实广告位 ID、生产域名或密钥；`trial/release` 仍由用户填值
- [x] 现有 24 关、塔、遗物、皮肤、成就与核心玩法保留，未推倒重写

## 一、SSV 回调奖励持久化（P0）

- [x] SSV 奖励在返回 `200 {is_valid:true}` 前同步落盘：`JSON.stringify` → 写临时文件 → `fsync` → 原子 rename
- [x] 发奖前对整库做内存快照；落盘/rename 失败恢复 `db`，金币、intent 状态、transaction 去重一起回滚
- [x] 落盘失败 `flushSaveSync` 上抛，handler 返回 `500 {code:'SSV_PERSIST_FAILED'}`（临时错误），不返回 `is_valid:true`
- [x] 永久无效回调仍返回 `200 {is_valid:false}`；合法回调重复 transaction 幂等返回 true 且不重复发奖
- [x] 测试覆盖：注入磁盘失败返回 500 + 文件未变 + 内存回滚；恢复后重试仅发一次；落盘后重启恢复；重启后重复回调不重复发奖

## 二、广告 intent 额度与取消（P1）

- [x] 短时创建频控：`AD_INTENT_CREATE_RATE_LIMITS`（分钟/小时窗口，含失败/取消/被替代尝试）；超限返回 `AD_INTENT_RATE_LIMIT`
- [x] 每日真实领奖上限：只统计 SSV 确认成功后写入的 `adRewardCounts`（签到 1、双倍 30）；超限返回 `AD_REWARD_DAILY_LIMIT`
- [x] 新增 `POST /api/ad/intent/cancel`：支持 `load_fail/show_error/user_cancel/user_skipped/timeout/preflight_fail`；已完成 intent 409；pending 取消幂等；跨用户拒绝；不消耗每日真实领奖额度
- [x] 客户端 AdManager 在加载失败、展示失败、提前关闭、SSV 配置失败/关闭看门狗时调用取消并移除 pending
- [x] 测试覆盖：创建频控 429；取消后不占每日额度；取消幂等；取消后 SSV 回调 `is_valid:false`；已完成不可取消；成功 SSV 才写入每日计数

## 三、15 秒轮询超时后的延迟到账恢复（P1）

- [x] `DataBus.pendingAdIntents` 持久化 `type/placement/intentId/winToken/requestId/createdAt/expiresAt`（最多 10 条，旧存档迁移）
- [x] 服务端新增 `GET /api/ad/intent/status`：返回 pending/completed/cancelled/expired/superseded；completed 时附带当前 profile；跨用户 403
- [x] `NetworkClient.reconcilePendingAdIntents`：查询状态、completed 时应用 profile 并移除、终态清理、瞬态保留；`cancelAdIntent` 失效未完成 intent
- [x] 启动登录完成、`wx.onShow` 在线、网络恢复、进入高转化场景均触发对账
- [x] 前端：Home 签到、Battle 双倍存在待确认 intent 时显示「广告奖励同步中，稍后自动到账」，按钮禁用/仅触发对账，禁止重复看广告；恢复后显示到账状态
- [x] 测试覆盖：真实等待 15,000ms 轮询超时（`claimCheckin` 返回 pending timeout），之后再发送合法 SSV；冷启动新 DataBus 实例保留 pending；对账后 coins 320→620 且记录清除；Home/Battle 同步态禁止重复广告

## 四、AdManager 曝光死锁、配置解耦与频控（P0）

- [x] `initWxAds()` / `createInterstitialInstance()` 不再因 `!cfg.configValid` 一刀切禁用；只要 `adUnitId` 真实即创建实例（后端配置无效时非 SSV 广告仍可用）
- [x] 仅 `daily_checkin_3x` / `win_double_coins` 在展示前强校验 `serverValid && onlineSession && SSV 能力`
- [x] `kickRewardedLoad()`：进入 `triggerWin`、`triggerLose`、`openRelicChoice` 与场景切换（Main 三个 show/start 路径）时，若广告失败状态则重置重试计数并重拉
- [x] 已配置但 loading/failed 时，复活、双倍、秘宝全都要/换一批、空降神塔、技能救援、签到、皮肤试用等入口保留可点击的“加载中/重试”降级态；点击 `showRewarded` 先 `load()` 成功后自动继续展示
- [x] 实际执行 `rewardedAdCooldownSec` 冷却；每日激励上限达到后 `canOfferRewarded()` 为 false，三个场景隐藏对应入口
- [x] 测试覆盖：配置无效时真实 adUnit 仍创建且非 SSV 可展示、SSV 位在无效配置/离线时拒绝；3 次失败后 kick 重置并重拉；点击失败态广告触发加载后展示；冷却拒绝；每日上限 UI false

## 五、插屏期间战斗暂停与 BGM（P0）

- [x] `BattleScene.update()` 在 `adManager.isShowingAd`、`isAnyAdShowing()` 或 `interstitialState==='showing'` 时暂停波次/时间推进
- [x] 插屏展示前 `pauseBgmForInterstitial()`；在 `onClose`、`show()` reject、插屏关闭看门狗、`onError`（showing 时）、`onForeground` 时恢复 BGM；用 `interstitialBgmPaused` 防重复恢复
- [x] 插屏关闭看门狗改为 `show()` 调用前预置，并在 show resolve 后重置，覆盖 show 永不 settle 与 resolve 后无 onClose 两种卡死
- [x] Main 的 `onShow` / 音频中断恢复判断同时避开插屏与激励视频展示
- [x] 测试覆盖：`interstitialState='showing'` 时 update 不推进 time/waveCooldown；关闭、show 失败、永不 settle 时 BGM 暂停/恢复计数正确且状态退出 showing

## 六、打包隔离、广告合规与插屏策略（P0/P1）

- [x] `project.config.json`：`uploadWithSourceMap=false`；`packOptions.ignore` 排除 `server`、`docs`、`tests`、`.eslintrc.js`、`package.json`、`js/package.json`、`README.md`（格式按官方 `{type,value}`，需开发者工具重新打开项目确认上传产物）
- [x] 激励视频按钮文案补齐“看视频/广告”标识：空降3级塔、双倍领币、满血复活、免费释放、换一批、全都要、随机秘宝、3倍签到、皮肤试用；加载/重试/同步态文案也带“广告”或奖励说明
- [x] 插屏默认值：`interstitialCooldownSec=90`、`minLevelForInterstitial=3`、`dailyInterstitialLimit=6`、`newUserProtectHours=0`、`interstitialRewardedSuppressSec=90`（`js/config/ads.js` 与 `/api/config` 同步）
- [x] 关卡失败且未使用复活广告离开（回大厅/重开）也调用 `maybeShowInterstitial` 计数；使用过复活广告的失败不计数；Endless 不参与普通关卡插屏
- [x] 文档同步：`ADS-PLATFORM-REVIEW` 第 1.3/4.2.1/2.3 节、`OPEN-ISSUES`、本验收文件、`FIX-LOG`

## 测试边界：mock/Node 与真机

- 自动化测试为 **Node + mock wx.ad / wx.request + 本地真实 HTTP 服务端 + 本地合法 SSV 签名/AES 密文**；覆盖状态机、内存落盘回滚、接口契约与端到端数据流。
- **未覆盖**：真实流量主广告拉取/展示/审核，微信客户端 `setServerSideVerificationData` 真实回调，微信平台 1 秒回调超时/重试，真机插屏/BGM 表现，开发者工具实际上传包体，iOS/Android 兼容。
- 测试通过不等于可以直接正式上线；真机闭环与真实流量主配置仍为上线前必做项。

## 仍未关闭（详见 OPEN-ISSUES）

- P1：无尽波次仍由客户端逐波上报（脚本刷榜只能缓解，不能证明真实战斗）。
- P1：真实微信 SSV / 广告位 / 流量主权限 / HTTPS 域名 / 真机联调未完成。
- P1：真实广告收入数据尚未从微信后台/广告数据接口导入。
- P2（按本轮范围）：关卡战果仍为客户端自述；AnalyticsManager、SQLite、BattleScene 拆分、新手/留存/难度数据化、原生模板广告与真机 UI 走查。
