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
    this.rewardedRetryCount = 0;
    this.interstitialRetryCount = 0;
    this.rewardedRetryTimer = null;
    this.interstitialRetryTimer = null;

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
    return Boolean(this.rewardedAd && this.rewardedReady);
  }

  isInterstitialAvailable() {
    return Boolean(this.interstitialAd && this.interstitialReady);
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

  scheduleRewardedRetry() {
    if (!this.rewardedAd || this.rewardedRetryTimer) return;
    if (this.rewardedRetryCount >= RETRY_DELAYS.length) return;
    const delay = RETRY_DELAYS[this.rewardedRetryCount];
    this.rewardedRetryCount += 1;
    this.rewardedRetryTimer = setTimeout(() => {
      this.rewardedRetryTimer = null;
      if (this.rewardedAd && !this.rewardedReady && !this.isShowingAd && this.rewardedAd.load) {
        this.rewardedAd.load().then(() => {
          this.rewardedReady = true;
          this.rewardedRetryCount = 0;
        }).catch(() => {
          this.rewardedReady = false;
          this.scheduleRewardedRetry();
        });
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
      if (this.interstitialAd && !this.interstitialReady && this.interstitialAd.load) {
        this.interstitialAd.load().then(() => {
          this.interstitialReady = true;
          this.interstitialRetryCount = 0;
        }).catch(() => {
          this.interstitialReady = false;
          this.scheduleInterstitialRetry();
        });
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
            this.rewardedRetryCount = 0;
            this.clearRetryTimer('rewarded');
          });
        }
        if (ad.onError) {
          ad.onError(() => {
            this.rewardedReady = false;
            this.scheduleRewardedRetry();
          });
        }
        if (ad.load) {
          ad.load().then(() => {
            this.rewardedReady = true;
            this.rewardedRetryCount = 0;
          }).catch(() => {
            this.rewardedReady = false;
            this.scheduleRewardedRetry();
          });
        }
      }

      this.createInterstitialInstance();
    } catch (e) {
      this.rewardedAd = null;
      this.interstitialAd = null;
      this.rewardedReady = false;
      this.interstitialReady = false;
    }
  }

  createInterstitialInstance() {
    try {
      this.clearRetryTimer('interstitial');
      this.interstitialReady = false;
      if (
        !this.isRealAdUnit(AD_UNIT_IDS.INTERSTITIAL) ||
        typeof wx === 'undefined' ||
        !wx.createInterstitialAd
      ) {
        this.interstitialAd = null;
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
      if (iad.onLoad) {
        iad.onLoad(() => {
          this.interstitialReady = true;
          this.interstitialRetryCount = 0;
          this.clearRetryTimer('interstitial');
        });
      }
      if (iad.onError) {
        iad.onError(() => {
          this.interstitialReady = false;
          this.scheduleInterstitialRetry();
        });
      }
      if (iad.onClose) {
        const onIntClose = () => {
          if (iad.offClose) iad.offClose(onIntClose);
          this.interstitialRetryCount = 0;
          this.createInterstitialInstance();
        };
        iad.onClose(onIntClose);
      }
      if (iad.load) {
        iad.load().then(() => {
          this.interstitialReady = true;
          this.interstitialRetryCount = 0;
        }).catch(() => {
          this.interstitialReady = false;
          this.scheduleInterstitialRetry();
        });
      }
    } catch (e) {
      this.interstitialAd = null;
      this.interstitialReady = false;
    }
  }

  onForeground() {
    if (this.rewardedAd && !this.rewardedReady && !this.isShowingAd && this.rewardedAd.load) {
      this.rewardedAd.load().then(() => {
        this.rewardedReady = true;
        this.rewardedRetryCount = 0;
        this.clearRetryTimer('rewarded');
      }).catch(() => {
        this.rewardedReady = false;
      });
    }
    if (this.interstitialAd && !this.interstitialReady && this.interstitialAd.load) {
      this.interstitialAd.load().then(() => {
        this.interstitialReady = true;
        this.interstitialRetryCount = 0;
        this.clearRetryTimer('interstitial');
      }).catch(() => {
        this.interstitialReady = false;
      });
    }
  }

  /**
   * 播放激励视频广告：未完全接入或广告未就绪时绝不模拟发放奖励
   */
  showRewarded(placement, onReward, onCancel) {
    if (this.isShowingAd) return;
    if (!this.isRewardedAvailable()) {
      if (onCancel) onCancel();
      return;
    }

    const openId = this.databus ? this.databus.save.openId : '';
    const finishSuccess = () => {
      this.isShowingAd = false;
      this.lastRewardedAt = Date.now();
      if (this.audio) this.audio.resumeBgm();
      if (this.databus) {
        this.databus.save.totalAdsWatched = (this.databus.save.totalAdsWatched || 0) + 1;
        this.databus.persist();
      }
      if (this.network) this.network.reportAdEvent(openId, placement, 'rewarded');
      if (onReward) onReward();
    };

    this.isShowingAd = true;
    if (this.audio) this.audio.pauseBgm();

    const onCloseHandler = (res) => {
      this.rewardedAd.offClose(onCloseHandler);
      this.rewardedReady = false;
      if (!res || res.isEnded) {
        finishSuccess();
      } else {
        this.isShowingAd = false;
        if (this.audio) this.audio.resumeBgm();
        if (this.network) this.network.reportAdEvent(openId, placement, 'skipped');
        if (onCancel) onCancel();
      }
    };
    this.rewardedAd.onClose(onCloseHandler);
    this.rewardedAd.show().catch(() => {
      this.rewardedAd.load().then(() => {
        this.rewardedReady = true;
        return this.rewardedAd.show();
      }).catch(() => {
        this.rewardedAd.offClose(onCloseHandler);
        this.isShowingAd = false;
        this.rewardedReady = false;
        this.scheduleRewardedRetry();
        if (this.audio) this.audio.resumeBgm();
        if (this.network) this.network.reportAdEvent(openId, placement, 'load_fail');
        if (typeof wx !== 'undefined' && wx.showToast) {
          wx.showToast({ title: '广告加载失败，请稍后重试', icon: 'none', duration: 1400 });
        }
        if (onCancel) onCancel();
      });
    });
  }

  /**
   * 关卡胜利后的温和插屏策略（展示后重建实例以保证下次可正常弹出）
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

    this.lastInterstitialAt = now;
    this.levelsCompletedSinceAd = 0;
    this.interstitialReady = false;

    const hadOnClose = Boolean(this.interstitialAd && this.interstitialAd.onClose);
    this.interstitialAd.show().then(() => {
      if (!hadOnClose) {
        this.createInterstitialInstance();
      }
    }).catch(() => {
      this.createInterstitialInstance();
    });
    if (this.network && this.databus) {
      this.network.reportAdEvent(this.databus.save.openId, 'post_level_interstitial', 'shown');
    }
  }
}
