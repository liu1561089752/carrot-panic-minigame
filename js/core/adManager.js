import {
  AD_UNIT_IDS,
  DEFAULT_AD_POLICY,
  getAdConfigStatus,
  isRealAdUnitId,
} from '../config/ads';
import { formatNetworkError } from './network';

let instance = null;
const RETRY_DELAYS = [15000, 30000, 60000];
// 需要“展示前创建服务端 intent + SSV 透传”的奖励广告位（见 API 契约 §2）
const SSV_PLACEMENTS = {
  daily_checkin_3x: true,
  win_double_coins: true,
};
const INTERSTITIAL_CLOSE_GUARD_MS = 45000;
const REWARDED_CLOSE_GUARD_MS = 120000;
const REWARDED_LOAD_TIMEOUT_MS = 10000;
const INTERSTITIAL_LOAD_TIMEOUT_MS = 10000;

export default class AdManager {
  /**
   * @param {object} [options] 可选注入（仅用于测试/嵌入）：{ adUnitIds?, configStatus? }
   *   生产路径 main.js 不传该参数，始终读取 js/config/ads.js 的环境配置。
   */
  constructor(databus, network, audio, options) {
    if (instance) return instance;
    instance = this;

    this.databus = databus;
    this.network = network;
    this.audio = audio || null;
    this.options = options || {};
    this._adUnitIdsOverride = this.options.adUnitIds || null;
    this._configStatusOverride = this.options.configStatus || null;
    this._rewardedCloseGuardMs = Number(this.options.rewardedCloseGuardMs) > 0
      ? Number(this.options.rewardedCloseGuardMs)
      : REWARDED_CLOSE_GUARD_MS;
    this._interstitialCloseGuardMs = Number(this.options.interstitialCloseGuardMs) > 0
      ? Number(this.options.interstitialCloseGuardMs)
      : INTERSTITIAL_CLOSE_GUARD_MS;
    this._rewardedLoadTimeoutMs = Number(this.options.rewardedLoadTimeoutMs) > 0
      ? Number(this.options.rewardedLoadTimeoutMs)
      : REWARDED_LOAD_TIMEOUT_MS;
    this._interstitialLoadTimeoutMs = Number(this.options.interstitialLoadTimeoutMs) > 0
      ? Number(this.options.interstitialLoadTimeoutMs)
      : INTERSTITIAL_LOAD_TIMEOUT_MS;
    this.reconcileNotifier = typeof this.options.reconcileNotifier === 'function'
      ? this.options.reconcileNotifier
      : null;
    this.interstitialBgmPaused = false;
    this.lastInterstitialAt = 0;
    this.lastRewardedAt = 0;
    this.levelsCompletedSinceAd = 0;
    this.isShowingAd = false;
    this.intentPending = false;

    this.rewardedAd = null;
    this.interstitialAd = null;
    this.rewardedHandlers = null;
    this.interstitialHandlers = null;
    this.rewardedReady = false;
    this.interstitialReady = false;
    this.rewardedState = 'idle'; // idle | loading | ready | showing | failed
    this.interstitialState = 'idle'; // idle | loading | ready | showing | failed
    this.rewardedLoadPromise = null;
    this.interstitialLoadPromise = null;
    this.rewardedSessionId = 0;

    this.rewardedRetryCount = 0;
    this.interstitialRetryCount = 0;
    this.rewardedRetryTimer = null;
    this.interstitialRetryTimer = null;
    this.rewardedReloadTimer = null;
    this.interstitialCloseGuard = null;
    this.rewardedCloseGuard = null;

    this.initWxAds();
  }

  isRealAdUnit(id) {
    return isRealAdUnitId(id);
  }

  /** 注入对账结果通知（Main 用它同步到账 toast 与场景）；传非函数等价于清空。 */
  setReconcileNotifier(fn) {
    this.reconcileNotifier = typeof fn === 'function' ? fn : null;
  }

  getAdUnitIds() {
    return this._adUnitIdsOverride || AD_UNIT_IDS;
  }

  getConfigStatus() {
    return this._configStatusOverride || getAdConfigStatus();
  }

  isRewardedLoaded() {
    return Boolean(this.rewardedAd && this.rewardedReady && this.rewardedState === 'ready');
  }

  isRewardedAvailable() {
    return Boolean(this.isRewardedLoaded() && !this.isShowingAd && !this.intentPending);
  }

  isInterstitialAvailable() {
    return Boolean(this.interstitialAd && this.interstitialReady && this.interstitialState === 'ready');
  }

  /** 广告实例独立于后端配置：只要广告位与 wx API 可用，就应可加载。 */
  isRewardedConfigured() {
    return Boolean(
      this.rewardedAd &&
      typeof this.rewardedAd.load === 'function' &&
      typeof this.rewardedAd.show === 'function'
    );
  }

