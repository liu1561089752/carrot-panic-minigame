# 验收清单与结果（2026-12-20 批次）

基线：`main@22a1aaa`。所有判据由 Lead 亲跑/亲读，不把施工者报告当结论。

## 门禁结果

- [x] `npm test`（根目录）全绿：服务端 17 项 + 关卡校验 + 客户端 mock/e2e
- [x] `cd server && npm test` 全绿（17 项）
- [x] `cd server && npm run validate:levels` 通过：24 关；waves=130 / enemySpawns=1860 / obstacles=193 / wifiTiles=64 / portals=7 / buildableCells=716
- [x] 所有改动 JS 通过 `node --check`
- [x] `git diff --check` 通过
- [x] 无真实广告位/生产域名/密钥写入仓库
- [x] 保留现有 24 关、塔、遗物、成就、皮肤、玩法逻辑（未大规模重写）

## 服务端安全判据（均已有测试）

1. [x] `POST /api/checkin {withAd:true}` 无凭证：400 `AD_PROOF_REQUIRED`，金币不增加
2. [x] 普通签到：100；同日重复在线签到不重复发
3. [x] 广告签到：无 SSV 回调 202 pending；可信回调后 300 仅一次
4. [x] SSV 伪造签名 403；错误 Token/密钥/密文失败；合法回调成功
5. [x] SSV URL echostr 验证通过
6. [x] 同一 `transaction_id` 重放：幂等返回 `is_valid:true`，不重复发奖
7. [x] `POST /api/level/complete` 无 levelToken 拒绝
8. [x] 过快完成 425，奖励不增加（session 保留供合法等待后提交）
9. [x] 首通发奖并签发 winToken；重打 0 金币且无 winToken
10. [x] 同一 levelToken 不同 requestId 400；同 requestId 返回缓存/墓碑
11. [x] 客户端 `rewardCoins` 篡改被忽略
12. [x] 跨用户 levelToken 拒绝
13. [x] `/api/level/double` 仅 winToken：400 `AD_PROOF_REQUIRED`
14. [x] 双倍需 SSV 验证 intent + 同 winToken；pending 202；成功后仅一次
15. [x] 同一广告 intent 重复使用不加币
16. [x] 过期/被替代/跨用户/广告位不匹配 intent 拒绝
17. [x] 无尽 start：旧 active run 失效；runToken 单次、TTL 1 小时
18. [x] 无尽 finish 直接 60 波拒绝（未逐波 progress）
19. [x] 无尽 progress 跳波/过快（425）拒绝
20. [x] 无尽 finish 重放拒绝；同 requestId 返回结果/墓碑
21. [x] 无尽奖励按本周新高度增量；单波上限 500；每日奖励上限 2000 金币
22. [x] 排行榜不泄露 openId
23. [x] 非法 SSV 噪声不会触发全库写盘、不写风控环、独立宽松 IP 限速（回归测试覆盖写盘）
24. [x] 幂等缓存不持久化完整 profile；完成 session/run 的结果墓碑在 50 条 LRU 淘汰后仍可重放；旧格式缓存启动迁移压缩
25. [x] 关卡失败统计 `/api/level/fail` 幂等且不能再用同一 token 结算胜利
26. [x] 无尽进度响应丢失后按 `serverWave` 对齐并重试 finish，不因 lastWave 领先吞掉整局奖励
27. [x] 无尽每日奖励上限溢出部分记 debt，后续登录/profile 按日补发，不永久吞掉合法高玩奖励
28. [x] 401 后待结算队列保留；重试/刷新会先重新登录再重放
29. [x] 激励视频关闭看门狗覆盖 show resolve 后无 onClose 与 show 永不 settle 两种卡死

## 客户端判据

