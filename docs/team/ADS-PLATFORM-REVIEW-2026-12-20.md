# Carrot Panic 微信小游戏广告平台评估（2026-12-20）

> **后续更新说明**：本报告采集的是本轮修复开始时的代码快照；其中“当前代码未实现 SSV/intent/服务端验证”等描述仅代表采集时状态。本轮随后已在 `js/core/adManager.js`、`js/core/network.js`、`server/server.js` 实现 SSV + intent + 202 轮询 + 每日上限/新用户保护，并有 `tests/client/integration.mjs` 端到端测试。真实生产 Token/AESKey/广告位/HTTPS 域名仍需用户配置，平台能力与数据口径结论不变。最新实现见根目录 README、`server/README.md` 与 `docs/team/FIX-LOG-2026-12-20.md`。

- 评估范围：微信小游戏官方广告组件、流量主门槛、激励视频服务端验证（SSV）、Banner/原生模板与插屏策略、广告数据与收入口径。
- 官方依据：`developers.weixin.qq.com` 小游戏文档，核对日期 2026-12-20；官方页面元数据多显示最后修改 2026-12-18，部分指南（如插屏广告）标注最后编辑 2026-04-09。平台规则会更新，上线前需在流量主后台复核。
- 代码基线：当前工作区 `F:\game_develop`（未提交状态），`project.config.json` 中 `libVersion=3.18.2`、`appid=wx5faf2196aad59495`；广告实现见 `js/config/ads.js`、`js/core/adManager.js`、`js/core/network.js`、`server/server.js`。**“代码现状”均为 2026-12-20 本次核对时的快照；团队并行修复合入后，请以合入后的代码复核第 1.3、2.3 节。**
- 标记约定：**【官方】**= 官方文档/API 明确写明；**【建议】**= 经验判断或待验证项，不代表平台承诺。本报告不提供未经证实的 eCPM、ARPU、收入分成或留存数字。

## 0. 给 Lead 的结论摘要

| 议题 | 结论 | 性质 |
| --- | --- | --- |
| 当前可用广告类型 | 激励视频、插屏、Banner（已停止维护）、原生模板；格子广告也已停止维护。项目基础库 3.18.2 满足全部最低版本要求。 | 【官方】 |
| 激励视频 SSV | 项目 `libVersion=3.18.2 ≥ 3.10.3`；已实现 `/api/ad/ssv`、`/api/ad/intent`、`/api/ad/intent/status` 与 `setServerSideVerificationData`，奖励由可信回调入账，客户端完播后轮询/对账。仍缺真实流量主后台配置与真机联调。 | 【官方】+已实现 |
| 传统 Banner | 不建议新接入：官方文档写明从基础库 3.5.5 起 `wx.createBannerAd` 停止维护，建议改用原生模板 `wx.createCustomAd`。 | 【官方】 |
| 原生模板（“Banner 类”替代） | 可作为二期实验，但只建议在大厅等非战斗、非核心流程界面预留布局后展示；选关页、战斗界面、任何核心按钮附近均不建议。 | 【建议】 |
| 插屏 | 当前策略已按上线前评审调整为：`minLevelForInterstitial=3`、`interstitialCooldownSec=90`、`dailyInterstitialLimit=6`、`newUserProtectHours=0`（前 2 关由关卡门槛保护）；胜利 next/home 与“失败且未用复活广告离开”均纳入触发，激励后抑制 90s。平台仍存在未公开阈值的频率限制。 | 【官方】+已实现+【建议】 |
| 数据与收入 | 官方有“广告数据接口”和“小游戏数据分析/商业化工具箱”；客户端 `/api/ad-event` 只是行为埋点，不能作为收入或 ARPDAU 依据。 | 【官方】 |
| 最大上线阻塞 | 流量主开通、真实广告位 ID、生产 HTTPS 域名、SSV 回调配置（URL/Token/EncodingAESKey）和服务器环境变量。 | 【官方】+【建议】 |

---

## 1. 微信小游戏当前（2026-12）广告能力与门槛

### 1.1 官方广告类型与最低基础库

