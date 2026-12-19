import { AD_UNIT_IDS } from '../config/ads';

let instance = null;

export default class AdManager {
  constructor(databus, network) {
    if (instance) return instance;
    instance = this;

    this.databus = databus;
    this.network = network;
    this.lastInterstitialAt = 0;
    this.lastRewardedAt = 0;
    this.levelsCompletedSinceAd = 0;
    this.isShowingAd = false;

    this.rewardedAd = null;
    this.interstitialAd = null;
    this.rewardedReady = false;
    this.interstitialReady = false;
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
          });
        }
        if (ad.onError) {
          ad.onError(() => {
            this.rewardedReady = false;
          });
        }
        if (ad.load) {
          ad.load().then(() => {
            this.rewardedReady = true;
          }).catch(() => {
            this.rewardedReady = false;
          });
        }
      }

      if (
        this.isRealAdUnit(AD_UNIT_IDS.INTERSTITIAL) &&
        typeof wx !== 'undefined' &&
        wx.createInterstitialAd
      ) {
        const iad = wx.createInterstitialAd({ adUnitId: AD_UNIT_IDS.INTERSTITIAL });
        this.interstitialAd = iad;
        if (iad.onLoad) {
          iad.onLoad(() => {
            this.interstitialReady = true;
          });
        }
        if (iad.onError) {
          iad.onError(() => {
            this.interstitialReady = false;
          });
        }
        if (iad.load) {
          iad.load().then(() => {
            this.interstitialReady = true;
          }).catch(() => {
            this.interstitialReady = false;
          });
        }
      }
    } catch (e) {
      this.rewardedAd = null;
      this.interstitialAd = null;
      this.rewardedReady = false;
      this.interstitialReady = false;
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
      if (this.databus) {
        this.databus.save.totalAdsWatched = (this.databus.save.totalAdsWatched || 0) + 1;
        this.databus.persist();
      }
      if (this.network) this.network.reportAdEvent(openId, placement, 'rewarded');
      if (onReward) onReward();
    };

    this.isShowingAd = true;
    const onCloseHandler = (res) => {
      this.rewardedAd.offClose(onCloseHandler);
      if (!res || res.isEnded) {
        finishSuccess();
      } else {
        this.isShowingAd = false;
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
        if (this.network) this.network.reportAdEvent(openId, placement, 'load_fail');
        if (typeof wx !== 'undefined' && wx.showToast) {
          wx.showToast({ title: '广告加载失败，请稍后重试', icon: 'none', duration: 1400 });
        }
        if (onCancel) onCancel();
      });
    });
  }

  /**
   * 关卡胜利后的温和插屏策略（仅广告完全接入且就绪时触发）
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

    this.interstitialAd.show().catch(() => {
      this.interstitialReady = false;
    });
    if (this.network && this.databus) {
      this.network.reportAdEvent(this.databus.save.openId, 'post_level_interstitial', 'shown');
    }
  }
}