- [x] 登录状态机区分 initializing/authenticated/guest/offline/failed/retrying
- [x] 启动不等待登录；单机可玩；登录失败不阻塞
- [x] 无尽开始前等待会话；离线/失败明确提示不能上榜
- [x] 客户端登录超时 6000ms > 服务端 code2Session 3500ms；业务请求 5000ms
- [x] 幂等 POST 使用 requestId；超时/5xx 重试复用同一 id
- [x] 广告展示前创建 intent 并调用 setServerSideVerificationData
- [x] AdManager 防重入、SSV 能力检测、每日上限、新用户保护、关闭看门狗、监听清理
- [x] 奖励只在服务端确认后计入/展示；202 轮询最长 15 秒
- [x] 网络恢复自动重新初始化；onShow 恢复会话
- [x] 离线钱包独立保留，不上传、不合并；待结算队列原始 requestId 重放
- [x] 401/AUTH_EXPIRED 归类为可重试，不丢弃待结算
- [x] trial/release 未配置真实域名/广告位时 fail-closed 且不崩溃
- [x] 登录初始化期间点击签到不提前写离线签到日期
- [x] 战斗核心流程不因无网络/无广告崩溃

## 客户端自动化覆盖

- `tests/client/core.mjs`：5 项（配置、DataBus、NetworkClient、待结算队列、AdManager）
- `tests/client/scenes.mjs`：7 项（BattleScene 联网/离线/重打/双倍/无尽/进度丢包对齐）
- `tests/client/home.mjs`：8 项（HomeScene 状态/签到/钱包/渲染）
- `tests/client/integration.mjs`：4 项（真实 AdManager + NetworkClient + 测试服务端 + 真 SSV 加密回调）
- 合计 24 项，全绿。测试端口需 `127.0.0.1:3000` 空闲。

## 仍未解决 / 明确风险

1. **P0（架构性）**：关卡星级/金萝卜/全清及 `obstaclesCleared/mysteryBoxesCleared` 仍由客户端自述。服务端已把奖励限制为首通一次、按金额公式计算、要求会话/最短时长/顺序，但攻击者仍可在等待最短时间后伪造最优结果。彻底修复需要服务端权威战斗模拟或可复现输入日志，属于下一阶段大工程。
2. **P1（缓解未根治）**：无尽波次进度仍由客户端逐波上报；服务端强制顺序、1.5s 间隔、500 波上限、每日 2000 金币奖励上限，但脚本仍可按间隔刷榜。未验证真实战斗。
3. **广告收入/平台口径**：真实收入只能从微信流量主后台/广告数据接口导入；客户端 `/api/ad-event` 不是收入。ARPDAU 未导入收入时显示 N/A。
4. **真机 SSV**：尚未在微信流量主后台用真实 Token/AESKey/回调 URL 联调；`user_id` 与 `userId` 的映射按官方未保证处理，只做风控提示。
5. **畅玩权益/1004 兜底分享页**：是否触发 SSV 回调需真机确认；当前 SSV-only 发奖策略对这类路径可能不友好。
6. **客户端 AnalyticsManager**：未新增独立类；以服务端 `metrics.days` + 客户端 `/api/ad-event` + `server/scripts/analytics-report.mjs` 实现可落地分析。分类报表未覆盖“不同炮塔组合通关率”等需要额外事件的设计。
7. **JSON 存储**：已做原子写/损坏隔离/状态清理，仍不适合多进程高并发；SQLite/PostgreSQL 迁移未做。
8. **BattleScene 结构**：未做大规模拆分（按任务书“不要为拆而拆”）；仍约 2500 行。
9. **Banner**：未接入；研究报告建议首发不接传统 Banner/已停维的 `wx.createBannerAd`，二期再评估原生模板。
10. **体验/留存工作**：新手引导、关卡难度数据化、七日签到、长期目标等本轮未系统实施。

## 发布判断

- **测试版（体验版/灰度）**：在明确接受上述关卡自述/无尽脚本残余风险，并完成真实 SSV 后台配置与真机联调后，可进入小范围测试。
- **正式上线**：当前**不建议**直接全量上线；至少需要拍板并处理 P0 关卡权威校验（或明确停用/降级不可验证的竞技/奖励），并完成真实 SSV 闭环与真机验收。
