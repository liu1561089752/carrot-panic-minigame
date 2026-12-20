// Minimal WeChat mini-game runtime mock used by Node unit tests.
// Tests may override individual methods (especially wx.request) per case.
const storage = new Map();
const requests = [];
const loginCalls = [];
const toasts = [];
let envVersion = 'develop';
let adSeq = 0;

function createAdMock(kind) {
  const listeners = {
    load: new Set(),
    error: new Set(),
    close: new Set(),
  };
  const ad = {
    kind,
    id: ++adSeq,
    destroyed: false,
    loaded: false,
    shown: false,
    ssVData: null,
    loadCalls: 0,
    showCalls: 0,
    onLoad(fn) { listeners.load.add(fn); return ad; },
    offLoad(fn) { listeners.load.delete(fn); return ad; },
    onError(fn) { listeners.error.add(fn); return ad; },
    offError(fn) { listeners.error.delete(fn); return ad; },
    onClose(fn) { listeners.close.add(fn); return ad; },
    offClose(fn) { listeners.close.delete(fn); return ad; },
    load() { ad.loadCalls += 1; ad.loaded = true; return Promise.resolve(); },
    show() { ad.showCalls += 1; ad.shown = true; return Promise.resolve(); },
    destroy() { ad.destroyed = true; },
    setServerSideVerificationData(data) { ad.ssVData = data; },
    emitLoad(res) { for (const fn of [...listeners.load]) fn(res); },
    emitError(err) { for (const fn of [...listeners.error]) fn(err); },
    emitClose(res) { for (const fn of [...listeners.close]) fn(res); },
    listenerCounts() {
      return { load: listeners.load.size, error: listeners.error.size, close: listeners.close.size };
    },
  };
  return ad;
}

const rewardedAds = [];
const interstitialAds = [];

globalThis.__wxMock = {
  storage,
  requests,
  loginCalls,
  toasts,
  rewardedAds,
  interstitialAds,
  reset() {
    storage.clear();
    requests.length = 0;
    loginCalls.length = 0;
    toasts.length = 0;
    rewardedAds.length = 0;
    interstitialAds.length = 0;
    envVersion = 'develop';
    globalThis.wx.request = defaultRequest;
    globalThis.wx.login = defaultLogin;
  },
  setEnvVersion(v) { envVersion = v; },
};

function defaultRequest(opts) {
  requests.push(opts);
  // Default: no backend. Individual tests provide a handler.
  setTimeout(() => {
    if (typeof opts.fail === 'function') opts.fail({ errMsg: 'mock request: no handler' });
  }, 0);
}

function defaultLogin(opts) {
  loginCalls.push(opts);
  setTimeout(() => {
    if (typeof opts.success === 'function') opts.success({ code: 'mock-code' });
  }, 0);
}

globalThis.wx = {
  getStorageSync(key) {
    return storage.has(key) ? storage.get(key) : '';
  },
  setStorageSync(key, value) {
    storage.set(key, value);
  },
  removeStorageSync(key) {
    storage.delete(key);
  },
  getAccountInfoSync() {
    return { miniProgram: { envVersion } };
  },
  request: defaultRequest,
  login: defaultLogin,
  showToast(opts) { toasts.push(opts); },
  createRewardedVideoAd() {
    const ad = createAdMock('rewarded');
    rewardedAds.push(ad);
    return ad;
  },
  createInterstitialAd() {
    const ad = createAdMock('interstitial');
    interstitialAds.push(ad);
    return ad;
  },
  showShareMenu() {},
  onShareAppMessage() {},
  onShareTimeline() {},
  onTouchStart() {},
  onHide() {},
  onShow() {},
  onAudioInterruptionBegin() {},
  onAudioInterruptionEnd() {},
  onError() {},
  onNetworkStatusChange() {},
  pauseBackgroundAudio() {},
  playBackgroundAudio() {},
  stopBackgroundAudio() {},
  createInnerAudioContext() {
    return {
      src: '',
      loop: false,
      volume: 1,
      play() {},
      pause() {},
      stop() {},
      destroy() {},
      onError() {},
      onEnded() {},
    };
  },
};