| 广告类型 | 官方组件/API | 最低基础库 | 当前状态与关键限制 | 官方链接 |
| --- | --- | --- | --- | --- |
| 激励视频 | `wx.createRewardedVideoAd` | 2.0.4 | 小游戏端全局单例；默认隐藏，需 `show()`；用户点“关闭广告”才关闭；`onClose` 的 `res.isEnded` 自 2.1.0 起可用于判断是否看完；每个用户每天可观看次数有限（官方未给具体数字） | [激励视频广告](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/ad/rewarded-video-ad.html)、[wx.createRewardedVideoAd](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createRewardedVideoAd.html) |
| 激励视频 SSV | `RewardedVideoAd.setServerSideVerificationData` | 3.10.3 | 需在 `show()` 前调用；未开启后台 SSV 配置则不会收到服务端回调 | [setServerSideVerificationData](https://developers.weixin.qq.com/minigame/dev/api/ad/RewardedVideoAd.setServerSideVerificationData.html)、[SSV 接入指引](https://developers.weixin.qq.com/minigame/dev/guide/security/antiadcheat.html) |
| 插屏 | `wx.createInterstitialAd` | 2.6.0 | 每次创建返回全新实例；默认隐藏，需 `show()`；每天次数有限（官方未给数字）；平台会以错误码拒绝过快/启动期展示 | [插屏广告](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/ad/interstitialAd-ad.html)、[wx.createInterstitialAd](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createInterstitialAd.html) |
| Banner | `wx.createBannerAd` | 2.0.4 | **从基础库 3.5.5 起停止维护**，官方建议改用原生模板 `wx.createCustomAd`；宽度按 `style.width` 等比缩放，范围 300 至屏幕宽度；`adIntervals` 自动刷新间隔必须 ≥30 秒，不传则不自动刷新 | [Banner 广告](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/ad/banner-ad.html)、[wx.createBannerAd](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createBannerAd.html) |
| 原生模板 | `wx.createCustomAd` | 2.11.1 | 默认隐藏，需 `show()`；`style` 需 `left/top/width`（`fixed` 仅小程序适用）；宽度仅部分模板生效（如矩阵格子）；`adIntervals` 参数表标为必填且 ≥30 秒，仅对支持自动刷新的模板生效；部分模板不可隐藏或不可由用户关闭 | [原生模板广告](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/ad/custom-ad.html)、[wx.createCustomAd](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createCustomAd.html)、[CustomAd](https://developers.weixin.qq.com/minigame/dev/api/ad/CustomAd.html) |
| 格子广告（旧） | `wx.createGridAd` | 2.9.2 | **从基础库 2.30.2 起停止维护**，不建议新接入 | [wx.createGridAd](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createGridAd.html) |

补充说明（均为官方文档可确认）：

- **广告时长**：激励广告一般为 6~30 秒，用户观看足够时长后满足奖励条件（[SSV 指引](https://developers.weixin.qq.com/minigame/dev/guide/security/antiadcheat.html)）。
- **1004 兜底分享页**：基础库 3.7.7 起，激励广告拉取失败错误码 1004 时可能默认生成兜底分享页，用户分享后获得奖励；可通过 `disableFallbackSharePage: true` 禁用，或监听 `onLoad` 的 `useFallbackSharePage`（[激励视频广告](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/ad/rewarded-video-ad.html)）。若采用 SSV-only 发奖，需要确认兜底分享路径是否会触发 SSV 回调，否则可能漏发奖励【建议验证】。
- **畅玩权益（平台能力，不是广告位）**：官方文档称长期留存用户可购买 3/7/14 天畅玩权益，点击激励广告时平台可自动跳过本次广告并直接获得游戏内奖励；`AdSkipCard` 组件从基础库 3.17.2 起支持，Android 微信 8.0.68 及以上。文档还称在“能力托管”下平台会在游戏内合适时机询问用户，开发者无需接入开发（[微信小游戏畅玩权益](https://developers.weixin.qq.com/minigame/introduction/commercialization/ad/Benefits_for_Playing.html)）。**这条对“SSV 回调未到就不发奖”的 fail-closed 设计是潜在例外**，见 2.4。
- “试玩广告”是面向广告主投放的广告形态，不是本游戏内的流量主广告位（[试玩广告](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/playable/ad.html)）；本次核对的小游戏广告组件文档未列出视频前贴、封面广告等小程序侧广告位作为小游戏内变现组件，不纳入本期方案。

### 1.2 流量主开通门槛与入口【官方】

依据：
- [广告开通｜小游戏运营指南](https://developers.weixin.qq.com/minigame/introduction/commercialization/ad/)（页面标注最后编辑 **2026-12-16**）
- [广告｜小游戏开发指南](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/ad/ad.html)（页面标注最后编辑 **2026-04-09**）

> **口径差异（2026-12-20 复核）**：运营指南（更新更晚）写条件一为“累计独立访客（UV）> **100**”；开发指南仍写“> **500**”。两份官方页面对 UV 数值不一致，且官方没有解释“有效 UV”的单独定义。应以 `mp.weixin.qq.com` 后台“功能 → 流量主”实际展示的资格状态为准；满足后资格**次日刷新**。

满足以下**任一条件**即可开通流量主：

| 条件 | 具体要求 |
| --- | --- |
| 条件一（UV） | 小程序累计独立访客（UV）超过官方当前门槛（运营指南 2026-12-16 写 **>100**；开发指南写 **>500**）；无刷粉行为且未曾有严重违规记录 |
| 条件二（游戏圈） | 开通内置游戏圈并产生有效活跃（用户从小游戏内进入游戏圈产生消费/转评赞等）；发布官方帖 5 篇。此路径不要求 UV 数值门槛 |
| 条件三（同主体已有小程序） | 同公司主体名下已有小程序，且：已开通流量主；从昨日开始持续 1 个季度有变现；历史不存在流量主违规记录；若主体存在迁移，建议迁移完成 3 天后开通。满足后当前小程序可直接开通流量主 |

- 入口：登录 `https://mp.weixin.qq.com` 管理后台 → “功能” → “流量主”。
- 资格刷新：官方 Q&A 写明“流量主资格需要次日刷新”，满足条件后次日再试。
- **广告位 ID 的获取顺序**：必须先开通流量主，之后才能在流量主后台“广告管理 → 广告位管理 → 新建广告位”，创建对应类型广告位并复制真实 `adunit-*`。未开通前后台没有可用的真实广告位 ID；未开通时也不要把他人或网上流传的 ID 填入生产配置。
- **测试位**：本次核对的官方文档未提供“未开通流量主即可用的公共测试广告位 ID”；官方只说明开通门槛与广告组件接入。社区中未开通账号使用其他 `adUnitId` 的案例出现加载失败，不能作为稳定测试方案。
- **审核/广告位**：官方未给出广告位审核时长、素材审核细则的统一说明；新建广告位后是否立即出广告、是否需要广告审核，以流量主后台状态为准。

### 1.3 本项目现状（2026-12-20 本轮修复后）

- 基础库 `3.18.2` 高于所有相关 API 的最低要求（SSV 3.10.3、插屏 2.6.0、原生模板 2.11.1、激励 2.0.4），**技术上可用**【官方+代码】。
- `js/config/ads.js` 已按 `develop/trial/release` 环境分离：develop 使用本地地址与占位广告位；trial/release 的 `PRODUCTION_SERVER_BASE_URL`、`PRODUCTION_AD_UNIT_IDS` 仍为空（需用户从流量主后台填写），禁止把占位值、IP 或虚构域名当生产配置【代码】。
- `js/core/adManager.js` 已实现激励视频与插屏的加载/展示状态机、SSV 前 `setServerSideVerificationData`、intent 预检/取消、202 轮询后的待对账恢复、关闭看门狗、每日次数与冷却、失败重拉；未接入 Banner/原生模板适配（本轮调研结论是不建议首发接传统 Banner）【代码】。
- `server/server.js` 已实现 `/api/ad/ssv`、`/api/ad/intent`、`/api/ad/intent/cancel`、`/api/ad/intent/status`；生产模式强制要求 `WX_AD_SSV_TOKEN` / `WX_AD_SSV_ENCODING_AES_KEY`。SSV 奖励先同步 `fsync` + 原子 rename 落盘，失败返回 500 并回滚内存，不把客户端完播当作发奖凭证【代码】。
- 仍有明确的**真机边界**：本轮测试使用 Node 模拟微信 `wx.request`/广告实例和本地生成的合法 SSV 密文，不等于微信开发者工具真机、流量主后台或真实广告投放验证；正式接入前必须在真机完成“看广告 → 微信回调 → 奖励到账/重试/重放”闭环【代码/测试边界】。

---

## 2. 激励视频服务端验证（SSV）正式接入步骤与协议要点

官方依据：[激励广告服务端验证接入指引](https://developers.weixin.qq.com/minigame/dev/guide/security/antiadcheat.html)、[RewardedVideoAd.setServerSideVerificationData](https://developers.weixin.qq.com/minigame/dev/api/ad/RewardedVideoAd.setServerSideVerificationData.html)。

### 2.1 正式接入步骤

| 步骤 | 操作者 | 内容 | 官方要点 |
| --- | --- | --- | --- |
| 1 | 流量主/管理员 | 成为流量主后，在流量主后台 → 广告管理 → 激励广告 → 找到“服务端奖励回调入口”并开启 | 需先有流量主资格；未开启不会产生服务端回调 |
| 2 | 流量主/管理员 | 填写回调 `URL`、`Token`、`EncodingAESKey`，点击确认 | 文档原文要求回调 URL 必须以 `http://` 或 `https://` 开头、须为域名且**不能使用 IP 地址**；`Token` 为字符串；`EncodingAESKey` 为消息体加解密密钥（43 字符，解密时补 `=` 后 Base64 解码为 32 字节；生成/填写方式以后台为准） |
| 3 | 开发者服务器 | 立即响应微信的 URL 校验 GET 请求：验签后原样返回 `echostr`，JSON `{"echostr":"..."}` | 点击确认时微信会立刻调用回调接口；校验成功参数才生效 |
| 4 | 客户端 | 创建激励视频实例；在每次 `show()` 之前调用 `setServerSideVerificationData({ userId, rewardItem, rewardAmount, customData })` | 基础库 3.10.3+；四个字段均为可选；`customData` 为字符串。本项目契约用 `customData=intentId`、`userId=openId`、`rewardItem=placement`、`rewardAmount=1` |
| 5 | 开发者服务器 | 用户满足奖励条件后，微信广告服务端回调开发者 URL；验签、解密、映射 intent、幂等校验、发奖，返回 `{"is_valid": true}` | 奖励回调字段为 `signature/timestamp/nonce/encrypt`；文档明确“如无特定要求，返回 `is_valid` 为 `true` 即可完成回调流程” |
| 6 | 客户端/服务端 | 前端 `onClose` 只作为交互/取消信号；发奖以 SSV 回调为准，客户端通过轮询或服务端状态查询确认到账 | 官方说明前端回调与服务端回调是两次回调，服务端回调可能延迟；奖励重要时建议等服务端回调后下发 |

**关键点：** 官方 Q&A 明确 SSV 的目的是“帮助开发者应对外挂作弊，如直接跳过广告获取奖励”。本轮已把客户端 `onClose` 降级为交互/轮询触发信号，奖励以 SSV 回调入账为准；真机仍需确认平台回调时序与失败重试行为。

### 2.2 回调协议要点

#### A. 回调 URL 校验（GET）

微信广告服务端发送 GET 请求到配置的 URL，携带：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `signature` | string | 签名 |
| `timestamp` | uint64 | 时间戳 |
| `nonce` | uint64 | 随机数 |
| `echostr` | string | 随机字符串，仅用于地址校验 |

验签算法：将 `token`、`timestamp`、`nonce` 三个字符串按字典序排序 → 拼接 → SHA-256 → 转 64 位小写十六进制字符串 → 与 `signature` 比较。通过后返回 JSON：`{"echostr": "<原样值>"}`。

> 注意：URL 校验签名**不包含** `echostr`。本项目契约 `GET /api/ad/ssv` 的写法与官方一致。

#### B. 奖励回调

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `signature` | string | 签名 |
| `timestamp` | uint64 | 用户获得奖励时间戳（毫秒） |
| `nonce` | uint64 | 随机数 |
| `encrypt` | string | 加密串，AES-CBC，密钥为 `EncodingAESKey`；需先 URL 解码 |
| `echostr` | string | 仅地址校验用；真实回调不带 |

验签算法：将 `Token`、`timestamp`、`nonce`、`encrypt` 四个字符串按字典序排序 → 拼接 → SHA-256 → 64 位小写十六进制 → 与 `signature` 比较。

解密算法：

1. `AESKey = Base64_Decode(EncodingAESKey + "=")`，得到 32 字节；
2. 将 `encrypt` 进行 URL 解码，再做 Base64 解码；
3. 前 16 字节为 IV，其余为真实密文；
4. 使用 `AES-256-CBC` + PKCS#7 填充解密，得到 JSON 明文。

明文 JSON 字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `transaction_id` | string | 每次奖励授予的唯一标识符（幂等键） |
| `user_id` | string | 用户标识（官方未进一步说明与传入 `userId` 的映射关系，需真机验证） |
| `reward_item` | string | 奖励类型 |
| `reward_amount` | uint64 | 奖励个数 |
| `custom_data` | string | 开发者自定义数据；未提供时可能不出现 |
| `extra` | string | 备用字段 |

回包：`{"is_valid": true}` 表示校验通过、可发奖；`echostr` 请求中有时才需回传；JSON 格式。

#### C. 超时与重试【官方】

- 广告后台回调开发者后台设置的超时为 **1 秒**；若未在超时时间内返回，触发重试，重试 3 次，间隔为 **15s、22.5s、33.75s**。
- 这意味着服务端处理必须在 1 秒内完成；奖励发放不能依赖耗时的外部调用。若发生超时重试，`transaction_id` 幂等去重必须保证不重复发奖。
- 文档只明确“超时”触发重试，未明确非 2xx 或 `is_valid:false` 是否重试。因此对**临时性内部错误**不要轻易返回永久失败，以免用户奖励丢失【建议】。

### 2.3 与本项目对照（`libVersion=3.18.2`）

| 检查项 | 官方要求 | 本项目现状 | 结论 |
| --- | --- | --- | --- |
| 基础库版本 | `setServerSideVerificationData` 需 3.10.3+ | `project.config.json` 为 3.18.2 | **满足**【官方】 |
| 客户端调用 | `show()` 前调用 `setServerSideVerificationData` | `adManager.js` 在 SSV 广告位展示前写入 intent 数据并特性检测 | **已实现（Node mock 已测，真机待验）** |
| 服务端 URL 校验 | GET 验签并返回 `echostr` | `server.js` `/api/ad/ssv` 支持，测试覆盖 | **已实现** |
| 服务端奖励回调 | 验签、AES 解密、发奖、返回 `is_valid` | 已实现；发奖前同步落盘，失败 500 回滚 | **已实现；真实回调待真机** |
| 回调 URL 生产可用性 | 必须公网域名，不能 IP | develop 仍为 `http://127.0.0.1:3000`；生产 URL 需填写 | **生产配置待用户提供** |
| 真实广告位 | 需流量主后台创建 `adunit-*` | develop 为占位值，生产 ID 留空 | **生产配置待用户提供** |
| Token/EncodingAESKey | 后台配置并写入服务端环境 | `.env.example` 已加 `WX_AD_SSV_*`，生产模式强制校验 | **代码满足，值待用户填写** |
| 客户端版本兼容 | 低版本需兼容处理 | 3.18.2 满足，仍保留 `if (ad.setServerSideVerificationData)` 特性检测 | **满足**【建议保留检测】 |

### 2.4 契约文档需要 Lead 特别注意的点

以下均为对 `docs/team/API-CONTRACT-2026-12-20.md` 与官方文档的对照意见，**不是官方明文**：

1. **1 秒超时与原子发奖的冲突风险**：契约要求“成功后回调内原子发放奖励”。需要确认当前 JSON 文件存储/同步写盘不会让回调超过 1 秒；若可能阻塞，应改为“先快速校验并同步写入最小幂等记录/队列，再异步完成重资产发放”，或确保落盘足够快并压测。重试间隔 15s/22.5s/33.75s，`transaction_id` 去重必须覆盖重试。
2. **`user_id` 语义需真机确认**：官方文档没有明确回调里的 `user_id` 是否就是 `setServerSideVerificationData` 传入的 `userId`（项目传 `openId`）。契约以 `custom_data=intentId` 映射用户更稳妥；**不要只依赖 `user_id` 归属**。
3. **永久失败与临时失败要区分**：契约对“无法归属/已失效”返回 `200 {"is_valid":false}` 合理；但临时内部错误（存储失败、依赖超时）若也返回 `is_valid:false`，可能被平台视为已处理而不再重试（官方只写超时重试），导致用户已看完广告却未到账。建议临时错误走可重试路径并告警。
4. **`setServerSideVerificationData` 每次展示前都要重新设置**：同一个激励视频实例是全局单例，连续展示不同广告位/不同 intent 时，务必在每次 `show()` 前更新，避免沿用上一次 `customData`。
5. **畅玩权益/1004 兜底分享页的 SSV 例外**：官方畅玩权益文档称平台可自动跳过激励广告并直接给奖励；官方 1004 兜底分享页也可能让用户“分享后获得奖励”。这两种路径是否触发 SSV 回调、是否应直接放行，官方文档未说明。若项目采用“无 SSV 回调就不发奖”的 fail-closed，需要真机/沙箱验证，并准备用户申诉或平台客服兜底，不能默认为会触发回调。
6. **SSV 配置未生效时**：契约设计为正式环境拒绝广告货币奖励（fail-closed），这是安全上正确的；但必须有可观测告警（回调 4xx/5xx、验签失败率、回调延迟），否则线上会表现为“广告看完不到账”。

---

## 3. Banner 广告是否建议接入

### 3.1 官方限制先摆出来

| 事项 | 官方说明 |
| --- | --- |
| 是否还维护 | 从基础库 3.5.5 起 `wx.createBannerAd` 停止维护，建议使用原生模板 `wx.createCustomAd`（[Banner 指南](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/ad/banner-ad.html)、[API](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createBannerAd.html)） |
| 尺寸 | Banner 宽度按 `style.width` 等比缩放，下限 300，上限屏幕宽度；实际宽高通过 `onResize` 获取 |
| 刷新 | Banner `adIntervals` 不传则不自动刷新；传则必须 ≥30 秒。Banner 实例创建后只拉取一次，要换内容需创建新实例并销毁旧实例（指南原文） |
| 原生模板 | `wx.createCustomAd` 默认隐藏，需 `show()`；宽度仅部分模板生效（如矩阵格子）；部分模板不支持隐藏/用户关闭；`adIntervals` 参数表要求 ≥30 秒，仅部分模板支持自动刷新 |
| 层级 | Banner/原生模板均为原生组件，层级最高，会覆盖在 Canvas 之上 |
| 合规红线 | 广告不可遮挡“开始/继续游戏”等功能按钮；不可欺骗、误导用户点击广告，包括“点击开始/继续游戏却打开广告”或按钮/广告位置漂移导致误点；违规会按次数限制搜索、分享、广告主能力、用户进入（[微信小程序平台运营规范 3.2.10](https://developers.weixin.qq.com/minigame/product/)） |
| 不得中断体验 | 不得在用户使用正常功能时通过自动弹出广告页面等方式诱导或强制观看、点击广告；2.5.34 明确列为违规（[平台运营规范](https://developers.weixin.qq.com/minigame/product/)） |

### 3.2 分场景判断

| 场景 | 建议 | 理由与约束 |
| --- | --- | --- |
| 大厅（`homeScene`） | **首发不建议；二期可小流量实验** | 当前大厅底部是“衣橱 / 开始冒险 / 图鉴”三按钮 Dock（`homeScene.js:303-311`），底部安全区只有约 10~34px，没有为广告预留空间。若放底部常驻广告，必须重排整个大厅布局（压缩吉祥物/章节选择器或让 Dock 上移），否则会遮挡主 CTA 或造成误触。若实验，只放在最底部安全区上方、预留固定高度、不覆盖任何按钮，且首日/首次会话可不展示（经验保护）。 |
| 选关页（`stageSelectScene`） | **不建议** | 选关页主体是 6 节点蛇形路径，底部是选中关卡信息卡 + “进入 X-X”主按钮（`stageSelectScene.js:111-114, 232, 276`）。任何 Banner 都会压缩地图或遮挡信息卡/CTA，且节点点击区域密集，误触风险高。 |
| 皮肤/图鉴页（衣橱/图鉴弹窗） | **二期可评估，非首发** | 这两处是已有弹窗（`homeScene.js` 的 wardrobe/almanac modal），内容可滚动，理论上可在列表最底部放一个原生模板位，而不是固定悬浮 Banner。但必须保证不遮挡“关闭”“使用/解锁”“看广告试用”等按钮，也不能在弹窗打开瞬间自动弹出广告。需要额外改弹窗布局和滚动区域，当前实现没有预留。 |
| 战斗界面（`battleScene`） | **明确不建议；战斗核心操作区禁止** | 战斗界面顶部是暂停/波次/倍速/金币/血量 HUD（`battleScene.js:60-65, 1144-1198`），底部是急冻、核弹、狂暴三个核心操作按钮（`battleScene.js:1198-1270`），中间是棋盘点击区。没有任何空白带可放 Banner；放在顶部或底部会覆盖操作按钮，放在中间会遮挡棋盘并制造误触，直接踩 3.2.10 红线。**暂停/结算弹窗也不建议放**：结算页有“看广告双倍”“复活”“下一关”等按钮，Banner 容易导致误点激励按钮，污染广告质量。 |
| 加载/启动页 | **不建议** | 启动阶段展示广告容易触发“启动一定时间内不允许展示插屏”（错误码 2001）以及 2.5.34 的体验红线；首访用户尤其反感。 |

### 3.3 如果二期要做，推荐形态与参数【建议】

- **不要接 `wx.createBannerAd`**；用 `wx.createCustomAd`（原生模板），在流量主后台创建“原生模板广告位”，由后台模板决定实际样式。`project.config.json` 的 3.18.2 支持 `wx.createCustomAd`（2.11.1+）。
- 位置：仅大厅最底部、安全区上方，**预留固定高度**；进入选关、打开弹窗、开始战斗、切后台时调用 `hide()`，回到大厅再 `show()`；离开场景或销毁时 `destroy()`，避免原生组件残留覆盖 Canvas。
- 尺寸：宽度用屏幕宽度减两侧边距（375 屏约 343~351），高度由模板 `onResize` 回传后写入布局预留；不要写死 50/90 等未经真实模板验证的高度。
- 刷新：`adIntervals ≥ 30` 秒；不要用定时器自行高频重拉。若模板不支持自动刷新，不要反复创建/销毁，按模板能力来。
- 频率：大厅常驻本身是合理范围，但**首日/新用户前 24 小时可先不展示**；同一用户每次会话最多看到 1 个 Banner 位；不要和插屏/激励在同一时刻叠加（`show()` 前检查 `adManager.isShowingAd` 与插屏/激励互斥）。
- 关闭：如果模板支持用户关闭（`onClose`/`onHide`），用户关闭后当次会话不要强制重新展示；若模板不可关闭，更要控制展示场景，不要把不可关闭广告放在主流程。

### 3.4 对留存/收入的潜在影响与开发成本

- **收入**：Banner 通常是补充性收入，单次曝光价值一般低于激励视频和插屏；但官方没有公开 eCPM 数字，不能用外部传言或历史经验作为本项目收入预测。正确做法是接入后用 `publisher_adpos_general` / `publisher_adunit_general` 的 `income`、`ecpm`、`exposure_count` 实测，并与未展示组的留存做 A/B（官方有实验工具，见 [收入诊断调优指引](https://developers.weixin.qq.com/minigame/analysis/income-diagnosis.html)）。
- **留存/体验**：大厅底部常驻广告对首日体验影响最大；主要风险是“大厅显得拥挤”“主 CTA 上移后点击率变化”“误触广告导致投诉”。选关/战斗放广告的风险远高于收益，不应为了曝光量牺牲核心体验。
- **开发成本**：中等。当前 `adManager.js` 完全没有 Banner/CustomAd 生命周期，需新增：广告位配置、创建/加载/错误重试、场景切换 `show/hide/destroy`、布局预留、与激励/插屏互斥、埋点。粗略估计客户端 0.5~1.5 人日 + 真机/模板联调 0.5 人日【建议估算，实际以后台模板为准】；不是“加一行开关”的成本。
- **结论**：**不建议列入首发范围**。首发先把激励视频 SSV、插屏节流、数据口径做对；上线后有真实流量和模板数据，再用小流量实验决定是否加大厅原生模板位。

---

## 4. 插屏广告策略

### 4.1 官方要求与平台限制

- 插屏组件由 `wx.createInterstitialAd` 创建，每次调用返回全新实例；默认隐藏，需 `show()`；用户可主动关闭，开发者不可控制隐藏（[插屏广告](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/ad/interstitialAd-ad.html)）。
- 官方明确“每个用户每天可观看广告的次数有限”，但未公开具体次数。
- `InterstitialAd.show()` 的 rejected Promise 错误码（[InterstitialAd.show](https://developers.weixin.qq.com/minigame/dev/api/ad/InterstitialAd.show.html)）：

| 错误码 | 含义 | 对策略的含义 |
| --- | --- | --- |
| 2001 | 触发频率限制 | 小程序/小游戏启动一定时间内不允许展示插屏 |
| 2002 | 触发频率限制 | 距离上次插屏或激励视频播放时间间隔不足 |
| 2003 | 触发频率限制 | 当前正在播放激励视频或插屏 |
| 2004 | 广告渲染失败 | 非开发者异常或页面切换导致 |
| 2005 | 广告调用异常 | 插屏实例不允许跨页面调用（[官方错误码表](https://developers.weixin.qq.com/minigame/dev/api/ad/InterstitialAd.show.html)原文；小游戏虽为单一 Canvas，仍应遵守实例生命周期，关闭后重建） |

- 运营规范红线：2.5.34 禁止自动弹出广告页面中断用户正常使用；3.2.10 禁止广告遮挡开始/继续按钮、禁止误导点击（[平台运营规范](https://developers.weixin.qq.com/minigame/product/)）。
- 关键结论：**2001/2002 的具体秒数官方没有公开**，不要假设“平台允许每 N 秒一次”。客户端本地策略应比平台更保守。

### 4.2 对现有 `js/config/ads.js` 与 `adManager.js` 的评估

当前配置：`interstitialCooldownSec=120`、`minLevelForInterstitial=2`。当前逻辑（`js/core/adManager.js:377-409`）：

- 只在胜利结算页点击“下一关”或“回大厅”时触发（`battleScene.js:1858, 1870`）；
- `levelsCompletedSinceAd >= 2` 才展示，即至少跨 2 次通关；
- `levelId < minLevelForInterstitial` 不展示；
- 距离上次激励视频 `< 90s` 不展示；
- 距离上次插屏 `< interstitialCooldownSec` 不展示；
- 仅在 `show()` Promise resolve 后刷新 `lastInterstitialAt` 并清零计数。

| 现有设计 | 评价 | 缺口 |
| --- | --- | --- |
| 只在胜利后 next/home 触发 | **正确**，属于自然断点，不在战斗中/失败时打断 | 无 |
| 不看广告直接跳过，不阻塞主流程 | **正确**，`show()` 失败仅记录，不影响进入下一关 | 无 |
| 120s 冷却 | 方向合理，可作为首发起点 | 官方平台另有 2001/2002 频率限制；120s 是否最优需 A/B |
| 至少 2 次通关 | 方向合理，避免每关都弹 | 首次会话内清第 2 关后即可触发，新用户保护偏弱 |
| 激励视频后 90s 抑制 | **正确**，避免“看完激励立刻插屏”的挫败感 | 建议提高到 120s 或与插屏冷却一致【建议】 |
| 次数/冷却只存在内存 | 有风险：重启小游戏后 `lastInterstitialAt`、`lastRewardedAt`、`levelsCompletedSinceAd` 归零 | 需持久化到本地存储，按自然日重置每日计数 |
| 无每日上限 | 缺口 | 增加每日展示上限（首发建议 3~4 次/日，后调优） |
| 无新用户首日保护 | 缺口（当前仅 `minLevel=2`） | 首次会话/注册 24h 内不展示，或 `minLevelForInterstitial` 提高到 3~4 |
| 未区分平台拒绝原因 | `show()` catch 只记录 `show_error` | 2001/2002 属于“平台不允许”，不应重试；2004/2005 可重建实例并退避 |

#### 4.2.1 2026-12-20 上线前策略调整（当前实现）

依据本轮任务书的产品决策，当前代码与 `/api/config` 默认值已改为：

| 参数 | 当前值 | 实现位置 |
| --- | --- | --- |
| `minLevelForInterstitial` | `3`（前 2 关保护） | `js/config/ads.js`、`server/server.js` |
| `newUserProtectHours` | `0`（不再叠加 24h 硬保护） | 同上 |
| `interstitialCooldownSec` | `90` | 同上 |
| `dailyInterstitialLimit` | `6` | 同上 |
| `interstitialRewardedSuppressSec` | `90` | 同上 |
| 失败离开触发 | 关卡失败且 `!adUsedThisRun` 时，点“回大厅/重开”也调用 `maybeShowInterstitial` 计数；使用过复活广告的失败不计数 | `js/scenes/battleScene.js` |
| 插屏期间暂停 | `BattleScene.update()` 在 `interstitialState==='showing'` 时暂停战斗；插屏前暂停 BGM，在 `onClose`、show 失败、超时兜底与回前台时恢复 | `js/scenes/battleScene.js`、`js/core/adManager.js`、`js/main.js` |
| 每日上限 UI | `AdManager.canOfferRewarded()` 统一判断每日激励上限，场景据此隐藏入口 | `js/core/adManager.js` 与三个场景 |

说明：下面的 4.3 表格是研究阶段的初版参数建议（历史记录），自本节调整后以本节代码为准；实际频率仍必须在真机灰度中按留存和投诉数据回调。

### 4.3 建议策略（首发参数）【建议，非官方阈值；已被 4.2.1 产品决策调整覆盖】

| 参数 | 首发建议 | 说明 |
| --- | --- | --- |
| 触发时机 | 仅胜利结算页用户主动点“下一关”或“回大厅”时 | 不在启动、加载、失败、复活、看激励、开宝箱、签到、换装时弹 |
| 最小关卡 | `minLevelForInterstitial >= 3`（当前 2 可保留作观察组） | 避免新手第 2 关就遇到插屏；24 关内容足够，晚一点不影响变现 |
| 间隔关卡数 | 每 2~3 次通关最多 1 次 | 当前“≥2 次通关”可保留；A/B 测 2 vs 3 |
| 冷却时间 | 120s 起，观察后可试 180s | 当前 120s 不变；不要低于 90s |
| 激励后抑制 | 90~120s | 当前 90s 可提到 120s；用户刚主动看激励，紧接着插屏体验差 |
| 每日上限 | 3~4 次/用户/自然日 | 本地持久化 + 服务端 `adPolicy` 下发；到上限后静默跳过 |
| 新用户保护 | 注册/首次会话 24h 内不展示插屏 | 用本地 `firstSeenAt` 或服务端注册时间；与留存实验一起评估 |
| 展示结果处理 | 2001/2002 视为正常跳过，不重试；2004/2005 重建实例并退避至少 60s | 避免失败循环导致日志噪音/电量消耗 |
| 与激励/原生模板互斥 | 任意广告正在展示（`isShowingAd`）时不得触发插屏 | 平台 2003 也会拒绝，客户端先防 |

**关于影响**：插屏通常是 IAA 小游戏的重要补充收入，但官方没有给出“每 N 秒/每 N 关”的安全阈值，也没有公开频率与留存之间的量化关系；不要用未经本项目实测的行业数字向 Lead 承诺。当前 120s/2 关的配置已经比“每关必弹”温和得多，首发不需要激进加频；上线后按“插屏次数/DAU、广告 ARPDAU、次留/7 留、投诉/差评”一起看，每次只改一个参数。运营规范 3.2.10 对误触/遮挡有明确处罚（限制搜索、分享、广告主能力、用户进入），因此**“多弹一次”的收益远小于一次违规处罚的风险**。

---

## 5. 广告数据与收入口径

### 5.1 官方可用的数据能力

| 能力 | 入口/接口 | 粒度与字段 | 权限与限制 |
| --- | --- | --- | --- |
| **广告数据接口**（流量主数据统计） | `https://api.weixin.qq.com/publisher/stat?action=publisher_adpos_general&access_token=...` | 按广告位类型 + 日期；`req_succ_count`（拉取量）、`exposure_count`（曝光量）、`exposure_rate`、`click_count`、`click_rate`、`income`（**单位：分**）、`ecpm`（**分**） | 向所有成为流量主的开发者开放；需 `access_token`；数据仅保留 2016-01-01 之后；分页每页最多 90；`publisher_adpos_general` / `publisher_adunit_general` 单次最大时间跨度 90 天（`publisher_settlement` 无该限制）；接口必须 HTTPS（[广告数据接口](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/ad/ad-data-interface.html)） |
| 广告细分数据 | `action=publisher_adunit_general` | 按广告位 ID + 日期；字段同上，另有 `ad_unit_id`、`ad_unit_name`；可按 `ad_slot`/`ad_unit_id` 过滤 | 同上 |
| 广告位清单 | `action=get_adunit_list` | `ad_slot`、`ad_unit_id`、`ad_unit_name`、`ad_unit_size`、`ad_unit_status`、`ad_unit_type` 等 | 同上；可核对广告位是否启用 |
| 结算收入 | `action=publisher_settlement` | `body`（主体）、`revenue_all`、`penalty_all`、`settled_revenue_all`、`settlement_list`（`zone`、`month`、`order`、`sett_status`、`settled_revenue`、`slot_revenue` 等） | 同上；**本页未标注这些金额字段的单位**，使用前需与后台/平台确认，不要自行按元或分计算 |
| **小游戏数据分析**（MP 后台） | 统计 → 概况/实时统计/访问分析/收入分析/用户画像/渠道分析 | 收入分析提供单日总收入、广告收入、广告曝光次数、广告点击次数、eCPM、广告 ARPU 等 | 后台人工查看（导出能力以后台实际页面为准）；官方名词解释：广告收入=小游戏内分成后广告总收入；eCPM=广告收入/广告曝光次数×1000；广告 ARPU=广告收入/小游戏活跃用户数（[小游戏数据分析](https://developers.weixin.qq.com/minigame/analysis/)） |
| **商业化工具箱 API**（需权限） | `action=monetize_daily_data`、`action=monetize_trace_data` | `monetize_daily_data`：按活跃日期返回 `all_channel/inner_channel/outer_channel` 的 `ad_income`（**元**）、`monetize_ad_income`、`ad_fund`、`natural_monetize_ad_income`、`ad_cost`、`ad_roi`，以及 `active_users_cnt`、`daily_avg_active_users_cnt`（DAU）等；`monetize_trace_data`：按注册日 cohort 返回首日 `ecpm`、`ad_arpu`、`ad_permeability`、`ipu` 及后续留存/变现追踪 | 接口地址同为 `https://api.weixin.qq.com/publisher/stat`；频率限制每分钟每 appid 每 action 最多 5 次；`40101 appid 无权限（未加白）`需向运营团队申请加白（[商业化工具箱](https://developers.weixin.qq.com/minigame/analysis/ctb/)、[基础 API](https://developers.weixin.qq.com/minigame/analysis/ctb/basic.html)） |
| 客户端 `/api/ad-event` | 项目自建 `POST /api/ad-event` | `openId`、`placement`、`outcome`、`ts` | **仅为客户端行为埋点**；当前实现只保留最近 500 条（`server.js:1053-1055`），且可被客户端伪造；无曝光/收入语义 |

**口径提醒（重要）**：

- 官方 [小游戏数据分析](https://developers.weixin.qq.com/minigame/analysis/) 明确：广告收入为“分成后收入”，但**流量主广告收入以流量主结算为准**，因为结算时会过滤黑产刷量等无效行为；**广告分成后收入是非结算收入口径，具体结算收入以腾讯广告结算组为准**。
- 商业化工具箱的 `ad_income` 字段说明是“综合收入 = 买量分成 + 广告金 + 自然量分成（元）”，**包含广告金**，不应直接当作现金广告收入；如果要用现金流口径，至少拆出 `monetize_ad_income + natural_monetize_ad_income` 并明确标注不含 `ad_fund`。具体以官方字段和财务口径为准。
- 广告数据接口的 `income`/`ecpm` 单位是**分**；商业化工具箱金额字段是**元**；两套接口不要直接相加。
- 商业化工具箱 `monetize_trace_data` 文档概述写“追踪到 180 天”，但字段说明中 `day_delta` 范围为 0~89，存在文档口径不一致；使用前以接口实际返回为准。
- 官方 [2026 年微信小游戏广告变现激励政策](https://developers.weixin.qq.com/minigame/introduction/commercialization/guide/ad-monetization.html) 自 2026-08-20 起实行，涉及买量/回流/加热等场景的现金+广告金激励；实际到账受政策、资格、违规过滤影响，本报告不据此预估收入。

### 5.2 指标定义与数据来源（写清“分母/分子”）

| 指标 | 定义/公式 | 数据来源 | 口径标注 |
| --- | --- | --- | --- |
| 当日广告收入（运营监测） | `publisher_adpos_general.list[].income / 100`（元） | 广告数据接口（流量主数据统计） | 流量主后台统计口径，**非最终结算**；可能被结算反作弊过滤 |
| 当日广告收入（结算） | `publisher_settlement.settlement_list[].settled_revenue`，或流量主后台结算单 | 广告数据接口/流量主财务管理 | 结算口径；按半月区间，金额单位需向平台确认；**财务对账以此为准** |
| DAU | 当日活跃用户数（同一用户多次访问去重计 1） | 小游戏数据分析后台“活跃用户数”；或商业化工具箱 `active_users_cnt` / `daily_avg_active_users_cnt` | 必须写明来源；平台 DAU 与项目自有登录 DAU 可能不同，不要混用 |
| 广告 ARPDAU（官方文档称“广告 ARPU”） | 当日广告分成后收入（元） ÷ 当日 DAU | 分子：广告数据接口/流量主后台；分母：小游戏数据分析/商业化工具箱 | 官方定义见[收入诊断调优指引](https://developers.weixin.qq.com/minigame/analysis/income-diagnosis.html)：“广告 ARPU（元）= 广告分成后收入 / DAU”。若分子用 CTB `ad_income`，应标注“综合收入（含广告金）口径” |
| eCPM | 广告收入 ÷ 广告曝光次数 × 1000 | 广告数据接口 `ecpm`（分）；或小游戏数据分析收入分析 | 注意单位：接口字段为“分”，后台看板按元展示；交叉核对时先统一单位 |
| 曝光率 | 曝光量 ÷ 拉取量（`exposure_count / req_succ_count`） | 广告数据接口 `exposure_rate` | 官方字段直接给出细粒度值 |
| 点击率 | 点击量 ÷ 曝光量（`click_count / exposure_count`） | 广告数据接口 `click_rate` | 官方字段直接给出 |
| 广告渗透率 / IPU | CTB `first_day.ad_permeability`（0~1）、`first_day.ipu`（人均观看广告次数） | 商业化工具箱 `monetize_trace_data` | 仅“注册当日 cohort”的首日切片，不是全量 DAU 口径；需标注 cohort |
| 激励视频完播/发奖率（业务） | 成功发奖次数 ÷ 激励展示次数 | 项目服务端 SSV 回调日志/intent 表 | 项目自有口径，不能与官方广告收入混算；可解释“为什么看了广告没到账” |

### 5.3 客户端 `/api/ad-event` 的定位

- 目前 `AdManager.reportTelemetry` 把 `placement`、`outcome`（如 `rewarded`、`skipped`、`load_success`、`show_error` 等）发到 `/api/ad-event`；服务端只把记录追加到 `db.adEvents` 并截断到 500 条。
- 它**只能**用于：客户端广告加载/展示失败率、各 placement 的点击-展示漏斗、发奖结果与 SSV 回调的对比等**行为埋点**。
- 它**不能**用于：收入、eCPM、ARPDAU、结算、广告主归因、反作弊凭证。原因：它不是微信广告曝光回执，客户端可伪造/丢失，且当前被截断为 500 条；官方收入数据只能来自流量主后台/广告数据接口/结算。
- 若 Lead 需要更可靠的业务指标，建议把 SSV 回调事件（`transaction_id`、`intentId`、`placement`、`user_id`、`is_valid`、回调时间）落到独立表，与 `/api/ad-event` 的客户端埋点分开命名；报告里不要混称“广告数据”。

### 5.4 需要人工从流量主后台核对/留存的内容

官方 API 已覆盖大部分广告表现与结算区间，但以下仍需人工在后台确认或留存（具体菜单与导出能力以 2026-12 后台实际页面为准）：

| 内容 | 建议来源 | 用途 |
| --- | --- | --- |
| 结算单、发票、打款状态、扣款/违约金明细 | 流量主后台 → 财务管理 / 结算单 | 财务对账；`publisher_settlement` 只有区间汇总与状态，不替代发票/银行回单 |
| 广告位启用状态、模板类型、屏蔽/黑名单配置 | 流量主后台 → 广告管理 | `get_adunit_list` 可查状态/尺寸，但模板、屏蔽配置等仍以后台为准 |
| 流量主后台“数据统计/广告指标明细”按日/按广告位导出 | 流量主后台 → 数据统计；畅玩权益文档提到可在“MP-流量主-数据统计-广告指标明细”查看（[畅玩权益](https://developers.weixin.qq.com/minigame/introduction/commercialization/ad/Benefits_for_Playing.html)） | 与广告数据接口交叉核对；平台权益（畅玩权益等）收入单独列示 |
| DAU、留存、收入分析看板 | MP 后台 → 统计（小游戏数据分析） | ARPDAU/留存分析；若需 API 自动化，则申请商业化工具箱 `monetize_daily_data` 加白 |
| 激励政策/广告金/分成结算明细 | MP 后台与腾讯广告结算侧 | 区分现金、广告金、激励；不要用现金流水口径直接算利润 |
| 违规/处罚/申诉记录 | MP 后台通知与流量主后台 | 影响广告能力与激励资格，需人工跟踪 |

---

## 6. 现阶段建议与上线前配置清单

### 6.1 现在就可做（不依赖真实广告位/流量主后台）

1. **按契约实现 SSV 全链路**（客户端 `setServerSideVerificationData` + 服务端 URL 校验/回调验签解密/幂等/发奖 + `/api/ad/intent`），并补测试：用测试用 Token/EncodingAESKey 自造签名与 AES 密文，覆盖 URL 校验、奖励回调、错误签名、重复 `transaction_id`、过期 intent、跨用户 intent、1 秒内返回。测试密钥不得使用真实后台密钥。
2. **策略持久化与风控**：在 `ads.js`/服务端 `adPolicy` 中增加 `interstitialDailyLimit`、`newUserProtectHours`、`newUserMinLevel`、`minLevelForInterstitial` 等字段；客户端按自然日存本地计数和上次展示时间；服务端下发覆盖值，改策略不用重新发版。
3. **广告数据口径落地**：写一个服务端脚本/后台任务调用 `publisher_adpos_general`、`publisher_adunit_general`、`publisher_settlement`（先只在有流量主权限后跑），保存原始 JSON；同时明确 ARPDAU 的分子/分母来源。`/api/ad-event` 仅作为埋点保留，报表中改名为“客户端广告行为事件”。
4. **配置分环境 fail-closed**：按 `docs/team/API-CONTRACT-2026-12-20.md` 第 6 节，`trial/release` 必须真实 HTTPS 域名 + 真实 `adunit-*`；缺失时禁用登录与广告但不崩溃、不阻塞单机。
5. **可观测性**：为 SSV 回调增加日志/metrics：验签失败、解密失败、intent 不存在、过期、重复 transaction、处理耗时 >1s、HTTP 非 200；这些指标直接对应上线后的“看完不到账”风险。
6. **如果决定做原生模板**：先出大厅/图鉴弹窗的布局预留稿和 `CustomAd` 适配接口，拿到真实模板后再联调；不要先写死高度/位置。

### 6.2 需要用户/运营在后台提供或配置的清单

| # | 项目 | 具体内容/位置 | 用于 | 是否阻塞上线 |
| --- | --- | --- | --- | --- |
| 1 | 流量主开通 | MP 后台 → 功能 → 流量主；满足 1.2 任一门槛；资格次日刷新 | 所有广告能力 | **是** |
| 2 | 激励视频广告位 ID | 流量主后台 → 广告管理 → 创建激励视频广告位，复制真实 `adunit-...` | `AD_UNIT_IDS.REWARDED_VIDEO`；SSV 依赖的广告位 | **是** |
| 3 | 插屏广告位 ID | 同上，创建插屏广告位 | `AD_UNIT_IDS.INTERSTITIAL` | 是（若保留插屏） |
| 4 | 原生模板广告位 ID（可选） | 同上，创建原生模板广告位；确认模板是否支持宽度/自动刷新/用户关闭 | 二期 Banner 类实验 | 否（首发不做） |
| 5 | 生产 HTTPS API 域名 | 用户/运维提供的公网域名 + 证书，例如 `https://api.example.com`（不得用虚构域名或 IP） | `SERVER_BASE_URL`、SSV 回调 URL | **是** |
| 6 | 服务器域名配置 | MP 后台 → 开发管理 → 开发设置 → 服务器域名，把 API 域名加入 `request` 合法域名 | 小游戏请求 `/api/*` | **是** |
| 7 | SSV 回调 URL | `https://<生产域名>/api/ad/ssv`，在流量主后台 → 广告管理 → 激励广告 → 服务端奖励回调入口填写；**不能是 IP** | 微信广告服务端回调与 URL 校验 | **是** |
| 8 | SSV Token | 同一配置页生成/填写；只放在服务端环境变量 `WX_AD_SSV_TOKEN`，不进客户端、不进仓库 | 回调签名校验 | **是** |
| 9 | SSV EncodingAESKey | 同一配置页获取（43 字符）；只放在 `WX_AD_SSV_ENCODING_AES_KEY` | 回调 AES-256-CBC 解密 | **是** |
| 10 | 小游戏 AppID / AppSecret | MP 后台 → 开发管理 → 开发设置；只放服务端 | 服务端换 `access_token`，调用广告数据接口 | 阻塞数据接口（不阻塞展示） |
| 11 | 商业化工具箱权限/加白（可选） | 向运营团队申请；接口返回 40101 表示未加白 | `monetize_daily_data` / `monetize_trace_data` | 否（但推荐） |
| 12 | 数据导出/对账负责人 | 运营/财务确定谁按月从流量主后台导出结算单、发票、扣减明细 | 财务对账、ARPDAU 月报 | 否（流程项，但上线前需明确） |
| 13 | 真机测试微信/体验成员 | 至少 1 台 Android、1 台 iOS 真机；把测试微信加为体验成员 | 验证真实广告、SSV 回调、畅玩权益/兜底页 | **验收阻塞** |
| 14 | 隐私/协议复核 | 若新增广告行为埋点或广告数据使用，复核《隐私保护指引》/用户协议告知范围（参考运营规范 2.5.12） | 合规 | 上线前确认 |

> 安全提醒：Token、EncodingAESKey、AppSecret 都属于敏感凭据。报告中不记录真实值；请用户通过安全渠道提供给部署环境，不要写进客户端代码、文档或 git。

### 6.3 当前不建议做的事情

- **不建议新接 `wx.createBannerAd` 或 `wx.createGridAd`**：官方已停止维护/建议替换；新代码应使用 `wx.createCustomAd`，否则后续维护与兼容风险高。
- **不建议在战斗界面放任何 Banner/原生模板/悬浮广告**，也不建议在选关页底部强塞固定广告；广告不能遮挡“开始/继续”“技能”“暂停”等核心按钮，不能造成按钮漂移或误触（运营规范 3.2.10）。
- **不建议用客户端 `onClose` 直接发奖，也不建议把 `/api/ad-event` 当收入/ARPDAU 数据源**；这不是“数据口径差异”，而是可被伪造且与官方广告回执无关。
- **不建议首发就上高频插屏**：例如“每关必弹”“失败也弹”“启动即弹”“看激励后立刻弹”。平台已有 2001/2002 频率限制，且运营规范 2.5.34/3.2.10 对自动弹出/误触有处罚。
- **不建议在无真实广告位/HTTPS 域名/SSV 配置时用占位符上线或“先跑起来再说”**；生产必须 fail-closed，否则会出现看广告不到账、支付/登录异常或广告位无效。
- **不建议基于未经验证的 eCPM/ARPDAU 做收入预测或向用户承诺收益**；所有对外数字应注明来源为“流量主结算单”或“广告数据接口统计口径”，并标注日期区间。

### 6.4 上线前验收门槛（建议 Lead 勾选）

- [ ] `project.config.json` 的 `libVersion` 与真机基础库均满足 3.10.3+；客户端保留 `setServerSideVerificationData` 特性检测。
- [ ] 流量主已开通；真实激励视频/插屏广告位 ID 已填入且后台状态为启用；生产域名为 HTTPS 公网域名，已加入服务器域名。
- [ ] SSV 后台配置保存成功（URL 校验通过）；`WX_AD_SSV_TOKEN`、`WX_AD_SSV_ENCODING_AES_KEY` 只在服务端环境变量。
- [ ] 真机走通：看激励 → 收到 SSV 回调 → 奖励到账；无回调/验签失败/重复 transaction_id 不重复发奖；回调处理耗时 <1s（有监控）。
- [ ] 明确处理畅玩权益跳过、1004 兜底分享页、客户端 `onClose` 提前关闭三种边界，并有测试记录。
- [ ] 插屏：仅胜利后 next/home 触发；每日上限、新用户保护、跨启动冷却生效；2001/2002 不重试。
- [ ] 数据：`/api/ad-event` 不再出现在收入/ARPDAU 口径中；ARPDAU 报表明确标注分子来源（流量主广告数据接口/结算）与分母来源（小游戏数据分析 DAU）。
- [ ] 配置分环境 fail-closed 生效；缺失生产配置时不会误发奖励或崩溃。

---

## 附录：本报告引用的官方链接（核对日期 2026-12-20）

- [微信小游戏 · 广告（流量主开通门槛）](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/ad/ad.html)
- [激励视频广告](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/ad/rewarded-video-ad.html)
- [wx.createRewardedVideoAd](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createRewardedVideoAd.html)
- [激励广告服务端验证接入指引](https://developers.weixin.qq.com/minigame/dev/guide/security/antiadcheat.html)
- [RewardedVideoAd.setServerSideVerificationData](https://developers.weixin.qq.com/minigame/dev/api/ad/RewardedVideoAd.setServerSideVerificationData.html)
- [插屏广告](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/ad/interstitialAd-ad.html)
- [wx.createInterstitialAd](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createInterstitialAd.html)
- [InterstitialAd.show（含 2001~2005 错误码）](https://developers.weixin.qq.com/minigame/dev/api/ad/InterstitialAd.show.html)
- [Banner 广告](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/ad/banner-ad.html)
- [wx.createBannerAd](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createBannerAd.html)
- [原生模板广告](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/ad/custom-ad.html)
- [wx.createCustomAd](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createCustomAd.html)
- [CustomAd](https://developers.weixin.qq.com/minigame/dev/api/ad/CustomAd.html)
- [wx.createGridAd（已停止维护）](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createGridAd.html)
- [微信小程序平台运营规范（含 3.2.10 游戏体验、2.5.34 广告中断体验）](https://developers.weixin.qq.com/minigame/product/)
- [小游戏广告数据接口](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/ad/ad-data-interface.html)
- [小游戏数据分析（收入指标口径）](https://developers.weixin.qq.com/minigame/analysis/)
- [收入诊断调优指引（广告 ARPU 等定义）](https://developers.weixin.qq.com/minigame/analysis/income-diagnosis.html)
- [商业化工具箱](https://developers.weixin.qq.com/minigame/analysis/ctb/)
- [商业化工具箱 · 基础 API 接口](https://developers.weixin.qq.com/minigame/analysis/ctb/basic.html)
- [2026 年微信小游戏广告变现激励政策](https://developers.weixin.qq.com/minigame/introduction/commercialization/guide/ad-monetization.html)
- [微信小游戏畅玩权益](https://developers.weixin.qq.com/minigame/introduction/commercialization/ad/Benefits_for_Playing.html)
- [试玩广告（广告主投放形态）](https://developers.weixin.qq.com/minigame/dev/guide/open-ability/playable/ad.html)