  isInterstitialConfigured() {
    return Boolean(this.interstitialAd && typeof this.interstitialAd.show === 'function');
  }

  isRewardedLoading() {
    return Boolean(this.isRewardedConfigured() && (this.rewardedState === 'loading' || this.intentPending));
  }

  /** 用于核心转化按钮：广告已配置但正在加载/失败时仍展示可点击的加载或重试态。 */
  canRetryRewarded() {
    return Boolean(
      this.isRewardedConfigured() &&
      !this.isShowingAd &&
      this.rewardedState !== 'showing' &&
      this.interstitialState !== 'showing'
    );
  }

  isRewardedDailyLimitReached() {
    const policy = this.getPolicy();
    return this.getDailyCount('rewarded') >= policy.dailyRewardedLimit;
  }

  isAnyAdShowing() {
    return Boolean(this.isShowingAd || this.interstitialState === 'showing');
  }

  pauseBgmForInterstitial() {
    if (this.interstitialBgmPaused) return;
    try {
      if (this.audio && typeof this.audio.pauseBgm === 'function') {
        this.audio.pauseBgm();
        this.interstitialBgmPaused = true;
      }
    } catch (e) {
      // audio errors must not block ad lifecycle
    }
  }

  resumeBgmAfterInterstitial() {
    if (!this.interstitialBgmPaused) return;
    this.interstitialBgmPaused = false;
    try {
      if (this.audio && typeof this.audio.resumeBgm === 'function') {
        this.audio.resumeBgm();
      }
    } catch (e) {
      // ignore audio resume failure
    }
  }

  /** UI 入口统一判断：有真实广告位、可点击且未达当日激励上限。 */
  canOfferRewarded() {
    return Boolean(this.canRetryRewarded() && !this.isRewardedDailyLimitReached());
  }

  /** 高转化节点调用：重置 3 次失败后的放弃状态并重新拉取激励视频。 */
  kickRewardedLoad() {
    if (!this.isRewardedConfigured()) return false;
    if (this.isShowingAd || this.rewardedState === 'showing' || this.intentPending) return false;
    if (this.rewardedState === 'ready' || this.rewardedState === 'loading') return false;
    this.clearRetryTimer('rewarded');
    this.rewardedRetryCount = 0;
    this.loadRewarded();
    return true;
  }

  canUseServerVerification() {
    return Boolean(this.rewardedAd && typeof this.rewardedAd.setServerSideVerificationData === 'function');
  }

  notifyToast(title) {
    try {
      if (typeof wx !== 'undefined' && wx && wx.showToast) {
        wx.showToast({ title: String(title || '').slice(0, 60), icon: 'none', duration: 1800 });
      }
    } catch (e) {
      // ignore
    }
  }

  reportTelemetry(placement, outcome) {
    if (!this.network || !this.network.reportAdEvent) return;
    try {
      const openId = this.databus ? this.databus.save.openId : '';
      this.network.reportAdEvent(openId, placement, outcome);
    } catch (e) {
      // 遥测失败不影响广告流程
    }
  }

  registerPendingAdIntent(placement, intentId, intentRes, winToken) {
    if (!intentId || !this.databus || typeof this.databus.addPendingAdIntent !== 'function') return;
    const isDouble = placement === 'win_double_coins';
    this.databus.addPendingAdIntent({
      type: isDouble ? 'double' : 'checkin',
      placement,
      intentId,
      winToken: isDouble ? (winToken || '') : '',
      requestId: intentRes && typeof intentRes.requestId === 'string' ? intentRes.requestId : '',
      createdAt: Date.now(),
      expiresAt: intentRes && Number(intentRes.expiresAt) ? Number(intentRes.expiresAt) : 0,
    });
  }

  discardPendingAdIntent(intentId, reason) {
    if (!intentId) return;
    if (this.databus && typeof this.databus.removePendingAdIntent === 'function') {
      this.databus.removePendingAdIntent(intentId);
    }
    if (this.network && typeof this.network.cancelAdIntent === 'function') {
      Promise.resolve(this.network.cancelAdIntent(intentId, reason || 'user_cancel')).catch(() => {});
    }
  }

