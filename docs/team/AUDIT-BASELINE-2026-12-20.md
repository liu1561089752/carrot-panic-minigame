# Carrot Panic 安全与稳定性基线审查（2026-12-20）

基线：`F:\game_develop`，分支 `main`，HEAD `22a1aaa`。
工作区已有用户改动：两份 `docs/` 旧审查文档被删除，本次不恢复、不覆盖。
所有结论以当前源码为准，不以历史提交说明为准。

## P0（上线前必须修复）

| 编号 | 问题 | 证据 | 影响 |
| --- | --- | --- | --- |
| P0-1 | 每日广告签到信任客户端 `withAd` | `server/server.js:953-968`：`mult = body.withAd ? 3 : 1` | 任意已登录用户直接 POST `{"withAd":true}` 可领 300 金币，无需看广告 |
| P0-2 | 关卡结算完全信任客户端结果、无通关凭证 | `server/server.js:779-835`：`stars/goldenCarrot/allClear` 均取自 body；`winToken` 只证明接口被调用 | 可伪造三星/金萝卜/全清；无过程校验 |
| P0-3 | 关卡奖励可无限重复领取 | `server/server.js:803-817`：已通关仍发 `baseCoins * 0.5`，换 `requestId` 即可再领 | 每次重打同一关都能拿金币，可脚本刷币 |
| P0-4 | 关卡双倍奖励只看 `winToken`，没有独立广告凭证 | `server/server.js:837-856`；测试 `server/tests/server.test.mjs:218-230` 也直接不带广告领取 | 拿到 `winToken` 即可直接双倍，未看广告也发奖 |
| P0-5 | 无尽模式成绩可立即提交且奖励可重复刷 | `server/server.js:987-1021`：首次允许 `maxJump=60`，无时长/波次过程校验；每局都发 `waves*25` | 开局即提交 60 波；反复开局刷金币与榜单 |
| P0-6 | 广告回调被当作可信凭证 | 当前代码无任何微信广告服务端验证；`AdManager` 只监听客户端 `onClose` | 客户端伪造完播可套取所有广告奖励 |

> 微信平台确实提供服务端验证：流量主后台可配置回调 URL/Token/EncodingAESKey，客户端需调用
> `RewardedVideoAd.setServerSideVerificationData`（基础库 3.10.3+）。项目 `libVersion=3.18.2` 满足要求。
> 因此 P0-6 应通过微信服务端回调解决，不应以“平台不支持”为由保留客户端回调信任。
> 官方文档：
> - https://developers.weixin.qq.com/minigame/dev/guide/security/antiadcheat.html
> - https://developers.weixin.qq.com/minigame/dev/api/ad/RewardedVideoAd.setServerSideVerificationData.html

## P1（严重稳定性/收益问题）

| 编号 | 问题 | 证据 | 影响 |
| --- | --- | --- | --- |
| P1-1 | 登录初始化竞态 | `js/main.js:26-30` 调用 `network.initSession()` 不等待即进入大厅/启动循环 | 登录未完成时进入无尽或调用需要 token 的接口 |
| P1-2 | 无尽 token 缺失时静默进入 | `js/core/network.js:123-128` 无 token 返回空串；`battleScene.js:191-195` 直接开始 | 玩家进入无尽但结算无法入榜，无提示 |
| P1-3 | 客户端/服务端超时不一致 | 客户端 `wx.request timeout=2400`；服务端 `code2Session timeout=3500` | 客户端先失败但服务端可能继续处理，重试造成重复请求 |
| P1-4 | 服务端资料覆盖本地金币 | `js/core/databus.js:177-186` 直接 `save.coins = user.coins` | 离线收益丢失，且没有待同步队列/冲突规则 |
| P1-5 | 正式配置仍是本地地址/占位广告位 | `js/config/ads.js:2-7`：`http://127.0.0.1:3000` 与 `adunit-placeholder-*` | 正式包无法登录、无法展示真实广告 |
| P1-6 | 客户端先本地发奖、再异步请求服务端 | `battleScene.js:835-868`、`1824-1833` | 服务端拒绝时本地已加币，结算展示与权威余额不一致 |

## P2（体验/维护）

- `battleScene.js` 约 2000 行，职责集中；本批不为拆分而拆分。
- 广告缺少每日次数、新用户保护、完整失败状态和 UI 提示。
- 缺少统一 AnalyticsManager；`/api/ad-event` 仅日志，不代表微信广告收入。
- `validate-levels.mjs` 仅做少量断言（ID、尺寸、波次存在），缺少路径连续性、越界、类型、障碍冲突、可建造区、传送门等检查。
- 无客户端自动化测试；服务端测试未覆盖广告凭证、重放、跨用户、过期、并由测试固化了旧漏洞路径。
- JSON 文件存储并发/备份/日志/限流仍有提升空间；已有原子写与损坏隔离。

## 本批目标

1. 用微信服务端验证（SSV）替换客户端完播声明；广告奖励在服务端回调后原子发放。
2. 关卡增加服务端开局会话/一次性结算凭证；首通才发奖，重打零奖励；客户端金额不参与计算。
3. 无尽改成开局 + 逐波进度 + 结算；服务端校验波次顺序与最小间隔；奖励只按“本周新高度”增量发放。
4. 登录状态机、请求超时/重试、无尽 token 前置条件、离线金币冲突策略。
5. 配置分环境并 fail-closed。
6. 为以上全部行为补服务端测试并实际运行；客户端可测试模块补 Node 测试。

## 已知无法由本批代码彻底解决的安全边界

- 关卡星级/金萝卜/全清仍依赖客户端上报结果；服务端只能限制“无会话/过快/重复/金额篡改”。
  真正消除伪造需要服务端权威战斗模拟或可复现输入日志（成本高，后续评估）。
- 无尽波次进度仍由客户端上报；服务端强制执行顺序与最小时间间隔，但无法证明客户端真的在战斗。
- 若微信广告服务端回调未在流量主后台启用/配置，正式环境将拒绝广告货币奖励（这是有意 fail-closed）。
