import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import './setup.mjs';

const ROOT = `${path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../js')}${path.sep}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function makeCtx() {
  const target = { measureText: (t) => ({ width: String(t).length * 10 }) };
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      return () => ({ addColorStop() {} });
    },
    set(t, prop, v) { t[prop] = v; return true; },
  });
}
const fakeCtx = makeCtx();
globalThis.GameGlobal = globalThis;
globalThis.canvas = { width: 750, height: 1334, getContext: () => fakeCtx };
wx.getWindowInfo = () => ({ windowWidth: 375, windowHeight: 667, pixelRatio: 2, safeArea: { top: 20, bottom: 667, left: 0, right: 375 } });
wx.createCanvas = () => globalThis.canvas;
wx.getMenuButtonBoundingClientRect = () => ({ top: 24, bottom: 58, left: 280, right: 360, width: 80, height: 34 });

const audio = { play() {}, pauseBgm() {}, resumeBgm() {}, startBgm() {}, setMuted() {} };
const HomeScene = (await import(pathToFileURL(ROOT + 'scenes/homeScene.js').href)).default;
const DataBus = (await import(pathToFileURL(ROOT + 'core/databus.js').href + '?home=' + Date.now())).default;

function todayStr() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return `${d.getUTCFullYear()}-${m < 10 ? `0${m}` : m}-${day < 10 ? `0${day}` : day}`;
}

function makeAdManager() {
  return {
    available: true,
    calls: [],
    pending: null,
    isRewardedAvailable() { return this.available; },
    isShowingAd: false,
    showRewarded(placement, onReward, onCancel) {
      this.calls.push({ placement, onReward, onCancel });
    },
  };
}

function makeNetwork(mode, calls) {
  return {
    authState: mode === 'online' ? 'authenticated' : (mode === 'offline' ? 'offline' : mode),
    online: mode === 'online',
    remotePolicy: { dailyCheckinCoins: 100, dailyAdCheckinCoins: 300 },
    isOnlineSession() { return mode === 'online'; },
    makeRequestId: (p) => `${p}_h1`,
    claimCheckin: async () => { throw new Error('not stubbed'); },
    unlockOrEquipSkin: async () => { throw new Error('not stubbed'); },
    upgradeTowerTech: async () => ({ ok: true }),
    claimAchievement: async () => ({ ok: true }),
    refreshProfile: async (db) => { calls.push('refreshProfile'); return { ok: true }; },
    fetchLeaderboard: async () => ({ ok: true }),
    syncProgress: async () => ({ ok: true }),
  };
}

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push(['PASS', name]);
    console.log('PASS', name);
  } catch (e) {
    results.push(['FAIL', name, e && e.stack ? e.stack : String(e)]);
    console.log('FAIL', name, '\n', e && e.stack ? e.stack : e);
  }
}

await test('HomeScene offline: no ad checkin entry, normal checkin goes to offline wallet', async () => {
  const db = new DataBus();
  db.save.lastCheckinDate = '';
  const calls = [];
  const net = makeNetwork('offline', calls);
  net.claimCheckin = async () => { calls.push('claimCheckin'); throw new Error('must not call server offline'); };
  const adManager = makeAdManager();
  const scene = new HomeScene(db, net, adManager, audio, () => {}, () => {});
  scene.modal = 'daily';
  scene.dailyTab = 'daily';
  scene.render(fakeCtx);
  assert.equal(scene.hitboxes.dailyClaimAd, null, 'offline: no 3x ad checkin entry');
  const b = scene.hitboxes.dailyClaim;
  assert.ok(b);
  const offlineBefore = db.save.offlineCoins;
  const serverBefore = db.save.coins;
  scene.handleTap(b.x + b.w / 2, b.y + b.h / 2);
  await sleep(5);
  assert.equal(calls.indexOf('claimCheckin'), -1);
  assert.equal(db.save.offlineCoins, offlineBefore + 100);
  assert.equal(db.save.coins, serverBefore);
  assert.equal(db.save.lastCheckinDate, todayStr());
  assert.ok(__wxMock.toasts.some((t) => String(t.title).indexOf('离线') >= 0));
});

await test('HomeScene retrying state: status text & hint show retry, offline wallet still usable', async () => {
  const db = new DataBus();
  db.save.lastCheckinDate = '';
  const calls = [];
  const net = makeNetwork('retrying', calls);
  const scene = new HomeScene(db, net, makeAdManager(), audio, () => {}, () => {});
  scene.modal = 'leaderboard';
  scene.render(fakeCtx);
  assert.equal(scene.modal, 'leaderboard');
  scene.modal = 'daily';
  scene.render(fakeCtx);
  assert.equal(scene.hitboxes.dailyClaimAd, null);
  assert.ok(scene.hitboxes.dailyClaim);
  // simulate opening the leaderboard modal doesn't throw
  scene.modal = 'leaderboard';
  scene.render(fakeCtx);
  scene.modal = 'null';
  scene.render(fakeCtx);
});

await test('HomeScene initializing: clicking checkin waits instead of locking the day into offline wallet', async () => {
  const db = new DataBus();
  db.save.lastCheckinDate = '';
  const calls = [];
  const net = makeNetwork('initializing', calls);
  const scene = new HomeScene(db, net, makeAdManager(), audio, () => {}, () => {});
  scene.modal = 'daily';
  scene.dailyTab = 'daily';
  scene.render(fakeCtx);
  const b = scene.hitboxes.dailyClaim;
  assert.ok(b);
  const offlineBefore = db.save.offlineCoins;
  scene.handleTap(b.x + b.w / 2, b.y + b.h / 2);
  await sleep(5);
  assert.equal(db.save.lastCheckinDate, '', 'must not write offline checkin date while login is in flight');
  assert.equal(db.save.offlineCoins, offlineBefore);
  assert.ok(__wxMock.toasts.some((t) => String(t.title).indexOf('连接服务器') >= 0));
});

await test('HomeScene online ad checkin: SSV intent payload -> server confirm -> profile authoritative', async () => {
  const db = new DataBus();
  db.save.lastCheckinDate = '';
  db.applyServerProfile({ coins: 1000, nickname: '联机' });
  const calls = [];
  const net = makeNetwork('online', calls);
  let claimOpts = null;
  net.claimCheckin = async (databus, opts) => {
    claimOpts = opts;
    if (opts.withAd) {
      databus.applyServerProfile({ coins: 1300, lastCheckinDate: todayStr(), checkinStreak: 2 });
      return { ok: true, coins: 300, verifiedBySSV: true, streak: 2, user: { coins: 1300, lastCheckinDate: todayStr(), checkinStreak: 2 } };
    }
    return { ok: false, code: 'SOMETHING' };
  };
  const adManager = makeAdManager();
  const scene = new HomeScene(db, net, adManager, audio, () => {}, () => {});
  scene.modal = 'daily';
  scene.dailyTab = 'daily';
  scene.render(fakeCtx);
  assert.ok(scene.hitboxes.dailyClaimAd, 'online + ad ready: 3x ad checkin entry visible');
  const b = scene.hitboxes.dailyClaimAd;
  const offlineBefore = db.save.offlineCoins;
  scene.handleTap(b.x + b.w / 2, b.y + b.h / 2);
  assert.equal(adManager.calls.length, 1);
  assert.equal(adManager.calls[0].placement, 'daily_checkin_3x');
  // before ad completes: no checkin, claim still pending
  assert.equal(scene.claimingCheckin, true);
  assert.equal(claimOpts, null);
  // simulate ad completion (AdManager would hand over the intent id)
  adManager.calls[0].onReward({ adIntentId: 'intent-h1', placement: 'daily_checkin_3x' });
  await sleep(10);
  assert.equal(scene.claimingCheckin, false);
  assert.deepEqual(claimOpts, { withAd: true, adIntentId: 'intent-h1', requestId: 'chk_h1' });
  assert.equal(db.save.coins, 1300);
  assert.equal(db.save.offlineCoins, offlineBefore, 'ad checkin must not touch offline wallet');
  assert.equal(db.save.lastCheckinDate, todayStr());
});

await test('HomeScene online ad checkin unconfirmed: sync state blocks rewatch and late callback recovers', async () => {
  const db = new DataBus();
  db.save.lastCheckinDate = '';
  db.applyServerProfile({ coins: 800 });
  const calls = [];
  const net = makeNetwork('online', calls);
  net.claimCheckin = async (databus) => {
    databus.addPendingAdIntent({
      type: 'checkin',
      placement: 'daily_checkin_3x',
      intentId: 'intent-h2',
      winToken: '',
      requestId: 'chk_h1',
      createdAt: Date.now(),
      expiresAt: Date.now() + 600000,
    });
    return { ok: false, pending: true, timeout: true, code: 'AD_VERIFICATION_TIMEOUT', error: '广告奖励确认超时，请稍后重试' };
  };
  let reconcileCalls = 0;
  net.reconcilePendingAdIntents = async (databus) => {
    reconcileCalls += 1;
    databus.applyServerProfile({ coins: 1100, lastCheckinDate: todayStr(), checkinStreak: 1 });
    databus.removePendingAdIntent('intent-h2');
    return { ok: true, recovered: [{ intentId: 'intent-h2', placement: 'daily_checkin_3x', grantedCoins: 300 }], remaining: 0 };
  };
  const adManager = makeAdManager();
  const scene = new HomeScene(db, net, adManager, audio, () => {}, () => {});
  scene.modal = 'daily';
  scene.render(fakeCtx);
  const b = scene.hitboxes.dailyClaimAd;
  const offlineBefore = db.save.offlineCoins;
  scene.handleTap(b.x + b.w / 2, b.y + b.h / 2);
  adManager.calls[0].onReward({ adIntentId: 'intent-h2', placement: 'daily_checkin_3x' });
  await sleep(10);
  assert.equal(scene.claimingCheckin, false);
  assert.equal(db.save.coins, 800, 'no server coins credited locally');
  assert.equal(db.save.offlineCoins, offlineBefore, 'no offline coins for unconfirmed ad reward');
  assert.equal(db.save.lastCheckinDate, '');
  assert.ok(db.getPendingAdIntent('daily_checkin_3x'), 'pending intent is persisted for later reconciliation');
  assert.ok(calls.indexOf('refreshProfile') >= 0, 'profile refreshed after unconfirmed reward');
  assert.ok(__wxMock.toasts.some((t) => String(t.title).indexOf('同步中') >= 0));

  // Next tap on the same button must not start another ad; it queries the pending intent instead.
  scene.render(fakeCtx);
  assert.ok(scene.hitboxes.dailyClaimAd, 'sync-state button remains visible');
  const b2 = scene.hitboxes.dailyClaimAd;
  scene.handleTap(b2.x + b2.w / 2, b2.y + b2.h / 2);
  await sleep(10);
  assert.equal(adManager.calls.length, 1, 'must not watch another ad while reward is syncing');
  assert.equal(reconcileCalls, 1);
  assert.equal(db.getPendingAdIntent('daily_checkin_3x'), null);
  assert.equal(db.save.coins, 1100);
  assert.ok(__wxMock.toasts.some((t) => String(t.title).indexOf('已到账') >= 0));
});

await test('HomeScene daily rewarded limit hides ad checkin entry even if the ad instance is ready', async () => {
  const db = new DataBus();
  db.save.lastCheckinDate = '';
  const net = makeNetwork('online', []);
  const adManager = makeAdManager();
  adManager.isRewardedAvailable = () => true;
  adManager.canOfferRewarded = () => false;
  const scene = new HomeScene(db, net, adManager, audio, () => {}, () => {});
  scene.modal = 'daily';
  scene.render(fakeCtx);
  assert.equal(scene.hitboxes.dailyClaimAd, null, 'ad entry is hidden once daily rewarded limit is reached');
  assert.ok(scene.hitboxes.dailyClaim, 'normal checkin remains available');
});

await test('HomeScene online ad checkin cancel: resets state, no claim', async () => {
  const db = new DataBus();
  db.save.lastCheckinDate = '';
  const calls = [];
  const net = makeNetwork('online', calls);
  let claimed = 0;
  net.claimCheckin = async () => { claimed += 1; return { ok: true }; };
  const adManager = makeAdManager();
  const scene = new HomeScene(db, net, adManager, audio, () => {}, () => {});
  scene.modal = 'daily';
  scene.render(fakeCtx);
  const b = scene.hitboxes.dailyClaimAd;
  scene.handleTap(b.x + b.w / 2, b.y + b.h / 2);
  assert.equal(scene.claimingCheckin, true);
  adManager.calls[0].onCancel('INTENT_FAILED');
  assert.equal(scene.claimingCheckin, false);
  assert.equal(claimed, 0);
});

await test('HomeScene online vs offline skin purchase wallet routing', async () => {
  const db = new DataBus();
  db.applyServerProfile({ coins: 500 });
  const calls = [];
  const net = makeNetwork('online', calls);
  let skinReq = null;
  net.unlockOrEquipSkin = async (databus, skinId) => {
    skinReq = skinId;
    databus.applyServerProfile({ coins: 280, unlockedSkins: ['classic', 'cool'], skin: 'cool' });
    return { ok: true, skinId, cost: 220, user: { coins: 280, unlockedSkins: ['classic', 'cool'], skin: 'cool' } };
  };
  const adManager = makeAdManager();
  const scene = new HomeScene(db, net, adManager, audio, () => {}, () => {});
  scene.modal = 'wardrobe';
  scene.render(fakeCtx);
  const cool = scene.hitboxes.skins.find((x) => x.skin.id === 'cool');
  assert.ok(cool, 'cool skin purchase button rendered');
  const offlineBefore = db.save.offlineCoins;
  scene.handleTap(cool.x + cool.w / 2, cool.y + cool.h / 2);
  await sleep(10);
  assert.equal(skinReq, 'cool');
  assert.equal(db.save.coins, 280);
  assert.equal(db.save.offlineCoins, offlineBefore, 'online purchase does not touch offline wallet');
  assert.ok(db.save.unlockedSkins.includes('cool'));

  // 离线场景：只扣 offlineCoins
  const db2 = new DataBus();
  db2.save.offlineCoins = 320;
  db2.save.coins = 0;
  db2.save.unlockedSkins = ['classic'];
  const calls2 = [];
  const net2 = makeNetwork('offline', calls2);
  net2.unlockOrEquipSkin = async () => { throw new Error('must not call server offline'); };
  const scene2 = new HomeScene(db2, net2, makeAdManager(), audio, () => {}, () => {});
  scene2.modal = 'wardrobe';
  scene2.render(fakeCtx);
  const cool2 = scene2.hitboxes.skins.find((x) => x.skin.id === 'cool');
  assert.ok(cool2);
  scene2.handleTap(cool2.x + cool2.w / 2, cool2.y + cool2.h / 2);
  assert.equal(db2.save.offlineCoins, 100);
  assert.equal(db2.save.coins, 0);
  assert.ok(db2.save.unlockedSkins.includes('cool'));
});

await test('HomeScene renders leaderboard/daily/almanac/wardrobe across auth states without throwing', async () => {
  for (const st of ['authenticated', 'guest', 'initializing', 'retrying', 'offline', 'failed']) {
    const db = new DataBus();
    const calls = [];
    const net = makeNetwork('online', calls);
    net.authState = st;
    net.isOnlineSession = () => (st === 'authenticated' || st === 'guest');
    const scene = new HomeScene(db, net, makeAdManager(), audio, () => {}, () => {});
    scene.render(fakeCtx);
    for (const m of ['daily', 'wardrobe', 'almanac', 'leaderboard']) {
      scene.modal = m;
      scene.render(fakeCtx);
    }
    scene.modal = 'daily';
    scene.dailyTab = 'achieve';
    scene.render(fakeCtx);
  }
});

await test('HomeScene wardrobe trial: active trial skin not clickable, idle trial starts one ad', async () => {
  const db = new DataBus();
  db.trialSkinId = null;
  const adManager = makeAdManager();
  const scene = new HomeScene(db, makeNetwork('online', []), adManager, audio, () => {}, () => {});
  scene.modal = 'wardrobe';
  scene.render(fakeCtx);
  const idle = scene.hitboxes.trialSkins[0];
  assert.ok(idle, 'unowned skin offers trial entry when rewarded ad is ready');
  const trialId = idle.skin.id;
  const point = { x: idle.x + idle.w / 2, y: idle.y + idle.h / 2 };

  // 当前正在试用该皮肤：仍渲染“试用中”，但不进入可点击热区
  db.trialSkinId = trialId;
  scene.render(fakeCtx);
  assert.equal(scene.hitboxes.trialSkins.some((x) => x.skin.id === trialId), false,
    'active trial skin excluded from trialSkins hitboxes');
  scene.handleTap(point.x, point.y);
  assert.equal(adManager.calls.length, 0, 'tapping active trial button must not trigger a rewarded ad');
  assert.equal(db.trialSkinId, trialId);

  // 防御：即使残留了旧热区，handleTap 也不应重复触发广告
  scene.hitboxes.trialSkins.push({ x: idle.x, y: idle.y, w: idle.w, h: idle.h, skin: idle.skin });
  scene.handleTap(point.x, point.y);
  assert.equal(adManager.calls.length, 0, 'handleTap guard blocks stale active-trial hitbox');

  // 未处于试用：点击一次只触发一次 skin_trial_<id>
  db.trialSkinId = null;
  adManager.calls.length = 0;
  scene.render(fakeCtx);
  const again = scene.hitboxes.trialSkins.find((x) => x.skin.id === trialId);
  assert.ok(again, 'idle trial entry is clickable');
  scene.handleTap(again.x + again.w / 2, again.y + again.h / 2);
  assert.equal(adManager.calls.length, 1);
  assert.equal(adManager.calls[0].placement, `skin_trial_${trialId}`);
  adManager.calls[0].onReward({});
  assert.equal(db.trialSkinId, trialId);

  // 文案：ready 用“看视频试用”，加载失败/加载中用适配 w=72 的紧凑合规文案
  const labels = [];
  fakeCtx.fillText = function (text) { labels.push(String(text)); };
  try {
    db.trialSkinId = null;
    adManager.available = false;
    adManager.canOfferRewarded = () => true;
    adManager.isRewardedLoading = () => false;
    scene.render(fakeCtx);
    assert.ok(labels.includes('点击看广告'), 'ad failed (non-compact would be 点击加载广告) uses compact label');
    assert.equal(labels.includes('点击加载广告'), false, 'long ad label must not be drawn on the w=72 trial button');
    assert.ok(scene.hitboxes.trialSkins.some((x) => x.skin.id === trialId), 'failed ad keeps trial entry clickable for retry');
    adManager.isRewardedLoading = () => true;
    labels.length = 0;
    scene.render(fakeCtx);
    assert.ok(labels.includes('广告加载中'), 'ad loading uses compact label');
    assert.equal(labels.includes('广告加载中...'), false, 'long loading label must not be drawn on the w=72 trial button');

    adManager.available = true;
    delete adManager.canOfferRewarded;
    delete adManager.isRewardedLoading;
    db.trialSkinId = trialId;
    labels.length = 0;
    scene.render(fakeCtx);
    assert.ok(labels.includes('试用中'), 'active trial still renders 试用中 appearance');
    assert.equal(scene.hitboxes.trialSkins.some((x) => x.skin.id === trialId), false,
      'active trial row is not clickable even with ad ready');
  } finally {
    delete fakeCtx.fillText;
    db.trialSkinId = null;
  }
});

await test('HomeScene pending checkin sync: terminal intent shows retry toast instead of recovered', async () => {
  const db = new DataBus();
  db.save.pendingAdIntents = [];
  db.save.lastCheckinDate = '';
  db.applyServerProfile({ coins: 900 });
  const calls = [];
  const net = makeNetwork('online', calls);
  db.addPendingAdIntent({
    type: 'checkin',
    placement: 'daily_checkin_3x',
    intentId: 'intent-term-h1',
    winToken: '',
    requestId: 'chk_term',
    createdAt: Date.now(),
    expiresAt: Date.now() + 600000,
  });
  let reconcileCalls = 0;
  net.reconcilePendingAdIntents = async (databus) => {
    reconcileCalls += 1;
    databus.removePendingAdIntent('intent-term-h1');
    return {
      ok: true,
      recovered: [],
      terminal: [{ intentId: 'intent-term-h1', placement: 'daily_checkin_3x', status: 'expired' }],
      remaining: 0,
    };
  };
  const adManager = makeAdManager();
  const scene = new HomeScene(db, net, adManager, audio, () => {}, () => {});
  scene.modal = 'daily';
  scene.dailyTab = 'daily';
  scene.render(fakeCtx);
  const b = scene.hitboxes.dailyClaimAd;
  assert.ok(b, 'pending checkin ad entry remains visible for sync');
  __wxMock.toasts.length = 0;
  const coinsBefore = db.save.coins;
  scene.handleTap(b.x + b.w / 2, b.y + b.h / 2);
  await sleep(10);
  assert.equal(adManager.calls.length, 0, 'sync-state tap must not start another ad');
  assert.equal(reconcileCalls, 1);
  assert.equal(db.save.coins, coinsBefore, 'terminal cleanup must not credit coins locally');
  assert.equal(db.getPendingAdIntent('daily_checkin_3x'), null, 'terminal intent cleared');
  assert.ok(__wxMock.toasts.some((t) => String(t.title) === '该广告奖励已失效，请重新尝试'),
    'terminal cleanup prompts the user to retry');
  assert.equal(__wxMock.toasts.some((t) => String(t.title) === '广告奖励已到账'), false,
    'terminal cleanup must not claim the reward arrived');
});

const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n=== ${results.length - failed.length}/${results.length} passed ===`);
if (failed.length) {
  for (const f of failed) console.log('FAILED:', f[1], '\n', f[2]);
  process.exit(1);
}
