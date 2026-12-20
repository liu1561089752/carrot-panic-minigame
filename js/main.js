import { LEVEL_CONFIGS } from './config/levels';
import { DPR } from './render';
import DataBus from './core/databus';
import NetworkClient from './core/network';
import AdManager from './core/adManager';
import AudioManager from './core/audio';
import HomeScene from './scenes/homeScene';
import StageSelectScene from './scenes/stageSelectScene';
import BattleScene from './scenes/battleScene';

const ctx = canvas.getContext('2d');

export default class Main {
  constructor() {
    this.databus = new DataBus();
    this.network = new NetworkClient();
    this.audio = new AudioManager();
    this.audio.setMuted(this.databus.save.muted, true);
    this.adManager = new AdManager(this.databus, this.network, this.audio);
    if (this.adManager && typeof this.adManager.setReconcileNotifier === 'function') {
      this.adManager.setReconcileNotifier((result) => this.handleAdReconcileResult(result));
    }

    this.scene = null;
    this.lastTime = Date.now();
    this.aniId = 0;
    this.boundLoop = this.loop.bind(this);

    // 启动不等待登录：单机立刻可玩；ensureSession 内部单例去重，完成后可刷新联机数据
    this.network.initSession(this.databus).then((ok) => {
      if (ok) this.onSessionReady();
    }).catch(() => {});
    this.showHome();
    this.bindInput();
    this.bindLifecycle();
    this.loop();
  }

  /** 登录成功/网络恢复后的轻量刷新（不阻塞任何场景） */
  onSessionReady() {
    if (!this.network) return;
    // 先按原始 requestId 重放上次未确认的结算，再刷新榜单；失败保留队列下次再试。
    if (typeof this.network.flushPendingSettlements === 'function') {
      this.network.flushPendingSettlements(this.databus).then((res) => {
        if (res && res.flushed > 0 && typeof this.network.fetchLeaderboard === 'function') {
          this.network.fetchLeaderboard(this.databus, this.network.leaderboardTab || 'weekly');
        }
      }).catch(() => {});
    }
    if (typeof this.network.fetchLeaderboard === 'function') {
      this.network.fetchLeaderboard(this.databus, this.network.leaderboardTab || 'weekly');
    }
    this.reconcileAdRewards();
  }

  /** 统一处理广告 intent 对账结果：仅 recovered 时提示并通知场景刷新到账态。 */
  handleAdReconcileResult(result) {
    if (!result || !Array.isArray(result.recovered) || !result.recovered.length) return;
    if (typeof wx !== 'undefined' && wx.showToast) {
      try {
        wx.showToast({ title: '广告奖励已到账', icon: 'none', duration: 1600 });
      } catch (e) {
        // ignore UI toast failures
      }
    }
    if (this.scene && typeof this.scene.onAdRewardsReconciled === 'function') {
      this.scene.onAdRewardsReconciled(result);
    }
  }

  /** 冷启动、回前台、网络恢复后对账未确认的 SSV 广告奖励。 */
  reconcileAdRewards() {
    if (!this.network || typeof this.network.reconcilePendingAdIntents !== 'function') return;
    if (typeof this.databus.getPendingAdIntents === 'function' && !this.databus.getPendingAdIntents().length) return;
    this.network.reconcilePendingAdIntents(this.databus).then((result) => {
      this.handleAdReconcileResult(result);
    }).catch(() => {});
  }

  /** 未登录/离线/失败时尝试恢复会话；在线时确保会话并触发一次对账/刷新。 */
  tryResumeSession() {
    if (!this.network || typeof this.network.ensureSession !== 'function') return;
    this.network.ensureSession(this.databus).then((ok) => {
      if (ok) this.onSessionReady();
    }).catch(() => {});
  }

  showHome() {
    if (this.scene && this.scene.cleanup) this.scene.cleanup();
    this.scene = new HomeScene(
      this.databus,
      this.network,
      this.adManager,
      this.audio,
      (chapterIdx) => this.showStages(chapterIdx),
      () => this.startBattle(LEVEL_CONFIGS.length, { endless: true })
    );
    if (this.adManager && typeof this.adManager.kickRewardedLoad === 'function') {
      this.adManager.kickRewardedLoad();
    }
  }

  showStages(chapterIdx) {
    if (this.scene && this.scene.cleanup) this.scene.cleanup();
    this.scene = new StageSelectScene(
      chapterIdx,
      this.databus,
      this.adManager,
      this.audio,
      () => this.showHome(),
      (levelId) => this.startBattle(levelId),
      this.network
    );
    if (this.adManager && typeof this.adManager.kickRewardedLoad === 'function') {
      this.adManager.kickRewardedLoad();
    }
  }

