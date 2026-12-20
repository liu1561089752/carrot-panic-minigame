// 微信小游戏环境与后端/流量主配置（按 miniProgram.envVersion 分环境）。
//
// - develop：允许本地 HTTP 地址与占位广告位；占位广告位不会创建真实广告实例（广告自动禁用）。
// - trial / release：必须填写真实 HTTPS 域名与真实 adunit-*；域名缺失/非法时 fail-closed
//   （configValid=false，禁用登录与联机）；广告位缺失只禁用对应广告，不阻止单机/联机。
// - 仓库内不保存任何虚构的生产域名/广告位/密钥。发布前由发布流程把真实值填入
//   PRODUCTION_SERVER_BASE_URL / PRODUCTION_AD_UNIT_IDS；留空即为未配置。

const DEVELOP_SERVER_BASE_URL = 'http://127.0.0.1:3000';
const DEVELOP_AD_UNIT_IDS = {
  REWARDED_VIDEO: 'adunit-placeholder-rewarded',
  INTERSTITIAL: 'adunit-placeholder-interstitial',
};

// 体验版/正式版真实配置（留空 = 未配置，fail-closed）。请从微信公众平台/流量主后台复制真实值。
const PRODUCTION_SERVER_BASE_URL = '';
const PRODUCTION_AD_UNIT_IDS = {
  REWARDED_VIDEO: '',
  INTERSTITIAL: '',
};

export const AD_ENV_DEVELOP = 'develop';
export const AD_ENV_TRIAL = 'trial';
export const AD_ENV_RELEASE = 'release';

// 广告策略默认值；远端 /api/config 的 adPolicy 会在此基础上覆盖。
export const DEFAULT_AD_POLICY = {
  interstitialCooldownSec: 90,
  minLevelForInterstitial: 3,
  rewardDoubleMultiplier: 2,
  dailyCheckinCoins: 100,
  dailyAdCheckinCoins: 300,
  // 每日广告次数上限与频控（客户端频控；服务端另有 intent 次数/每日限制）
  dailyRewardedLimit: 20,
  dailyInterstitialLimit: 6,
  interstitialRewardedSuppressSec: 90,
  rewardedAdCooldownSec: 3,
  // 前 2 关（1、2 关）受 minLevelForInterstitial=3 保护，不再叠加 24h 新用户硬保护。
  newUserProtectHours: 0,
};

const AD_UNIT_PATTERN = /^adunit-[A-Za-z0-9]{8,}$/;
const AD_UNIT_PLACEHOLDER_PATTERN = /placeholder|example|dummy|changeme|your[-_]?/i;
const SERVER_URL_PLACEHOLDER_PATTERN = /(placeholder|example\.(com|org|net)|your[-_.]?(domain|server|host|api)|changeme|dummy)/i;

/**
 * 读取当前运行环境：develop | trial | release；读取不到时返回 ''（按 fail-closed 处理）。
 */
export function readEnvVersion() {
  try {
    if (typeof wx !== 'undefined' && wx && typeof wx.getAccountInfoSync === 'function') {
      const info = wx.getAccountInfoSync();
      const version = info && info.miniProgram && info.miniProgram.envVersion;
      if (version === AD_ENV_DEVELOP || version === AD_ENV_TRIAL || version === AD_ENV_RELEASE) {
        return version;
      }
    }
  } catch (e) {
    // ignore: 读取失败按未知环境处理
  }
  return '';
}

/**
 * 校验后端地址。develop 允许 http://127.0.0.1 / localhost；trial/release 只接受真实 HTTPS 域名。
 */
