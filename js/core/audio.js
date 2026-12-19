let instance = null;

export default class AudioManager {
  constructor() {
    if (instance) return instance;
    instance = this;

    this.muted = false;
    this.bgmStarted = false;
    this.lastPlay = {};
    this.bgm = null;
    this.sfx = {};
    this.initAudio();
  }

  initAudio() {
    try {
      this.bgm = wx.createInnerAudioContext();
      this.bgm.src = 'audio/bgm.mp3';
      this.bgm.loop = true;
      this.bgm.volume = 0.25;

      const map = {
        pop: 'audio/pop.wav',
        coin: 'audio/coin.wav',
        upgrade: 'audio/upgrade.wav',
        boom: 'audio/boom.mp3',
        freeze: 'audio/freeze.wav',
        ouch: 'audio/ouch.wav',
        victory: 'audio/victory.wav',
      };
      const keys = Object.keys(map);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const ctx = wx.createInnerAudioContext();
        ctx.src = map[k];
        ctx.volume = k === 'boom' ? 0.45 : 0.6;
        this.sfx[k] = ctx;
      }
    } catch (e) {
      // ignore audio init failures in headless/restricted runtimes
    }
  }

  setMuted(muted, skipPlay) {
    this.muted = Boolean(muted);
    try {
      if (this.bgm) {
        if (this.muted) {
          this.bgm.pause();
        } else if (!skipPlay) {
          this.bgmStarted = true;
          this.bgm.play();
        }
      }
    } catch (e) {
      // ignore
    }
  }

  startBgm() {
    this.bgmStarted = true;
    if (this.muted || !this.bgm) return;
    try {
      this.bgm.play();
    } catch (e) {
      // ignore
    }
  }

  pauseBgm() {
    try {
      if (this.bgm) this.bgm.pause();
    } catch (e) {
      // ignore
    }
  }

  resumeBgm() {
    if (this.muted || !this.bgmStarted || !this.bgm) return;
    try {
      this.bgm.play();
    } catch (e) {
      // ignore
    }
  }

  play(name, minCooldownMs) {
    if (this.muted) return;
    const now = Date.now();
    const cd = minCooldownMs || 65;
    if (this.lastPlay[name] && now - this.lastPlay[name] < cd) return;
    this.lastPlay[name] = now;

    const clip = this.sfx[name];
    if (!clip) return;
    try {
      clip.stop();
      clip.play();
    } catch (e) {
      // ignore
    }
  }
}
