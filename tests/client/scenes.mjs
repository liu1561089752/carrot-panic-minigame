import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import './setup.mjs';

const ROOT = `${path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../js')}${path.sep}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeCtx() {
  const target = {
    measureText: (t) => ({ width: String(t).length * 10 }),
  };
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
        return () => ({ addColorStop() {} });
      }
      return () => ({ addColorStop() {} });
    },
    set(t, prop, v) { t[prop] = v; return true; },
  });
}
const fakeCtx = makeCtx();

// extra wx/global mocks needed by render.js and scenes
globalThis.GameGlobal = globalThis;
globalThis.canvas = { width: 750, height: 1334, getContext: () => fakeCtx };
globalThis.requestAnimationFrame = () => 1;
wx.getWindowInfo = () => ({ windowWidth: 375, windowHeight: 667, pixelRatio: 2, safeArea: { top: 20, bottom: 667, left: 0, right: 375 } });
wx.createCanvas = () => globalThis.canvas;
wx.getMenuButtonBoundingClientRect = () => ({ top: 24, bottom: 58, left: 280, right: 360, width: 80, height: 34 });
wx.getSystemInfoSync = () => ({ windowWidth: 375, windowHeight: 667, pixelRatio: 2, screenWidth: 375, screenHeight: 667 });

const audio = { play() {}, pauseBgm() {}, resumeBgm() {}, startBgm() {}, setMuted() {} };
const BattleScene = (await import(pathToFileURL(ROOT + 'scenes/battleScene.js').href)).default;
const DataBus = (await import(pathToFileURL(ROOT + 'core/databus.js').href)).default;
const db = new DataBus();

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

function makeAdManager() {
  return {
    isShowingAd: false,
    isRewardedAvailable: () => true,
    kickCalls: [],
    kickRewardedLoad() { this.kickCalls.push('kick'); },
    showRewardedCalls: [],
    lastOnReward: null,
    nextRewardPayload: { adIntentId: 'intent-9', placement: 'win_double_coins' },
    showRewarded(placement, onReward, onCancel) {
      if (this.onShow) { this.onShow(placement, onReward, onCancel); return; }
      this.showRewardedCalls.push(placement);
      if (onReward) onReward(this.nextRewardPayload);
    },
    maybeShowInterstitial(levelId) { this.maybeShowInterstitialCalls.push(levelId); },
    maybeShowInterstitialCalls: [],
    onForeground() {},
  };
}

await test('BattleScene online win: waits for levelToken, server-confirmed reward, double via SSV', async () => {
  const captured = { complete: null };
  let doubleCalls = 0;
  const fakeNet = {
    online: true,
    hasSession: () => true,
    makeRequestId: (p) => `${p}_test_1`,
    startLevel: async (databus, levelId) => {
      await sleep(5);
      return { ok: true, levelId, levelToken: 'ltok-1', startedAt: 1, expiresAt: 2 };
    },
    completeLevel: async (databus, payload) => {
      captured.complete = payload;
      databus.applyServerProfile({ coins: 780 });
      return {
        ok: true, firstClear: true, rewardCoins: 460, winToken: 'wtok-1', levelId: 1,
        stars: 3, goldenCarrot: true, allClear: true, user: { coins: 780 },
      };
    },
    claimDoubleWinReward: async (databus, opts) => {
      doubleCalls += 1;
      captured.double = opts;
      databus.applyServerProfile({ coins: 1240 });
      return { ok: true, bonusCoins: 460, alreadyGranted: true, user: { coins: 1240 } };
    },
    refreshProfile: async () => ({ ok: true }),
    reportEndlessWave: async () => ({ ok: true }),
    finishEndlessRun: async () => ({ ok: true }),
    startEndlessRun: async () => ({ ok: false, offline: true, error: 'n/a' }),
  };
  const adManager = makeAdManager();
  const scene = new BattleScene(1, db, fakeNet, adManager, audio, () => {}, () => {}, {});
  const offlineBefore = db.save.offlineCoins;
  const coinsBefore = db.save.coins;

  // 把战斗状态调整为“金萝卜+道具全清”并触发胜利
  scene.carrot.hp = scene.carrot.maxHp;
  for (const o of scene.obstacles) o.alive = false;
  scene.triggerWin();
  assert.ok(adManager.kickCalls.length >= 1, 'high-conversion win triggers rewarded reload kick');
  assert.equal(scene.completionState, 'pending');
  assert.equal(scene.rewardSummary.rewardCoins, 0, 'pending state must not display coins yet');
  assert.equal(db.save.coins, coinsBefore, 'no local coin credit before server confirmation');

  await scene.levelCompletePromise;
  assert.equal(scene.completionState, 'confirmed');
  assert.equal(scene.rewardSummary.rewardCoins, 460);
  assert.equal(scene.rewardSummary.firstClear, true);
  assert.equal(scene.winToken, 'wtok-1');
  assert.equal(scene.doubleClaimed, false);
  assert.equal(db.save.coins, 780, 'authoritative server coins applied');
  assert.equal(db.save.offlineCoins, offlineBefore, 'offline wallet untouched');
  assert.equal(captured.complete.levelToken, 'ltok-1');
  assert.equal(captured.complete.requestId, 'lvl_test_1');
  assert.equal('rewardCoins' in captured.complete, false, 'client must not send its own rewardCoins');
  assert.equal(captured.complete.stars, 3);

  // render result modal then tap double button
  scene.render(fakeCtx);
  assert.ok(scene.uiHitboxes.doubleBtn, 'double button shown after server-confirmed first clear');
  const b = scene.uiHitboxes.doubleBtn;
  scene.handleTap(b.x + b.w / 2, b.y + b.h / 2);
  assert.equal(adManager.showRewardedCalls[0], 'win_double_coins');
  assert.equal(scene.doublePending, true);
  await sleep(10);
  assert.equal(doubleCalls, 1);
  assert.equal(captured.double.winToken, 'wtok-1');
  assert.equal(captured.double.adIntentId, 'intent-9');
  assert.equal(captured.double.requestId, 'dbl_test_1');
  assert.equal(scene.doubleClaimed, true);
  assert.equal(scene.doubleAwardedCoins, 460);
  assert.equal(db.save.coins, 1240);
  scene.render(fakeCtx);
  assert.equal(scene.uiHitboxes.doubleBtn, undefined, 'double button hidden after claimed');
});

await test('BattleScene double timeout: sync state blocks rewatch; pending intent recovers later', async () => {
  let reconcileCalls = 0;
  const fakeNet = {
    online: true,
    hasSession: () => true,
    makeRequestId: (p) => `${p}_t2`,
    startLevel: async () => ({ ok: true, levelToken: 'ltok-2' }),
    completeLevel: async (databus) => {
      databus.applyServerProfile({ coins: 900 });
      return { ok: true, firstClear: true, rewardCoins: 200, winToken: 'wtok-2', stars: 2, goldenCarrot: false, allClear: false, user: { coins: 900 } };
    },
    claimDoubleWinReward: async (databus) => {
      databus.addPendingAdIntent({
        type: 'double',
        placement: 'win_double_coins',
        intentId: 'intent-t2',
        winToken: 'wtok-2',
        requestId: 'dbl_t2',
        createdAt: Date.now(),
        expiresAt: Date.now() + 600000,
      });
      return { ok: false, pending: true, timeout: true, code: 'AD_VERIFICATION_TIMEOUT', error: '广告奖励确认超时，请稍后重试' };
    },
    reconcilePendingAdIntents: async (databus) => {
      reconcileCalls += 1;
      databus.applyServerProfile({ coins: 1360 });
      databus.removePendingAdIntent('intent-t2');
      return { ok: true, recovered: [{ intentId: 'intent-t2', placement: 'win_double_coins', winToken: 'wtok-2', grantedCoins: 200 }], remaining: 0 };
    },
    refreshProfile: async () => ({ ok: true }),
    startEndlessRun: async () => ({ ok: false }),
    reportEndlessWave: async () => ({ ok: true }),
    finishEndlessRun: async () => ({ ok: true }),
  };
  const adManager = makeAdManager();
  const scene = new BattleScene(2, db, fakeNet, adManager, audio, () => {}, () => {}, {});
  scene.carrot.hp = scene.carrot.maxHp - 3;
  scene.triggerWin();
  await scene.levelCompletePromise;
  assert.equal(scene.completionState, 'confirmed');
  assert.equal(scene.rewardSummary.rewardCoins, 200);
  scene.render(fakeCtx);
  assert.ok(scene.uiHitboxes.doubleBtn);
  const b = scene.uiHitboxes.doubleBtn;
  scene.handleTap(b.x + b.w / 2, b.y + b.h / 2);
  await sleep(10);
  assert.equal(adManager.showRewardedCalls.length, 1);
  assert.equal(scene.doubleClaimed, false, 'must not mark claimed on timeout');
  assert.equal(scene.doubleAwardedCoins, 0);
  assert.equal(db.save.coins, 900, 'no local coins on unconfirmed double');
  assert.ok(scene.doubleMessage.indexOf('同步中') >= 0);
  assert.ok(db.getPendingAdIntent('win_double_coins'), 'pending double intent persisted');
  scene.render(fakeCtx);
  assert.ok(scene.uiHitboxes.doubleBtn, 'sync-state double button remains visible');

  // Tapping the sync-state button must reconcile instead of opening another ad.
  const b2 = scene.uiHitboxes.doubleBtn;
  scene.handleTap(b2.x + b2.w / 2, b2.y + b2.h / 2);
  await sleep(10);
  assert.equal(adManager.showRewardedCalls.length, 1, 'no repeated ad while reward is syncing');
  assert.equal(reconcileCalls, 1);
  assert.equal(scene.doubleClaimed, true);
  assert.equal(scene.doubleAwardedCoins, 200);
  assert.equal(db.save.coins, 1360);
  assert.equal(db.getPendingAdIntent('win_double_coins'), null);
  scene.render(fakeCtx);
  assert.equal(scene.uiHitboxes.doubleBtn, undefined, 'double button hidden after delayed recovery');
});

await test('BattleScene server rejection: replay zero reward + retryable failure path', async () => {
  let calls = 0;
  const fakeNet = {
    online: true,
    hasSession: () => true,
    makeRequestId: (p) => `${p}_t3`,
    startLevel: async () => ({ ok: true, levelToken: 'ltok-3' }),
    completeLevel: async () => {
      calls += 1;
      if (calls === 1) {
        return { ok: true, firstClear: false, rewardCoins: 0, winToken: null, levelId: 3, stars: 2, goldenCarrot: false, allClear: false, user: { coins: 900 } };
      }
      return { ok: false, timeout: true, code: 'TIMEOUT', error: '请求超时，请稍后重试' };
    },
    claimDoubleWinReward: async () => ({ ok: false }),
    refreshProfile: async () => ({ ok: true }),
    startLevel2: null,
    startEndlessRun: async () => ({ ok: false }),
    reportEndlessWave: async () => ({ ok: true }),
    finishEndlessRun: async () => ({ ok: true }),
  };
  const scene = new BattleScene(3, db, fakeNet, makeAdManager(), audio, () => {}, () => {}, {});
  scene.triggerWin();
  await scene.levelCompletePromise;
  assert.equal(scene.completionState, 'confirmed');
  assert.equal(scene.rewardSummary.firstClear, false);
  assert.equal(scene.rewardSummary.rewardCoins, 0);
  assert.equal(scene.winToken, '');
  scene.render(fakeCtx);
  assert.equal(scene.uiHitboxes.doubleBtn, undefined, 'no double button on replay');
  assert.equal(db.save.coins, 900, 'replay must not add coins');

  // 第二个场景：服务端超时 -> failed + retryable，不本地加币
  const scene2 = new BattleScene(4, db, fakeNet, makeAdManager(), audio, () => {}, () => {}, {});
  scene2.triggerWin();
  await scene2.levelCompletePromise;
  assert.equal(scene2.completionState, 'failed');
  assert.equal(scene2.completionRetryable, true);
  assert.equal(db.save.coins, 900, 'failed settlement adds no coins');
  scene2.render(fakeCtx);
  assert.ok(scene2.uiHitboxes.retryCompleteBtn, 'retry button shown for transient failure');
});

await test('BattleScene offline win: local wallet only, no server call, clear message', async () => {
  const fakeNet = {
    online: false,
    hasSession: () => false,
    makeRequestId: (p) => `${p}_off`,
    startLevel: async () => ({ ok: false, offline: true, code: 'OFFLINE', error: '网络不可用，已进入离线单机模式' }),
    completeLevel: async () => { throw new Error('must not be called offline'); },
    claimDoubleWinReward: async () => { throw new Error('must not be called offline'); },
    refreshProfile: async () => ({ ok: false }),
    startEndlessRun: async () => ({ ok: false, offline: true, error: '未登录或离线，本局无法进入无尽联机榜' }),
    reportEndlessWave: async () => ({ ok: false }),
    finishEndlessRun: async () => { throw new Error('must not be called offline'); },
  };
  const scene = new BattleScene(5, db, fakeNet, makeAdManager(), audio, () => {}, () => {}, {});
  await scene.levelStartPromise;
  const offlineBefore = db.save.offlineCoins;
  const serverBefore = db.save.coins;
  scene.carrot.hp = scene.carrot.maxHp;
  for (const o of scene.obstacles) o.alive = false;
  scene.triggerWin();
  await scene.levelCompletePromise;
  assert.equal(scene.completionState, 'local');
  assert.equal(scene.rewardSummary.source, 'offline');
  assert.equal(scene.rewardSummary.rewardCoins, 300);
  assert.equal(db.save.coins, serverBefore, 'server wallet untouched offline');
  assert.equal(db.save.offlineCoins, offlineBefore + 300, 'offline reward goes to offline wallet');
  scene.render(fakeCtx);
  assert.equal(scene.uiHitboxes.doubleBtn, undefined, 'no double ad button offline');
});

await test('BattleScene endless online: waits run token, reports wave progress, uses server finish result', async () => {
  const prog = [];
  const fin = [];
  let resolveRun;
  const runReady = new Promise((r) => { resolveRun = r; });
  const fakeNet = {
    online: true,
    hasSession: () => true,
    makeRequestId: (p) => `${p}_e_${prog.length + fin.length + Math.random()}`,
    startLevel: async () => ({ ok: false }),
    completeLevel: async () => ({ ok: false }),
    claimDoubleWinReward: async () => ({ ok: false }),
    refreshProfile: async () => ({ ok: true }),
    startEndlessRun: async () => {
      await runReady;
      return { ok: true, runToken: 'run-e1', startedAt: 1, expiresAt: 2 };
    },
    reportEndlessWave: async (databus, runToken, wave, requestId) => {
      prog.push({ runToken, wave, requestId });
      return { ok: true, wave };
    },
    finishEndlessRun: async (databus, waves, runToken, stats, requestId) => {
      fin.push({ waves, runToken, stats, requestId });
      databus.applyServerProfile({ coins: 1500, weeklyEndlessBest: 3 });
      return { ok: true, waves, rewardCoins: 50, user: { coins: 1500, weeklyEndlessBest: 3 } };
    },
  };
  const scene = new BattleScene(24, db, fakeNet, makeAdManager(), audio, () => {}, () => {}, { endless: true });
  const offlineBefore = db.save.offlineCoins;
  scene.lastClearedWave = 3;
  scene.waveIndex = 3;
  scene.queueEndlessProgress(1);
  scene.queueEndlessProgress(2);
  scene.queueEndlessProgress(3);
  resolveRun();
  scene.adUsedThisRun = true;
  scene.triggerLose();
  assert.equal(scene.endlessFinalizeState, 'pending');
  await scene.endlessFinalizePromise;
  assert.deepEqual(prog.map((p) => p.wave), [1, 2, 3]);
  assert.ok(prog.every((p) => p.runToken === 'run-e1'));
  assert.equal(fin.length, 1);
  assert.equal(fin[0].waves, 3);
  assert.equal(fin[0].runToken, 'run-e1');
  assert.equal(scene.endlessFinalizeState, 'confirmed');
  assert.equal(scene.rewardSummary.source, 'server');
  assert.equal(scene.rewardSummary.rewardCoins, 50);
  assert.equal(db.save.coins, 1500);
  assert.equal(db.save.offlineCoins, offlineBefore, 'online endless must not credit offline wallet');
  scene.render(fakeCtx);
});

await test('BattleScene endless: lost progress response is realigned from serverWave and finished once', async () => {
  db.save.pendingSettlements = [];
  const finishCalls = [];
  const fakeNet = {
    online: true,
    hasSession: () => true,
    makeRequestId: (p) => `${p}_realign_1`,
    startLevel: async () => ({ ok: false }),
    completeLevel: async () => ({ ok: false }),
    claimDoubleWinReward: async () => ({ ok: false }),
    refreshProfile: async () => ({ ok: true }),
    startEndlessRun: async () => ({ ok: true, runToken: 'run-realign', startedAt: 1, expiresAt: Date.now() + 60000 }),
    reportEndlessWave: async () => ({ ok: false, timeout: true }),
    finishEndlessRun: async (databus, waves) => {
      finishCalls.push(waves);
      if (waves === 1) {
        return { ok: false, code: 'ENDLESS_WAVES_MISMATCH', serverWave: 2, error: 'waves must match the last server-verified wave' };
      }
      databus.applyServerProfile({ coins: 1000, weeklyEndlessBest: 2 });
      return { ok: true, waves: 2, rewardCoins: 50, deferredCoins: 0, user: { coins: 1000, weeklyEndlessBest: 2 } };
    },
  };
  const scene = new BattleScene(24, db, fakeNet, makeAdManager(), audio, () => {}, () => {}, { endless: true });
  await scene.endlessStartPromise;
  scene.lastClearedWave = 2;
  scene.waveIndex = 2;
  scene.endlessConfirmedWave = 1;
  scene.endlessReportError = '第 2 波进度响应丢失';
  scene.adUsedThisRun = true;
  scene.triggerLose();
  await scene.endlessFinalizePromise;
  assert.deepEqual(finishCalls, [1, 2], 'must retry once with the server-reported lastWave');
  assert.equal(scene.endlessFinalizeState, 'confirmed');
  assert.equal(scene.rewardSummary.rewardCoins, 50);
  assert.equal(scene.rewardSummary.confirmedWaves, 2);
  assert.equal(db.save.coins, 1000);
  assert.equal(db.getPendingSettlements().some((x) => x.type === 'endless'), false);
});

await test('BattleScene counts a failed level without revive when leaving, but not after revive ad use', async () => {
  const makeNet = () => ({
    online: true,
    hasSession: () => true,
    makeRequestId: (p) => `${p}_leave`,
    startLevel: async () => ({ ok: false }),
    completeLevel: async () => ({ ok: false }),
    refreshProfile: async () => ({ ok: true }),
  });
  const ad1 = makeAdManager();
  let exited = 0;
  const scene1 = new BattleScene(3, db, makeNet(), ad1, audio, () => { exited += 1; }, () => {}, {});
  scene1.triggerLose();
  scene1.render(fakeCtx);
  assert.ok(scene1.uiHitboxes.homeBtn);
  const b1 = scene1.uiHitboxes.homeBtn;
  scene1.handleTap(b1.x + b1.w / 2, b1.y + b1.h / 2);
  assert.equal(exited, 1);
  assert.deepEqual(ad1.maybeShowInterstitialCalls, [3], 'failed level without revive counts for interstitial on leave');

  const ad2 = makeAdManager();
  const scene2 = new BattleScene(3, db, makeNet(), ad2, audio, () => {}, () => {}, {});
  scene2.adUsedThisRun = true;
  scene2.triggerLose();
  scene2.render(fakeCtx);
  const b2 = scene2.uiHitboxes.homeBtn;
  scene2.handleTap(b2.x + b2.w / 2, b2.y + b2.h / 2);
  assert.deepEqual(ad2.maybeShowInterstitialCalls, [], 'level that used revive ad is not counted as no-revive failure');
});

await test('BattleScene pauses combat while interstitialState is showing', async () => {
  const fakeNet = {
    online: true,
    hasSession: () => true,
    makeRequestId: (p) => `${p}_pause`,
    startLevel: async () => ({ ok: false }),
    completeLevel: async () => ({ ok: false }),
    refreshProfile: async () => ({ ok: true }),
  };
  const ad = makeAdManager();
  ad.isShowingAd = false;
  ad.interstitialState = 'showing';
  const scene = new BattleScene(1, db, fakeNet, ad, audio, () => {}, () => {}, {});
  const timeBefore = scene.time;
  const cooldownBefore = scene.waveCooldown;
  scene.waveState = 'intermission';
  scene.enemies = [];
  scene.update(1);
  assert.equal(scene.time, timeBefore, 'battle time must not advance while interstitial is showing');
  assert.equal(scene.waveCooldown, cooldownBefore, 'wave cooldown must not advance while interstitial is showing');

  ad.interstitialState = 'idle';
  scene.update(1);
  assert.ok(scene.time > timeBefore, 'combat resumes after interstitial closes');
});

await test('BattleScene keeps revive button clickable when ad failed/loading, instead of hiding it', async () => {
  const dbBefore = db.save.coins;
  const fakeNet = {
    online: true,
    hasSession: () => true,
    makeRequestId: (p) => `${p}_revive`,
    startLevel: async () => ({ ok: false, offline: true }),
    completeLevel: async () => ({ ok: false }),
    refreshProfile: async () => ({ ok: true }),
  };
  const adManager = makeAdManager();
  adManager.isRewardedAvailable = () => false;
  adManager.canOfferRewarded = () => true;
  adManager.isRewardedLoading = () => false;
  const scene = new BattleScene(1, db, fakeNet, adManager, audio, () => {}, () => {}, {});
  scene.triggerLose();
  scene.render(fakeCtx);
  assert.ok(scene.uiHitboxes.reviveBtn, 'revive entry remains visible when ad is failed but retryable');
  const b = scene.uiHitboxes.reviveBtn;
  scene.handleTap(b.x + b.w / 2, b.y + b.h / 2);
  assert.equal(adManager.showRewardedCalls[adManager.showRewardedCalls.length - 1], 'battle_revive');
  assert.equal(scene.adUsedThisRun, true);
  assert.equal(db.save.coins, dbBefore, 'revive does not touch server/offline coin wallet');
});

await test('BattleScene endless offline: explicit not-ranked message + offline wallet reward', async () => {
  const fakeNet = {
    online: false,
    hasSession: () => false,
    makeRequestId: (p) => `${p}_eo`,
    startLevel: async () => ({ ok: false }),
    completeLevel: async () => ({ ok: false }),
    claimDoubleWinReward: async () => ({ ok: false }),
    refreshProfile: async () => ({ ok: false }),
    startEndlessRun: async () => ({ ok: false, offline: true, code: 'OFFLINE', error: '离线单机模式，未连接服务器' }),
    reportEndlessWave: async () => ({ ok: false }),
    finishEndlessRun: async () => { throw new Error('must not be called'); },
  };
  const scene = new BattleScene(24, db, fakeNet, makeAdManager(), audio, () => {}, () => {}, { endless: true });
  const offlineBefore = db.save.offlineCoins;
  scene.lastClearedWave = 2;
  scene.adUsedThisRun = true;
  scene.triggerLose();
  await scene.endlessFinalizePromise;
  assert.equal(scene.endlessFinalizeState, 'offline');
  assert.equal(scene.rewardSummary.source, 'offline');
  assert.equal(scene.rewardSummary.rewardCoins, 50);
  assert.equal(db.save.offlineCoins, offlineBefore + 50);
  assert.ok(scene.endlessFinalizeMessage.indexOf('未计入联机榜') >= 0 || scene.endlessFinalizeMessage.indexOf('无法进入') >= 0);
  scene.render(fakeCtx);
});

await test('BattleScene pending double sync: terminal intent shows retry toast without crediting coins', async () => {
  const fakeNet = {
    online: true,
    hasSession: () => true,
    makeRequestId: (p) => `${p}_term`,
    startLevel: async () => ({ ok: true, levelToken: 'ltok-term' }),
    completeLevel: async (databus) => {
      databus.applyServerProfile({ coins: 700 });
      return {
        ok: true, firstClear: true, rewardCoins: 180, winToken: 'wtok-term',
        stars: 2, goldenCarrot: false, allClear: false, user: { coins: 700 },
      };
    },
    claimDoubleWinReward: async () => ({ ok: false }),
    reconcilePendingAdIntents: async (databus) => {
      databus.removePendingAdIntent('intent-term');
      return {
        ok: true,
        recovered: [],
        terminal: [{ intentId: 'intent-term', placement: 'win_double_coins', status: 'expired' }],
        remaining: 0,
      };
    },
    refreshProfile: async () => ({ ok: true }),
    startEndlessRun: async () => ({ ok: false }),
    reportEndlessWave: async () => ({ ok: true }),
    finishEndlessRun: async () => ({ ok: true }),
  };
  const adManager = makeAdManager();
  const scene = new BattleScene(2, db, fakeNet, adManager, audio, () => {}, () => {}, {});
  scene.carrot.hp = scene.carrot.maxHp - 3;
  scene.triggerWin();
  await scene.levelCompletePromise;
  assert.equal(scene.completionState, 'confirmed');
  assert.equal(scene.winToken, 'wtok-term');

  db.save.pendingAdIntents = [];
  db.addPendingAdIntent({
    type: 'double',
    placement: 'win_double_coins',
    intentId: 'intent-term',
    winToken: 'wtok-term',
    requestId: 'dbl_term',
    createdAt: Date.now(),
    expiresAt: Date.now() + 600000,
  });
  scene.render(fakeCtx);
  const b = scene.uiHitboxes.doubleBtn;
  assert.ok(b, 'pending double ad keeps sync button visible');
  __wxMock.toasts.length = 0;
  const coinsBefore = db.save.coins;
  scene.handleTap(b.x + b.w / 2, b.y + b.h / 2);
  await sleep(10);
  assert.equal(adManager.showRewardedCalls.length, 0, 'terminal cleanup must not start another ad');
  assert.equal(scene.doubleClaimed, false, 'terminal cleanup must not mark double as claimed');
  assert.equal(scene.doubleAwardedCoins, 0, 'terminal cleanup must not grant local double coins');
  assert.equal(db.save.coins, coinsBefore, 'terminal cleanup must not credit coins locally');
  assert.equal(scene.doubleMessage, '该广告奖励已失效，请重新尝试');
  assert.ok(__wxMock.toasts.some((t) => String(t.title) === '该广告奖励已失效，请重新尝试'),
    'terminal cleanup shows retry toast');
  assert.equal(db.getPendingAdIntent('win_double_coins'), null, 'terminal pending intent cleared by reconcile');
});

const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n=== ${results.length - failed.length}/${results.length} passed ===`);
if (failed.length) {
  for (const f of failed) console.log('FAILED:', f[1], '\n', f[2]);
  process.exit(1);
}
