import { AD_UNIT_IDS } from '../config/ads';

let instance = null;
const RETRY_DELAYS = [15000, 30000, 60000];

export default class AdManager {
  constructor(databus, network, audio) {
    if (instance) return instance;
    instance = this;

    this.databus = databus;
    this.network = network;
    this.audio = audio || null;
    this.lastInterstitialAt = 0;
    this.lastRewardedAt = 0;
    this.levelsCompletedSinceAd = 0;
    this.isShowingAd = false;

    this.rewardedAd = null;
    this.interstitialAd = null;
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

    this.initWxAds();
  }

  isRealAdUnit(id) {
    return Boolean(
      typeof id === 'string' &&
      id.indexOf('adunit-') === 0 &&
      id.indexOf('placeholder') < 0 &&
      id.length >= 12
    );
  }

  isRewardedAvailable() {
    return Boolean(this.rewardedAd && this.rewardedReady && this.rewardedState === 'ready');
  }

  isInterstitialAvailable() {
    return Boolean(this.interstitialAd && this.interstitialReady && this.interstitialState === 'ready');
  }

  reportTelemetry(placement, outcome) {
    if (!this.network || !this.network.reportAdEvent) return;
    const openId = this.databus ? this.databus.save.openId : '';
    this.network.reportAdEvent(openId, placement, outcome);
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

  loadRewarded() {
    if (!this.rewardedAd || !this.rewardedAd.load) return Promise.resolve(false);
    if (this.isShowingAd || this.rewardedState === 'showing') return Promise.resolve(false);
    if (this.rewardedReady && this.rewardedState === 'ready') return Promise.resolve(true);
    if (this.rewardedLoadPromise) return this.rewardedLoadPromise;

    this.rewardedState = 'loading';
    this.rewardedLoadPromise = Promise.resolve()
      .then(() => this.rewardedAd.load())
      .then(() => {
        this.rewardedLoadPromise = null;
        if (this.rewardedState !== 'showing') {
          this.rewardedReady = true;
          this.rewardedState = 'ready';
        }
        this.rewardedRetryCount = 0;
        this.clearRetryTimer('rewarded');
        return true;
      })
      .catch(() => {
        this.rewardedLoadPromise = null;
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
    if (!this.interstitialAd || !this.interstitialAd.load) return Promise.resolve(false);
    if (this.interstitialState === 'showing') return Promise.resolve(false);
    if (this.interstitialReady && this.interstitialState === 'ready') return Promise.resolve(true);
    if (this.interstitialLoadPromise) return this.interstitialLoadPromise;

    this.interstitialState = 'loading';
    this.interstitialLoadPromise = Promise.resolve()
      .then(() => this.interstitialAd.load())
      .then(() => {
        this.interstitialLoadPromise = null;
        this.interstitialReady = true;
        this.interstitialState = 'ready';
        this.interstitialRetryCount = 0;
        this.clearRetryTimer('interstitial');
        this.reportTelemetry('post_level_interstitial', 'load_success');
        return true;
      })
      .catch(() => {
        this.interstitialLoadPromise = null;
        this.interstitialReady = false;
        this.interstitialState = 'failed';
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
      if (this.rewardedAd && !this.rewardedReady && !this.isShowingAd) {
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
      if (
        this.isRealAdUnit(AD_UNIT_IDS.REWARDED_VIDEO) &&
        typeof wx !== 'undefined' &&
        wx.createRewardedVideoAd
      ) {
        const ad = wx.createRewardedVideoAd({ adUnitId: AD_UNIT_IDS.REWARDED_VIDEO });
        this.rewardedAd = ad;
        if (ad.onLoad) {
          ad.onLoad(() => {
            this.rewardedReady = true;
            if (this.rewardedState !== 'showing') {
              this.rewardedState = 'ready';
            }
            this.rewardedRetryCount = 0;
            this.clearRetryTimer('rewarded');
          });
        }
        if (ad.onError) {
          ad.onError(() => {
            this.rewardedReady = false;
            if (this.rewardedState !== 'showing') {
              this.rewardedState = 'failed';
            }
            this.scheduleRewardedRetry();
          });
        }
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

  createInterstitialInstance() {
    try {
      this.clearRetryTimer('interstitial');
      this.interstitialReady = false;
      this.interstitialLoadPromise = null;
      if (
        !this.isRealAdUnit(AD_UNIT_IDS.INTERSTITIAL) ||
        typeof wx === 'undefined' ||
        !wx.createInterstitialAd
      ) {
        this.interstitialAd = null;
        this.interstitialState = 'idle';
        return;
      }

      if (this.interstitialAd && this.interstitialAd.destroy) {
        try {
          this.interstitialAd.destroy();
        } catch (e) {
          // ignore
        }
      }

      const iad = wx.createInterstitialAd({ adUnitId: AD_UNIT_IDS.INTERSTITIAL });
      this.interstitialAd = iad;
      this.interstitialState = 'idle';
      if (iad.onLoad) {
        iad.onLoad(() => {
          this.interstitialReady = true;
          if (this.interstitialState !== 'showing') {
            this.interstitialState = 'ready';
          }
          this.interstitialRetryCount = 0;
          this.clearRetryTimer('interstitial');
        });
      }
      if (iad.onError) {
        iad.onError(() => {
          this.interstitialReady = false;
          if (this.interstitialState !== 'showing') {
            this.interstitialState = 'failed';
          }
          this.reportTelemetry('post_level_interstitial', 'load_error');
          this.scheduleInterstitialRetry();
        });
      }
      if (iad.onClose) {
        const onIntClose = () => {
          if (iad.offClose) iad.offClose(onIntClose);
          this.interstitialState = 'idle';
          this.interstitialRetryCount = 0;
          this.reportTelemetry('post_level_interstitial', 'close');
          this.createInterstitialInstance();
        };
        iad.onClose(onIntClose);
      }
      this.loadInterstitial();
    } catch (e) {
      this.interstitialAd = null;
      this.interstitialReady = false;
      this.interstitialState = 'failed';
    }
  }

  onForeground() {
    if (this.rewardedAd && !this.rewardedReady && !this.isShowingAd) {
      this.loadRewarded();
    }
    if (this.interstitialAd && !this.interstitialReady && this.interstitialState !== 'showing') {
      this.loadInterstitial();
    }
  }

  /**
   * 播放激励视频广告：严格校验 res && res.isEnded === true，且防重入与状态机互斥
   */
  showRewarded(placement, onReward, onCancel) {
    if (this.isShowingAd || this.rewardedState === 'showing') {
      if (onCancel) onCancel('BUSY');
      return;
    }
    if (!this.isRewardedAvailable()) {
      if (onCancel) onCancel('NOT_READY');
      return;
    }

    const sessionId = ++this.rewardedSessionId;
    let settled = false;
    this.isShowingAd = true;
    this.rewardedState = 'showing';
    if (this.audio) this.audio.pauseBgm();

    const finishCancel = (reason, outcome) => {
      if (settled || sessionId !== this.rewardedSessionId) return;
      settled = true;
      if (this.rewardedAd && this.rewardedAd.offClose) {
        this.rewardedAd.offClose(onCloseHandler);
      }
      this.isShowingAd = false;
      this.rewardedReady = false;
      this.rewardedState = outcome === 'load_fail' ? 'failed' : 'idle';
      if (this.audio) this.audio.resumeBgm();
      this.reportTelemetry(placement, outcome || 'skipped');
      if (outcome === 'load_fail') {
        this.scheduleRewardedRetry();
      } else {
        this.scheduleRewardedReload(350);
      }
      if (onCancel) onCancel(reason || 'SKIPPED');
    };

    const finishSuccess = () => {
      if (settled || sessionId !== this.rewardedSessionId) return;
      settled = true;
      if (this.rewardedAd && this.rewardedAd.offClose) {
        this.rewardedAd.offClose(onCloseHandler);
      }
      this.isShowingAd = false;
      this.rewardedReady = false;
      this.rewardedState = 'idle';
      this.lastRewardedAt = Date.now();
      if (this.audio) this.audio.resumeBgm();
      if (this.databus) {
        this.databus.save.totalAdsWatched = (this.databus.save.totalAdsWatched || 0) + 1;
        this.databus.persist();
      }
      this.reportTelemetry(placement, 'rewarded');
      this.scheduleRewardedReload(350);
      if (onReward) onReward();
    };

    const onCloseHandler = (res) => {
      if (settled || sessionId !== this.rewardedSessionId) return;
      if (res && res.isEnded === true) {
        finishSuccess();
      } else {
        finishCancel('SKIPPED', 'skipped');
      }
    };

    if (this.rewardedAd.onClose) {
      this.rewardedAd.onClose(onCloseHandler);
    }

    Promise.resolve()
      .then(() => this.rewardedAd.show())
      .catch(() => {
        if (settled || sessionId !== this.rewardedSessionId) return;
        this.rewardedReady = false;
        return this.rewardedAd.load()
          .then(() => {
            if (settled || sessionId !== this.rewardedSessionId) return;
            this.rewardedReady = true;
            return this.rewardedAd.show();
          })
          .catch(() => {
            if (typeof wx !== 'undefined' && wx.showToast) {
              wx.showToast({ title: '广告加载失败，请稍后重试', icon: 'none', duration: 1400 });
            }
            finishCancel('LOAD_FAIL', 'load_fail');
          });
      });
  }

  /**
   * 关卡胜利后的温和插屏策略：仅在 show() 真正成功时刷新冷却与关卡计数
   */
  maybeShowInterstitial(levelId) {
    if (!this.isInterstitialAvailable()) return;
    this.levelsCompletedSinceAd += 1;
    const policy = this.network ? this.network.remotePolicy : { interstitialCooldownSec: 120, minLevelForInterstitial: 2 };
    if (levelId < (policy.minLevelForInterstitial || 2)) return;
    if (this.levelsCompletedSinceAd < 2) return;

    const now = Date.now();
    if (now - this.lastRewardedAt < 90000) return;
    if (now - this.lastInterstitialAt < (policy.interstitialCooldownSec || 120) * 1000) return;

    this.interstitialReady = false;
    this.interstitialState = 'showing';
    this.reportTelemetry('post_level_interstitial', 'request_attempt');

    const hadOnClose = Boolean(this.interstitialAd && this.interstitialAd.onClose);
    Promise.resolve()
      .then(() => this.interstitialAd.show())
      .then(() => {
        this.lastInterstitialAt = Date.now();
        this.levelsCompletedSinceAd = 0;
        this.reportTelemetry('post_level_interstitial', 'show_call_success');
        if (!hadOnClose) {
          this.interstitialState = 'idle';
          this.createInterstitialInstance();
        }
      })
      .catch(() => {
        this.interstitialState = 'failed';
        this.reportTelemetry('post_level_interstitial', 'show_error');
        this.createInterstitialInstance();
      });
  }
}