  startBattle(levelId, opts) {
    if (this.scene && this.scene.cleanup) this.scene.cleanup();
    if (!opts || !opts.endless) {
      this.databus.selectedLevelId = levelId;
    }
    this.scene = new BattleScene(
      levelId,
      this.databus,
      this.network,
      this.adManager,
      this.audio,
      () => this.showHome(),
      (nextId, nextOpts) => this.startBattle(nextId, nextOpts),
      opts
    );
    if (this.adManager && typeof this.adManager.kickRewardedLoad === 'function') {
      this.adManager.kickRewardedLoad();
    }
  }

  bindInput() {
    if (wx.showShareMenu) {
      wx.showShareMenu({ withShareTicket: true, menus: ['shareAppMessage', 'shareTimeline'] });
    }
    if (wx.onShareAppMessage) {
      wx.onShareAppMessage(() => ({
        title: '萝卜别慌！24关摸鱼塔防+波间秘宝太上头了，快来帮我守萝卜！',
        query: 'from=share',
      }));
    }
    if (wx.onShareTimeline) {
      wx.onShareTimeline(() => ({
        title: '萝卜别慌！单手就能玩的24关脑洞塔防',
        query: 'from=timeline',
      }));
    }
    wx.onTouchStart((e) => {
      const list = (e && e.touches && e.touches.length) ? e.touches : (e && e.changedTouches);
      if (!list || !list.length) return;
      const touch = list[0];
      const tx = touch.clientX !== undefined ? touch.clientX : (touch.pageX !== undefined ? touch.pageX : touch.x);
      const ty = touch.clientY !== undefined ? touch.clientY : (touch.pageY !== undefined ? touch.pageY : touch.y);
      if (tx === undefined || ty === undefined) return;
      if (this.scene && this.scene.handleTap) {
        this.scene.handleTap(tx, ty);
      }
    });
  }

  bindLifecycle() {
    if (wx.onHide) {
      wx.onHide(() => {
        if (this.audio) this.audio.pauseBgm();
        if (this.scene && this.scene instanceof BattleScene && !this.scene.resultState) {
          this.scene.paused = true;
        }
      });
    }
    if (wx.onShow) {
      wx.onShow(() => {
        this.lastTime = Date.now();
        const adShowing = Boolean(
          this.adManager && (
            (typeof this.adManager.isAnyAdShowing === 'function' && this.adManager.isAnyAdShowing()) ||
            this.adManager.isShowingAd ||
            this.adManager.interstitialState === 'showing'
          )
        );
        if (this.audio && !adShowing) {
          this.audio.resumeBgm();
        }
        if (this.adManager && this.adManager.onForeground) {
          this.adManager.onForeground();
        }
        // 回到前台：在线会话则刷新权威资料；否则尝试恢复登录（登录失败不阻止单机）
        if (this.network) {
          if (typeof this.network.isOnlineSession === 'function' && this.network.isOnlineSession()) {
            if (typeof this.network.refreshProfile === 'function') {
              this.network.refreshProfile(this.databus).catch(() => {});
            }
            this.reconcileAdRewards();
          } else {
            this.tryResumeSession();
          }
        }
      });
    }
    // 网络恢复：重新走 ensureSession（登录/资料刷新），失败保持离线单机可玩
    if (wx.onNetworkStatusChange) {
      wx.onNetworkStatusChange((res) => {
        if (res && res.isConnected) this.tryResumeSession();
      });
    }
    if (wx.onAudioInterruptionBegin) {
      wx.onAudioInterruptionBegin(() => {
        if (this.audio) this.audio.pauseBgm();
      });
    }
    if (wx.onAudioInterruptionEnd) {
      wx.onAudioInterruptionEnd(() => {
        const adShowing = Boolean(
          this.adManager && (
            (typeof this.adManager.isAnyAdShowing === 'function' && this.adManager.isAnyAdShowing()) ||
            this.adManager.isShowingAd ||
            this.adManager.interstitialState === 'showing'
          )
        );
        if (this.audio && !adShowing) {
          this.audio.resumeBgm();
        }
      });
    }
    if (wx.onError) {
      wx.onError((err) => {
        console.error('[CarrotTD Runtime Error]', err);
      });
    }
  }

  loop() {
    const now = Date.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    if (this.scene && this.scene.update) {
      this.scene.update(dt);
    }

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (this.scene && this.scene.render) {
      this.scene.render(ctx);
    }

    this.aniId = requestAnimationFrame(this.boundLoop);
  }
}
