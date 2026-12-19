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

    this.scene = null;
    this.lastTime = Date.now();
    this.aniId = 0;
    this.boundLoop = this.loop.bind(this);

    this.network.initSession(this.databus);
    this.showHome();
    this.bindInput();
    this.bindLifecycle();
    this.loop();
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
  }

  showStages(chapterIdx) {
    if (this.scene && this.scene.cleanup) this.scene.cleanup();
    this.scene = new StageSelectScene(
      chapterIdx,
      this.databus,
      this.adManager,
      this.audio,
      () => this.showHome(),
      (levelId) => this.startBattle(levelId)
    );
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
        if (this.audio && (!this.adManager || !this.adManager.isShowingAd)) {
          this.audio.resumeBgm();
        }
        if (this.adManager && this.adManager.onForeground) {
          this.adManager.onForeground();
        }
      });
    }
    if (wx.onAudioInterruptionBegin) {
      wx.onAudioInterruptionBegin(() => {
        if (this.audio) this.audio.pauseBgm();
      });
    }
    if (wx.onAudioInterruptionEnd) {
      wx.onAudioInterruptionEnd(() => {
        if (this.audio && (!this.adManager || !this.adManager.isShowingAd)) {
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
