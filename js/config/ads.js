// 微信小游戏流量主与自建后端配置（上线前请替换为真实 adUnitId 与 HTTPS 域名）
export const SERVER_BASE_URL = 'http://127.0.0.1:3000';

export const AD_UNIT_IDS = {
  // 开通流量主后在微信公众平台复制对应广告位ID替换下方占位符
  REWARDED_VIDEO: 'adunit-placeholder-rewarded',
  INTERSTITIAL: 'adunit-placeholder-interstitial',
};

export const DEFAULT_AD_POLICY = {
  interstitialCooldownSec: 120,
  minLevelForInterstitial: 2,
  rewardDoubleMultiplier: 2,
  dailyCheckinCoins: 100,
  dailyAdCheckinCoins: 300,
};