  getPolicy() {
    const remote = (this.network && this.network.remotePolicy) || {};
    const merged = Object.assign({}, DEFAULT_AD_POLICY, remote);
    const num = (v, fallback, min, max) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return fallback;
      return Math.max(min, Math.min(max, n));
    };
    return {
      interstitialCooldownSec: num(merged.interstitialCooldownSec, DEFAULT_AD_POLICY.interstitialCooldownSec, 0, 86400),
      minLevelForInterstitial: num(merged.minLevelForInterstitial, DEFAULT_AD_POLICY.minLevelForInterstitial, 1, 999),
      dailyRewardedLimit: num(merged.dailyRewardedLimit, DEFAULT_AD_POLICY.dailyRewardedLimit, 0, 100),
      dailyInterstitialLimit: num(merged.dailyInterstitialLimit, DEFAULT_AD_POLICY.dailyInterstitialLimit, 0, 100),
      interstitialRewardedSuppressSec: num(merged.interstitialRewardedSuppressSec, DEFAULT_AD_POLICY.interstitialRewardedSuppressSec, 0, 86400),
      rewardedAdCooldownSec: num(merged.rewardedAdCooldownSec, DEFAULT_AD_POLICY.rewardedAdCooldownSec, 0, 600),
      newUserProtectHours: num(merged.newUserProtectHours, DEFAULT_AD_POLICY.newUserProtectHours, 0, 720),
    };
  }

  // 每日广告计数：优先落到 DataBus（按本地日期滚动），否则内存兜底
  getDailyCount(kind) {
    if (this.databus && typeof this.databus.getAdDailyCount === 'function') {
      return this.databus.getAdDailyCount(kind);
    }
    if (!this._localAdDaily) this._localAdDaily = { date: '', rewarded: 0, interstitial: 0 };
    if (this._localAdDaily.date !== this.todayKey()) {
      this._localAdDaily = { date: this.todayKey(), rewarded: 0, interstitial: 0 };
    }
    return this._localAdDaily[kind] || 0;
  }

  bumpDailyCount(kind) {
    if (this.databus && typeof this.databus.bumpAdDailyCount === 'function') {
      this.databus.bumpAdDailyCount(kind);
      return;
    }
    if (!this._localAdDaily) this._localAdDaily = { date: '', rewarded: 0, interstitial: 0 };
    if (this._localAdDaily.date !== this.todayKey()) {
      this._localAdDaily = { date: this.todayKey(), rewarded: 0, interstitial: 0 };
    }
    this._localAdDaily[kind] = (this._localAdDaily[kind] || 0) + 1;
  }

  todayKey() {
    const d = new Date(Date.now() + 8 * 3600 * 1000);
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    return `${d.getUTCFullYear()}-${m < 10 ? `0${m}` : m}-${day < 10 ? `0${day}` : day}`;
  }

  clearRetryTimer(kind) {
    if (kind === 'rewarded' && this.rewardedRetryTimer) {
      clearTimeout(this.rewardedRetryTimer);
      this.rewardedRetryTimer = null;
    } else if (kind === 'interstitial' && this.interstitialRetryTimer) {
      clearTimeout(this.interstitialRetryTimer);
      this.interstitialRetryTimer = null;
    }
  }

  clearInterstitialCloseGuard() {
    if (this.interstitialCloseGuard) {
      clearTimeout(this.interstitialCloseGuard);
      this.interstitialCloseGuard = null;
    }
  }

  clearRewardedCloseGuard() {
    if (this.rewardedCloseGuard) {
      clearTimeout(this.rewardedCloseGuard);
      this.rewardedCloseGuard = null;
    }
  }

  scheduleRewardedReload(delayMs) {
    if (this.rewardedReloadTimer) {
      clearTimeout(this.rewardedReloadTimer);
      this.rewardedReloadTimer = null;
    }
    this.rewardedReloadTimer = setTimeout(() => {
      this.rewardedReloadTimer = null;
      this.loadRewarded();
    }, delayMs || 350);
  }

  /** CLOSE_TIMEOUT 后不取消 intent，转为向后端对账；结果交给 notifier，失败/缺失时静默。 */
  triggerPendingAdReconcile() {
    if (!this.network || typeof this.network.reconcilePendingAdIntents !== 'function') return;
    let pending = null;
    try {
      pending = this.network.reconcilePendingAdIntents(this.databus);
    } catch (e) {
      return;
    }
    Promise.resolve(pending).then((result) => {
      if (typeof this.reconcileNotifier !== 'function') return;
      try {
        this.reconcileNotifier(result);
      } catch (e) {
        // notifier 异常不影响广告 UI
      }
    }).catch(() => {});
  }

  /** 带超时的原始 load：成功/失败/超时都 resolve 布尔值，且 load 提前 settle 时清理定时器。 */
  loadRawAdWithTimeout(ad, timeoutMs) {
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        resolve(ok);
      };
      timer = setTimeout(() => finish(false), timeoutMs);
      try {
        Promise.resolve()
          .then(() => ad.load())
          .then(() => finish(true), () => finish(false));
      } catch (e) {
        finish(false);
      }
    });
  }

  loadRewarded() {
    const ad = this.rewardedAd;
    if (!ad || !ad.load) return Promise.resolve(false);
    if (this.isShowingAd || this.intentPending || this.rewardedState === 'showing' || this.rewardedState === 'loading') {
      return this.rewardedLoadPromise || Promise.resolve(false);
    }
    if (this.rewardedReady && this.rewardedState === 'ready') return Promise.resolve(true);

    this.rewardedState = 'loading';
    this.rewardedLoadPromise = this.loadRawAdWithTimeout(ad, this._rewardedLoadTimeoutMs)
      .then((ok) => {
        this.rewardedLoadPromise = null;
        if (this.rewardedAd !== ad) return false;
        if (ok) {
          if (this.rewardedState !== 'showing') {
            this.rewardedReady = true;
            this.rewardedState = 'ready';
          }
          this.rewardedRetryCount = 0;
          this.clearRetryTimer('rewarded');
          return true;
        }
        if (this.rewardedState !== 'showing') {
          this.rewardedReady = false;
          this.rewardedState = 'failed';
        }
        this.scheduleRewardedRetry();
        return false;
      })
      .catch(() => {
        this.rewardedLoadPromise = null;
        if (this.rewardedAd !== ad) return false;
        if (this.rewardedState !== 'showing') {
          this.rewardedReady = false;
          this.rewardedState = 'failed';
        }
        this.scheduleRewardedRetry();
        return false;
      });
    return this.rewardedLoadPromise;
  }

  loadInterstitial() {
    const iad = this.interstitialAd;
    if (!iad || !iad.load) return Promise.resolve(false);
    if (this.interstitialState === 'showing' || this.interstitialState === 'loading') {
      return this.interstitialLoadPromise || Promise.resolve(false);
    }
    if (this.interstitialReady && this.interstitialState === 'ready') return Promise.resolve(true);

    this.interstitialState = 'loading';
    this.interstitialLoadPromise = this.loadRawAdWithTimeout(iad, this._interstitialLoadTimeoutMs)
      .then((ok) => {
        this.interstitialLoadPromise = null;
        if (this.interstitialAd !== iad) return false;
        if (ok) {
          this.interstitialReady = true;
          if (this.interstitialState !== 'showing') this.interstitialState = 'ready';
          this.interstitialRetryCount = 0;
          this.clearRetryTimer('interstitial');
          this.reportTelemetry('post_level_interstitial', 'load_success');
          return true;
        }
        this.interstitialReady = false;
        if (this.interstitialState !== 'showing') this.interstitialState = 'failed';
        this.reportTelemetry('post_level_interstitial', 'load_error');
        this.scheduleInterstitialRetry();
        return false;
      })
      .catch(() => {
        this.interstitialLoadPromise = null;
        if (this.interstitialAd !== iad) return false;
        this.interstitialReady = false;
        if (this.interstitialState !== 'showing') this.interstitialState = 'failed';
        this.reportTelemetry('post_level_interstitial', 'load_error');
        this.scheduleInterstitialRetry();
        return false;
      });
    return this.interstitialLoadPromise;
  }

  scheduleRewardedRetry() {
    if (!this.rewardedAd || this.rewardedRetryTimer) return;
    if (this.rewardedRetryCount >= RETRY_DELAYS.length) return;
    const delay = RETRY_DELAYS[this.rewardedRetryCount];
    this.rewardedRetryCount += 1;
    this.rewardedRetryTimer = setTimeout(() => {
      this.rewardedRetryTimer = null;
      if (this.rewardedAd && !this.rewardedReady && !this.isShowingAd && !this.intentPending) {
        this.loadRewarded();
      }
    }, delay);
  }

  scheduleInterstitialRetry() {
    if (!this.interstitialAd || this.interstitialRetryTimer) return;
    if (this.interstitialRetryCount >= RETRY_DELAYS.length) return;
    const delay = RETRY_DELAYS[this.interstitialRetryCount];
    this.interstitialRetryCount += 1;
    this.interstitialRetryTimer = setTimeout(() => {
      this.interstitialRetryTimer = null;
      if (this.interstitialAd && !this.interstitialReady && this.interstitialState !== 'showing') {
        this.loadInterstitial();
      }
    }, delay);
  }

  initWxAds() {
    try {
      // 激励视频实例只依赖真实广告位与 wx API，不再因后端地址/SSV 未配置而一刀切禁用。
      const units = this.getAdUnitIds();

      if (
        this.isRealAdUnit(units.REWARDED_VIDEO) &&
        typeof wx !== 'undefined' && wx && wx.createRewardedVideoAd
      ) {
        const ad = wx.createRewardedVideoAd({ adUnitId: units.REWARDED_VIDEO });
        this.rewardedAd = ad;
        const handlers = {
          onLoad: () => {
            if (this.rewardedAd !== ad) return;
            this.rewardedReady = true;
            if (this.rewardedState !== 'showing') {
              this.rewardedState = 'ready';
            }
            this.rewardedRetryCount = 0;
            this.clearRetryTimer('rewarded');
          },
          onError: () => {
            if (this.rewardedAd !== ad) return;
            this.rewardedReady = false;
            if (this.rewardedState !== 'showing') {
              this.rewardedState = 'failed';
            }
            this.scheduleRewardedRetry();
          },
        };
        this.rewardedHandlers = handlers;
        if (ad.onLoad) ad.onLoad(handlers.onLoad);
        if (ad.onError) ad.onError(handlers.onError);
        this.loadRewarded();
      }

      this.createInterstitialInstance();
    } catch (e) {
      this.rewardedAd = null;
      this.interstitialAd = null;
      this.rewardedReady = false;
      this.interstitialReady = false;
      this.rewardedState = 'failed';
      this.interstitialState = 'failed';
    }
  }

  /**
   * 插屏广告实例保持单例：只创建一次并绑定一套监听器，关闭后在同一实例上重新 load，
   * 避免反复 createInterstitialAd 造成实例/监听泄漏。
   */
  createInterstitialInstance() {
    if (this.interstitialAd) {
      if (
        !this.interstitialReady &&
        this.interstitialState !== 'showing' &&
        this.interstitialState !== 'loading'
      ) {
        this.loadInterstitial();
      }
      return;
    }
    try {
      this.clearRetryTimer('interstitial');
      this.clearInterstitialCloseGuard();
      this.interstitialReady = false;
      this.interstitialLoadPromise = null;
      const units = this.getAdUnitIds();
      if (
        !this.isRealAdUnit(units.INTERSTITIAL) ||
        typeof wx === 'undefined' || !wx || !wx.createInterstitialAd
      ) {
        this.interstitialAd = null;
        this.interstitialHandlers = null;
        this.interstitialState = 'idle';
        return;
      }

      const iad = wx.createInterstitialAd({ adUnitId: units.INTERSTITIAL });
      this.interstitialAd = iad;
      this.interstitialState = 'idle';
      const handlers = {
        onLoad: () => {
          if (this.interstitialAd !== iad) return;
          this.interstitialReady = true;
          if (this.interstitialState !== 'showing') {
            this.interstitialState = 'ready';
          }
          this.interstitialRetryCount = 0;
          this.clearRetryTimer('interstitial');
        },
        onError: () => {
          if (this.interstitialAd !== iad) return;
          if (this.interstitialState === 'showing') {
            // 展示中报错：不打断 showing（关闭回调/close-guard 仍负责收尾），只标记未就绪。
            this.interstitialReady = false;
            this.reportTelemetry('post_level_interstitial', 'error_while_showing');
            return;
          }
          this.interstitialReady = false;
          this.interstitialState = 'failed';
          this.reportTelemetry('post_level_interstitial', 'load_error');
          this.scheduleInterstitialRetry();
        },
        onClose: () => {
          if (this.interstitialAd !== iad) return;
          this.clearInterstitialCloseGuard();
          this.resumeBgmAfterInterstitial();
          this.interstitialReady = false;
          if (this.interstitialState === 'showing' || this.interstitialState === 'ready') {
            this.interstitialState = 'idle';
          }
          this.interstitialRetryCount = 0;
          this.reportTelemetry('post_level_interstitial', 'close');
          // 同一实例重新拉取下一个插屏，不重复创建实例
          this.loadInterstitial();
        },
      };
      this.interstitialHandlers = handlers;
      if (iad.onLoad) iad.onLoad(handlers.onLoad);
      if (iad.onError) iad.onError(handlers.onError);
      if (iad.onClose) iad.onClose(handlers.onClose);
      this.loadInterstitial();
    } catch (e) {
      this.interstitialAd = null;
      this.interstitialHandlers = null;
      this.interstitialReady = false;
      this.interstitialState = 'failed';
    }
  }

  onForeground() {
    this.clearInterstitialCloseGuard();
    if (this.interstitialState === 'showing') {
      this.interstitialReady = false;
      this.interstitialState = 'idle';
      this.resumeBgmAfterInterstitial();
    }
    if (this.rewardedAd && !this.rewardedReady && !this.isShowingAd && !this.intentPending) {
      this.loadRewarded();
    }
    if (
      this.interstitialAd &&
      !this.interstitialReady &&
      this.interstitialState !== 'showing'
    ) {
      this.loadInterstitial();
    }
  }

  /**
   * 播放激励视频广告（状态机 + 防重入）。
   * - 仅 daily_checkin_3x / win_double_coins 需要展示前 intent 预检与 SSV 透传；
   *   intent 失败、能力缺失或 setServerSideVerificationData 失败都会取消展示。
   * - 广告完播只回调 onReward({ adIntentId, placement }) 通知调用方走服务端领奖；
   *   AdManager 本身不发放任何奖励/货币。
   */
  showRewarded(placement, onReward, onCancel, options) {
    const showOptions = options && typeof options === 'object' ? options : {};
    const cancel = (reason, extra) => {
      if (!onCancel) return;
      try {
        onCancel(reason, extra);
      } catch (e) {
        // 调用方回调异常不影响广告状态机
      }
    };

    if (this.isShowingAd || this.rewardedState === 'showing' || this.intentPending || this.interstitialState === 'showing') {
      cancel('BUSY');
      return;
    }

    const policy = this.getPolicy();
    if (this.isRewardedDailyLimitReached()) {
      this.notifyToast('今日激励视频次数已用完，明天再来吧');
      cancel('DAILY_LIMIT');
      return;
    }
    if (this.lastRewardedAt && Date.now() - this.lastRewardedAt < policy.rewardedAdCooldownSec * 1000) {
      this.notifyToast('广告操作过于频繁，请稍后再试');
      cancel('COOLDOWN');
      return;
    }

    const needsIntent = Boolean(SSV_PLACEMENTS[placement]);
    if (needsIntent) {
      if (!this.canUseServerVerification()) {
        this.notifyToast('当前微信版本不支持广告服务端验证，请升级微信后重试');
        cancel('SSV_UNSUPPORTED');
        return;
      }
      const cfg = this.getConfigStatus();
      const serverOk = Boolean(cfg && cfg.serverValid);
      const sessionOk = Boolean(
        this.network &&
        typeof this.network.isOnlineSession === 'function' &&
        this.network.isOnlineSession()
      );
      if (!serverOk || !sessionOk) {
        this.notifyToast('需连接服务器并登录后才能领取该广告奖励');
        cancel('SERVER_REQUIRED');
        return;
      }
    }

    if (!this.isRewardedAvailable()) {
      if (!this.isRewardedConfigured()) {
        this.notifyToast('广告还没准备好，请稍后再试');
        cancel('NOT_READY');
        return;
      }
      // 广告已配置但正在加载/3 次失败后处于 failed：本次点击先重试加载，成功后自动继续展示。
      this.clearRetryTimer('rewarded');
      this.rewardedRetryCount = 0;
      // Start load before taking the guard, because loadRewarded() itself refuses intentPending=true.
      const loadingPromise = this.loadRewarded();
      this.intentPending = true;
      Promise.resolve(loadingPromise).then((ok) => {
        this.intentPending = false;
        if (!ok) {
          this.notifyToast('广告加载失败，请稍后重试');
          cancel('LOAD_FAIL');
          return;
        }
        this.showRewarded(placement, onReward, onCancel, options);
      }).catch(() => {
        this.intentPending = false;
        this.notifyToast('广告加载失败，请稍后重试');
        cancel('LOAD_FAIL');
      });
      return;
    }

    const sessionId = ++this.rewardedSessionId;
    this.isShowingAd = true;
    this.intentPending = needsIntent;

    const intentPromise = needsIntent
      ? Promise.resolve().then(() => {
        if (!this.network || typeof this.network.createAdIntent !== 'function') {
          return { ok: false, code: 'INTENT_UNSUPPORTED', error: '当前网络模块不支持广告奖励校验' };
        }
        return this.network.createAdIntent(this.databus, placement, showOptions.winToken);
      })
      : Promise.resolve(null);

    let createdIntentId = '';
    Promise.resolve(intentPromise).then((intentRes) => {
      if (sessionId !== this.rewardedSessionId) return;
      this.intentPending = false;

      let intentId = '';
      if (needsIntent) {
        intentId = (intentRes && intentRes.ok && typeof intentRes.intentId === 'string')
          ? intentRes.intentId
          : '';
        if (!intentId) {
          this.isShowingAd = false;
          this.notifyToast(formatNetworkError(intentRes, '广告奖励校验失败，请稍后再试'));
          cancel('INTENT_FAILED', intentRes || {});
          return;
        }
        createdIntentId = intentId;
        this.registerPendingAdIntent(placement, intentId, intentRes, showOptions.winToken);
      }

      if (this.rewardedState === 'showing') {
        this.isShowingAd = false;
        if (intentId) this.discardPendingAdIntent(intentId, 'preflight_fail');
        cancel('BUSY');
        return;
      }
      if (!this.isRewardedLoaded()) {
        this.isShowingAd = false;
        if (intentId) this.discardPendingAdIntent(intentId, 'load_fail');
        this.notifyToast('广告还没准备好，请稍后再试');
        cancel('NOT_READY');
        return;
      }

      let payload = { placement, adIntentId: intentId };
      let ssvData = {
        userId: (this.databus && this.databus.save && this.databus.save.openId) || '',
        rewardItem: placement,
        rewardAmount: 0,
        customData: '',
      };

      if (needsIntent) {
        ssvData = {
          userId: (this.databus && this.databus.save && this.databus.save.openId) || '',
          rewardItem: placement,
          rewardAmount: 1,
          customData: intentId,
        };
      }

      // 必须在 show() 之前调用 setServerSideVerificationData。
      // 非 SSV 广告位在支持该能力时写入空 customData，避免复用上一个 intent 触发误回调。
      const hasSsvApi = typeof this.rewardedAd.setServerSideVerificationData === 'function';
      if (hasSsvApi) {
        try {
          this.rewardedAd.setServerSideVerificationData(ssvData);
        } catch (e) {
          if (needsIntent) {
            this.isShowingAd = false;
            this.discardPendingAdIntent(intentId, 'preflight_fail');
            this.notifyToast('广告服务端验证设置失败，已取消');
            cancel('SSV_SETUP_FAILED', payload);
            return;
          }
        }
      } else if (needsIntent) {
        this.isShowingAd = false;
        this.discardPendingAdIntent(intentId, 'preflight_fail');
        this.notifyToast('当前微信版本不支持广告服务端验证，请升级微信后重试');
        cancel('SSV_UNSUPPORTED');
        return;
      }

      this.startRewardedShow(sessionId, placement, payload, onReward, onCancel);
    }).catch(() => {
      if (sessionId !== this.rewardedSessionId) return;
      this.intentPending = false;
      this.isShowingAd = false;
      if (createdIntentId) this.discardPendingAdIntent(createdIntentId, 'preflight_fail');
      this.notifyToast('广告奖励校验失败，请稍后再试');
      cancel('INTENT_FAILED');
    });
  }

  startRewardedShow(sessionId, placement, payload, onReward, onCancel) {
    const ad = this.rewardedAd;
    let settled = false;
    this.rewardedState = 'showing';
    if (this.audio) this.audio.pauseBgm();

    const cleanupCloseListener = () => {
      if (ad && ad.offClose) {
        try {
          ad.offClose(onCloseHandler);
        } catch (e) {
          // ignore
        }
      }
    };

    const finishCancel = (reason, outcome) => {
      if (settled || sessionId !== this.rewardedSessionId) return;
      settled = true;
      cleanupCloseListener();
      this.clearRewardedCloseGuard();
      this.isShowingAd = false;
      this.intentPending = false;
      this.rewardedReady = false;
      this.rewardedState = outcome === 'load_fail' ? 'failed' : 'idle';
      if (this.audio) this.audio.resumeBgm();
      this.reportTelemetry(placement, outcome || 'skipped');
      if (outcome === 'load_fail') {
        this.scheduleRewardedRetry();
      } else {
        this.scheduleRewardedReload(350);
      }
      const closeTimeout = reason === 'CLOSE_TIMEOUT';
      if (payload.adIntentId && !closeTimeout) {
        const cancelReason = outcome === 'load_fail'
          ? 'load_fail'
          : 'user_skipped';
        this.discardPendingAdIntent(payload.adIntentId, cancelReason);
      }
      if (onCancel) onCancel(reason || 'SKIPPED');
      // 关闭确认超时不代表用户放弃：保留本地 pending intent，交给后端对账/SSV 结果。
      if (closeTimeout) this.triggerPendingAdReconcile();
    };

    const finishSuccess = () => {
      if (settled || sessionId !== this.rewardedSessionId) return;
      settled = true;
      cleanupCloseListener();
      this.clearRewardedCloseGuard();
      this.isShowingAd = false;
      this.intentPending = false;
      this.rewardedReady = false;
      this.rewardedState = 'idle';
      this.lastRewardedAt = Date.now();
      this.bumpDailyCount('rewarded');
      if (this.audio) this.audio.resumeBgm();
      if (this.databus && this.databus.save) {
        this.databus.save.totalAdsWatched = (this.databus.save.totalAdsWatched || 0) + 1;
        if (this.databus.persist) this.databus.persist();
      }
      this.reportTelemetry(placement, 'rewarded');
      this.scheduleRewardedReload(350);
      // 只通知“广告已完播”，奖励由调用方携带 adIntentId 向服务端申请，并以服务端确认为准
      if (onReward) {
        onReward({
          adIntentId: payload.adIntentId || '',
          placement: payload.placement || placement,
        });
      }
    };

    const onCloseHandler = (res) => {
      if (settled || sessionId !== this.rewardedSessionId) return;
      if (res && res.isEnded === true) {
        finishSuccess();
      } else {
        finishCancel('SKIPPED', 'skipped');
      }
    };

    if (ad.onClose) ad.onClose(onCloseHandler);

    const applySsvAgain = () => {
      if (typeof ad.setServerSideVerificationData !== 'function') return;
      if (payload.adIntentId) {
        ad.setServerSideVerificationData({
          userId: (this.databus && this.databus.save && this.databus.save.openId) || '',
          rewardItem: payload.placement || placement,
          rewardAmount: 1,
          customData: payload.adIntentId,
        });
      } else {
        ad.setServerSideVerificationData({
          userId: (this.databus && this.databus.save && this.databus.save.openId) || '',
          rewardItem: payload.placement || placement,
          rewardAmount: 0,
          customData: '',
        });
      }
    };

    const showOnce = () => {
      try {
        return Promise.resolve(ad.show());
      } catch (e) {
        return Promise.reject(e);
      }
    };

    const armCloseGuard = () => {
      if (settled || sessionId !== this.rewardedSessionId) return;
      this.clearRewardedCloseGuard();
      this.rewardedCloseGuard = setTimeout(() => {
        if (settled || sessionId !== this.rewardedSessionId) return;
        this.notifyToast('广告关闭状态未确认，已恢复');
        finishCancel('CLOSE_TIMEOUT', 'skipped');
      }, this._rewardedCloseGuardMs);
    };

    // Arm before show(): some platform versions may leave show() pending forever.
    armCloseGuard();
    showOnce().then(armCloseGuard).catch(() => {
      if (settled || sessionId !== this.rewardedSessionId) return undefined;
      this.rewardedReady = false;
      return this.loadRawAdWithTimeout(ad, this._rewardedLoadTimeoutMs)
        .then((ok) => {
          if (settled || sessionId !== this.rewardedSessionId) return undefined;
          if (!ok) throw new Error('rewarded load failed or timed out');
          this.rewardedReady = true;
          applySsvAgain();
          return ad.show().then(armCloseGuard);
        })
        .catch(() => {
          if (settled || sessionId !== this.rewardedSessionId) return undefined;
          this.notifyToast('广告加载失败，请稍后重试');
          finishCancel('LOAD_FAIL', 'load_fail');
          return undefined;
        });
    });
  }

  /**
   * 关卡胜利后的温和插屏策略：仅 show() 成功才刷新冷却与计数；
   * 受 每日上限 / 冷却 / 最少关卡 / 激励广告后抑制 约束，关闭后在同一实例重新加载。
   */
  maybeShowInterstitial(levelId) {
    if (this.isShowingAd || this.intentPending) return;
    if (this.interstitialState === 'showing') return;
    if (!this.isInterstitialAvailable()) return;

    this.levelsCompletedSinceAd += 1;
    const policy = this.getPolicy();
    if (Number(levelId) < policy.minLevelForInterstitial) return;
    if (this.levelsCompletedSinceAd < 2) return;

    const now = Date.now();
    if (now - this.lastRewardedAt < policy.interstitialRewardedSuppressSec * 1000) return;
    if (now - this.lastInterstitialAt < policy.interstitialCooldownSec * 1000) return;
    const createdAt = Number(this.databus && this.databus.save && this.databus.save.createdAt) || 0;
    if (createdAt > 0 && policy.newUserProtectHours > 0 &&
      now - createdAt < policy.newUserProtectHours * 3600 * 1000) return;
    if (this.getDailyCount('interstitial') >= policy.dailyInterstitialLimit) return;

    const iad = this.interstitialAd;
    if (!iad || typeof iad.show !== 'function') return;
    this.pauseBgmForInterstitial();
    this.interstitialReady = false;
    this.interstitialState = 'showing';
    this.reportTelemetry('post_level_interstitial', 'request_attempt');

    const armCloseGuard = () => {
      this.clearInterstitialCloseGuard();
      this.interstitialCloseGuard = setTimeout(() => {
        this.interstitialCloseGuard = null;
        if (this.interstitialState === 'showing') {
          this.resumeBgmAfterInterstitial();
          this.interstitialReady = false;
          this.interstitialState = 'idle';
          this.loadInterstitial();
        }
      }, this._interstitialCloseGuardMs);
    };
    // Arm before show(): if the platform never settles show(), BGM/state must still recover.
    armCloseGuard();

    Promise.resolve()
      .then(() => iad.show())
      .then(() => {
        if (this.interstitialState !== 'showing') return;
        this.lastInterstitialAt = Date.now();
        this.levelsCompletedSinceAd = 0;
        this.bumpDailyCount('interstitial');
        this.reportTelemetry('post_level_interstitial', 'show_call_success');
        armCloseGuard();
      })
      .catch(() => {
        if (this.interstitialState !== 'showing') return;
        this.clearInterstitialCloseGuard();
        this.resumeBgmAfterInterstitial();
        this.interstitialReady = false;
        this.interstitialState = 'failed';
        this.reportTelemetry('post_level_interstitial', 'show_error');
        this.loadInterstitial();
      });
  }
}