export function validateServerBaseUrl(url, envVersion) {
  const raw = typeof url === 'string' ? url.trim() : '';
  if (!raw) return { valid: false, reason: 'SERVER_URL_EMPTY', url: '' };
  const match = /^(https?):\/\/([^/?#\s]+)(?:[/?#]\S*)?$/i.exec(raw);
  if (!match) return { valid: false, reason: 'SERVER_URL_INVALID', url: '' };
  const protocol = match[1].toLowerCase();
  const authority = match[2].toLowerCase();
  const host = authority.replace(/^\[([^\]]+)\](?::\d+)?$/, '$1').replace(/:\d+$/, '');
  if (!host) return { valid: false, reason: 'SERVER_URL_INVALID', url: '' };
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0';
  const normalized = raw.replace(/\/+$/, '');

  if (envVersion === AD_ENV_DEVELOP) {
    if (protocol === 'https' || (protocol === 'http' && isLocal)) {
      return { valid: true, reason: '', url: normalized };
    }
    return { valid: false, reason: 'SERVER_URL_INSECURE', url: '' };
  }

  // trial / release（以及未知环境）：必须是真实 HTTPS 域名
  if (protocol !== 'https') return { valid: false, reason: 'SERVER_URL_HTTPS_REQUIRED', url: '' };
  if (isLocal) return { valid: false, reason: 'SERVER_URL_LOCAL_NOT_ALLOWED', url: '' };
  if (!/^[a-z0-9.-]+$/.test(host) || host.indexOf('.') < 0) {
    return { valid: false, reason: 'SERVER_URL_HOST_INVALID', url: '' };
  }
  if (SERVER_URL_PLACEHOLDER_PATTERN.test(raw)) {
    return { valid: false, reason: 'SERVER_URL_PLACEHOLDER', url: '' };
  }
  return { valid: true, reason: '', url: normalized };
}

/**
 * 校验真实广告位 ID：adunit- 前缀 + 足够长度 + 非占位符。
 */
export function isRealAdUnitId(id) {
  return Boolean(
    typeof id === 'string' &&
    AD_UNIT_PATTERN.test(id) &&
    !AD_UNIT_PLACEHOLDER_PATTERN.test(id)
  );
}

/**
 * 解析并校验配置，返回纯数据状态对象（可测试）。
 * @param {string} envVersion develop | trial | release | ''
 * @param {{ serverBaseUrl?: string, adUnitIds?: { REWARDED_VIDEO?: string, INTERSTITIAL?: string } }} [rawOverride]
 */
export function evaluateAdConfig(envVersion, rawOverride) {
  const env = (envVersion === AD_ENV_DEVELOP || envVersion === AD_ENV_TRIAL || envVersion === AD_ENV_RELEASE)
    ? envVersion
    : '';
  const knownEnv = Boolean(env);
  const isDevelop = env === AD_ENV_DEVELOP;
  const override = rawOverride && typeof rawOverride === 'object' ? rawOverride : null;

  const rawServer = override && typeof override.serverBaseUrl === 'string'
    ? override.serverBaseUrl
    : (isDevelop ? DEVELOP_SERVER_BASE_URL : PRODUCTION_SERVER_BASE_URL);
  const rawUnits = override && override.adUnitIds && typeof override.adUnitIds === 'object'
    ? override.adUnitIds
    : (isDevelop ? DEVELOP_AD_UNIT_IDS : PRODUCTION_AD_UNIT_IDS);

  const adUnitIds = {
    REWARDED_VIDEO: typeof rawUnits.REWARDED_VIDEO === 'string' ? rawUnits.REWARDED_VIDEO.trim() : '',
    INTERSTITIAL: typeof rawUnits.INTERSTITIAL === 'string' ? rawUnits.INTERSTITIAL.trim() : '',
  };

  const issues = [];
  if (!knownEnv) issues.push('ENV_UNKNOWN');

  const serverCheck = knownEnv
    ? validateServerBaseUrl(rawServer, env)
    : { valid: false, reason: 'ENV_UNKNOWN', url: '' };
  if (knownEnv && !serverCheck.valid) issues.push(serverCheck.reason);

  const rewardedValid = isRealAdUnitId(adUnitIds.REWARDED_VIDEO);
  const interstitialValid = isRealAdUnitId(adUnitIds.INTERSTITIAL);

  if (knownEnv) {
    if (isDevelop) {
      // develop 允许占位广告位：只提示，不影响登录配置有效性
      if (!rewardedValid) issues.push('AD_UNIT_REWARDED_DEV_PLACEHOLDER');
      if (!interstitialValid) issues.push('AD_UNIT_INTERSTITIAL_DEV_PLACEHOLDER');
    } else {
      if (!rewardedValid) issues.push('AD_UNIT_REWARDED_INVALID');
      if (!interstitialValid) issues.push('AD_UNIT_INTERSTITIAL_INVALID');
    }
  }

  const serverValid = Boolean(knownEnv && serverCheck.valid);
  // 联机能力只依赖后端地址；广告位缺失只禁用对应广告，不应把玩家踢出联机/单机。
  const configValid = serverValid;
  const adsValid = Boolean(rewardedValid && interstitialValid);
  const blockingIssues = issues.filter((x) => x.indexOf('_DEV_PLACEHOLDER') < 0);

  return {
    envVersion: knownEnv ? env : 'unknown',
    isDevelop,
    configValid,
    serverValid,
    serverBaseUrl: serverValid ? serverCheck.url : '',
    adUnitIds,
    rewardedAdValid: rewardedValid,
    interstitialAdValid: interstitialValid,
    adsValid,
    // 登录与联机功能只看后端地址；有任意真实广告位即可启用对应广告。
    loginEnabled: serverValid,
    adsEnabled: Boolean(serverValid && (rewardedValid || interstitialValid)),
    issues,
    blockingIssues,
    reason: blockingIssues[0] || '',
  };
}

function loadAdConfigStatus() {
  return evaluateAdConfig(readEnvVersion());
}

// 兼容旧导出：SERVER_BASE_URL / AD_UNIT_IDS 为 live binding，refreshAdConfig() 后会同步更新。
export let AD_CONFIG_STATUS = loadAdConfigStatus();
export let SERVER_BASE_URL = AD_CONFIG_STATUS.serverBaseUrl;
export let AD_UNIT_IDS = AD_CONFIG_STATUS.adUnitIds;

/**
 * 重新根据当前 wx.getAccountInfoSync() 计算配置（测试或运行时环境变化时使用）。
 */
export function refreshAdConfig() {
  AD_CONFIG_STATUS = loadAdConfigStatus();
  SERVER_BASE_URL = AD_CONFIG_STATUS.serverBaseUrl;
  AD_UNIT_IDS = AD_CONFIG_STATUS.adUnitIds;
  return AD_CONFIG_STATUS;
}

export function getAdConfigStatus() {
  return AD_CONFIG_STATUS;
}

export function isServerConfigValid() {
  return Boolean(AD_CONFIG_STATUS && AD_CONFIG_STATUS.configValid);
}

export function isAdConfigValid() {
  return Boolean(AD_CONFIG_STATUS && AD_CONFIG_STATUS.configValid && AD_CONFIG_STATUS.adsEnabled);
}
