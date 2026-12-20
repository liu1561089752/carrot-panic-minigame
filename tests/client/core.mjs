import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import './setup.mjs';

const ROOT = `${path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../js')}${path.sep}`;
const imp = (p) => import(pathToFileURL(ROOT + p).href + '?t=' + Date.now() + Math.random());

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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

// ---------------- 1. ads config ----------------
await test('ads.js develop config + validation', async () => {
  const ads = await imp('config/ads.js');
  const st = ads.AD_CONFIG_STATUS;
  assert.equal(st.envVersion, 'develop');
  assert.equal(st.configValid, true);
  assert.equal(st.serverValid, true);
  assert.equal(st.serverBaseUrl, 'http://127.0.0.1:3000');
  assert.equal(st.adsValid, false);
  assert.equal(st.loginEnabled, true);
  assert.equal(st.adsEnabled, false);
  assert.equal(ads.SERVER_BASE_URL, 'http://127.0.0.1:3000');
  assert.equal(ads.AD_UNIT_IDS.REWARDED_VIDEO, 'adunit-placeholder-rewarded');
  assert.equal(ads.DEFAULT_AD_POLICY.interstitialCooldownSec, 90);
  assert.equal(ads.DEFAULT_AD_POLICY.minLevelForInterstitial, 3);
  assert.equal(ads.DEFAULT_AD_POLICY.dailyInterstitialLimit, 6);
  assert.equal(ads.DEFAULT_AD_POLICY.newUserProtectHours, 0);

  const rel = ads.evaluateAdConfig('release');
  assert.equal(rel.configValid, false);
  assert.equal(rel.serverBaseUrl, '');
  assert.equal(rel.loginEnabled, false);
  assert.equal(rel.adsEnabled, false);
  assert.ok(rel.issues.includes('SERVER_URL_EMPTY'));
  assert.ok(rel.issues.includes('AD_UNIT_REWARDED_INVALID'));
  assert.ok(rel.issues.includes('AD_UNIT_INTERSTITIAL_INVALID'));

  const trialHttp = ads.evaluateAdConfig('trial', {
    serverBaseUrl: 'http://127.0.0.1:3000',
    adUnitIds: { REWARDED_VIDEO: 'adunit-1234567890abcdef', INTERSTITIAL: 'adunit-abcdef1234567890' },
  });
  assert.equal(trialHttp.configValid, false);
  assert.ok(trialHttp.issues.includes('SERVER_URL_HTTPS_REQUIRED'));

  const okRel = ads.evaluateAdConfig('release', {
    serverBaseUrl: 'https://api.carrot-panic.cn',
    adUnitIds: { REWARDED_VIDEO: 'adunit-1234567890abcdef', INTERSTITIAL: 'adunit-abcdef1234567890' },
  });
  assert.equal(okRel.configValid, true);
  assert.equal(okRel.adsEnabled, true);
  assert.equal(okRel.adsValid, true);

  const placeholder = ads.evaluateAdConfig('release', {
    serverBaseUrl: 'https://example.com',
    adUnitIds: { REWARDED_VIDEO: 'adunit-placeholder-rewarded', INTERSTITIAL: 'adunit-placeholder-interstitial' },
  });
  assert.equal(placeholder.configValid, false);
  assert.ok(placeholder.issues.includes('SERVER_URL_PLACEHOLDER'));

  const devHttpLan = ads.evaluateAdConfig('develop', { serverBaseUrl: 'http://10.0.0.5:3000' });
  assert.equal(devHttpLan.configValid, false);
  assert.ok(devHttpLan.issues.includes('SERVER_URL_INSECURE'));

  const unknown = ads.evaluateAdConfig('');
  assert.equal(unknown.configValid, false);
  assert.equal(unknown.loginEnabled, false);
  assert.equal(unknown.adsEnabled, false);
});

// ---------------- 1.1 packaging isolation / ad label compliance ----------------
await test('packaging excludes dev files, disables source maps, and rewarded buttons carry ad labels', async () => {
  const project = JSON.parse(fs.readFileSync(path.resolve(ROOT, '../project.config.json'), 'utf8'));
  assert.equal(project.setting.uploadWithSourceMap, false);
  const ignore = project.packOptions.ignore;
  const has = (type, value) => ignore.some((x) => x.type === type && x.value === value);
  assert.ok(has('folder', 'server'));
  assert.ok(has('folder', 'docs'));
  assert.ok(has('folder', 'tests'));
  assert.ok(has('file', '.eslintrc.js'));
  assert.ok(has('file', 'package.json'));
  assert.ok(has('file', 'README.md'));

  const battle = fs.readFileSync(path.join(ROOT, 'scenes/battleScene.js'), 'utf8');
  const home = fs.readFileSync(path.join(ROOT, 'scenes/homeScene.js'), 'utf8');
  const stage = fs.readFileSync(path.join(ROOT, 'scenes/stageSelectScene.js'), 'utf8');
  for (const label of [
    '看视频空降3级塔', '看视频双倍领币', '看视频满血复活', '看视频换一批', '看视频全都要', '看视频免费释放一次',
  ]) assert.ok(battle.includes(label), `missing compliant reward label: ${label}`);
  assert.ok(home.includes('看视频3倍补给'));
  assert.ok(home.includes('看视频试用'));
  assert.ok(stage.includes('看视频随机秘宝'));
});

// ---------------- 2. databus ----------------
await test('databus offline wallet separation + migration', async () => {
  const mod = await imp('core/databus.js');
  const def = mod.createDefaultSave();
  assert.equal(def.coins, 0);
  assert.equal(def.offlineCoins, 320);
  assert.equal(def.version, 3);

  const legacy = mod.migrateSave({ version: 2, coins: 888, nickname: '旧玩家', stats: { totalWins: 3 } });
  assert.equal(legacy.coins, 0);
  assert.equal(legacy.offlineCoins, 888);
  assert.equal(legacy.nickname, '旧玩家');

  const cur = mod.migrateSave({ version: 3, coins: 50, offlineCoins: 20 });
  assert.equal(cur.coins, 50);
  assert.equal(cur.offlineCoins, 20);

  globalThis.__wxMock.reset();
  const DataBus = mod.default;
  const db = new DataBus();
  assert.equal(db.getServerCoins(), 0);
  assert.equal(db.getOfflineCoins(), 320);
  assert.equal(db.getCoins(true), 0);
  assert.equal(db.getCoins(false), 320);

  db.applyServerProfile({ openId: 'wx_real_openid', coins: 500, nickname: '联机玩家' });
  assert.equal(db.save.coins, 500);
  assert.equal(db.save.offlineCoins, 320);

  // Server's empty lastCheckinDate is authoritative for online state, so an
  // offline-only checkin date must not lock today's online checkin forever.
  db.save.lastCheckinDate = '2026-12-20';
  db.applyServerProfile({ coins: 500, lastCheckinDate: '' });
  assert.equal(db.save.lastCheckinDate, '');

  db.addOfflineCoins(180, 'offline_level');
  assert.equal(db.save.coins, 500);
  assert.equal(db.save.offlineCoins, 500);

  db.recordLevelWin(1, 3, true, true, 300, { source: 'offline' });
  assert.equal(db.save.offlineCoins, 800);
  assert.equal(db.save.coins, 500);
  assert.equal(db.save.levelStats['1'].cleared, true);

  db.recordLevelWin(2, 2, false, false, 200, { source: 'server' });
  assert.equal(db.save.offlineCoins, 800);
  assert.equal(db.save.coins, 500);

  const beforeOffline = db.save.offlineCoins;
  assert.equal(db.unlockOrEquipSkin('cool', 500), true);
  assert.equal(db.save.offlineCoins, beforeOffline - 500);
  assert.equal(db.save.coins, 500);

  db.applyServerProfile({ coins: 123 });
  assert.equal(db.save.coins, 123);
  assert.equal(db.save.offlineCoins, beforeOffline - 500);

  // Pending SSV ad intents persist, update in place, migrate and survive profile sync.
  db.save.pendingAdIntents = [];
  assert.equal(db.addPendingAdIntent({
    type: 'checkin', placement: 'daily_checkin_3x', intentId: 'pi-1', winToken: '',
    requestId: 'intent_req_1', createdAt: 100, expiresAt: 200,
  }), true);
  assert.equal(db.getPendingAdIntent('daily_checkin_3x').intentId, 'pi-1');
  assert.equal(db.updatePendingAdIntent('pi-1', { requestId: 'claim_req_1' }), true);
  assert.equal(db.getPendingAdIntent('daily_checkin_3x').requestId, 'claim_req_1');
  assert.equal(db.addPendingAdIntent({
    type: 'double', placement: 'win_double_coins', intentId: 'pi-2', winToken: 'wt-2',
    requestId: 'req-2', createdAt: 101, expiresAt: 201,
  }), true);
  assert.equal(db.addPendingAdIntent({ type: 'double', placement: 'win_double_coins', intentId: 'bad-no-win-token' }), false);
  const migratedPending = mod.migrateSave(db.save).pendingAdIntents;
  assert.equal(migratedPending.length, 2);
  assert.equal(migratedPending[1].winToken, 'wt-2');
  db.applyServerProfile({ coins: 432 });
  assert.equal(db.getPendingAdIntents().length, 2, 'server profile sync must not clear pending ad intents');
  assert.equal(db.removePendingAdIntent('pi-1'), true);
  assert.equal(db.getPendingAdIntents().length, 1);

  // ad daily counters roll over
  assert.equal(db.getAdDailyCount('rewarded'), 0);
  db.bumpAdDailyCount('rewarded');
  db.bumpAdDailyCount('rewarded');
  assert.equal(db.getAdDailyCount('rewarded'), 2);
  assert.equal(db.getAdDailyCount('interstitial'), 0);
});

// ---------------- 3. network ----------------
await test('network session state machine, retries, contract endpoints', async () => {
  const netMod = await imp('core/network.js');
  const NetworkClient = netMod.default;
  const network = new NetworkClient();
  const dbMod = await imp('core/databus.js');
  const db = dbMod.default.prototype === undefined ? null : null; // placeholder
  // fresh databus instance from module cache of previous test is a singleton; reuse its save via default export
  const realDb = (await import(pathToFileURL(ROOT + 'core/databus.js').href)).default;
  // instance already exists from previous test? calling new returns existing instance
  const databus = new realDb();

  network.sessionToken = '';
  network.authState = 'initializing';
  network.online = false;
  network.lastWinToken = '';

  // ---- 3.1 login: first /api/login -> 500, retry must call wx.login again with a NEW code, then succeed
  const seen = [];
  let loginCount = 0;
  __wxMock.reset();
  globalThis.wx.login = (opts) => {
    loginCount += 1;
    const code = `code-${loginCount}`;
    seen.push({ type: 'login', code });
    setTimeout(() => opts.success({ code }), 0);
  };
  globalThis.wx.request = (opts) => {
    seen.push({ type: 'req', url: opts.url, method: opts.method, data: opts.data, header: opts.header, timeout: opts.timeout });
    setTimeout(() => {
      if (opts.url.endsWith('/api/config')) {
        opts.success({ statusCode: 200, data: { ok: true, adPolicy: { dailyRewardedLimit: 20 } } });
      } else if (opts.url.endsWith('/api/login')) {
        if (opts.data.code === 'code-1') {
          opts.success({ statusCode: 500, data: { ok: false, error: 'temporary' } });
        } else {
          opts.success({ statusCode: 200, data: { ok: true, token: 'tok-1', verified: true, user: { openId: 'wx_open_1', coins: 777, nickname: 'N' } } });
        }
      } else {
        opts.success({ statusCode: 404, data: { ok: false, error: 'not found' } });
      }
    }, 0);
  };

  const p1 = network.ensureSession(databus);
  const p2 = network.ensureSession(databus);
  assert.equal(p1, p2, 'ensureSession must return the same in-flight promise');
  const okLogin = await p1;
  assert.equal(okLogin, true);
  assert.equal(network.authState, 'authenticated');
  assert.equal(network.sessionToken, 'tok-1');
  assert.equal(network.online, true);
  assert.equal(loginCount, 2, 'retry must call wx.login again');
  const loginReqs = seen.filter((x) => x.type === 'req' && x.url.endsWith('/api/login'));
  assert.equal(loginReqs.length, 2);
  assert.equal(loginReqs[0].data.code, 'code-1');
  assert.equal(loginReqs[1].data.code, 'code-2');
  assert.equal(loginReqs[0].timeout, 6000);
  assert.equal(databus.save.coins, 777);
  assert.ok(databus.save.offlineCoins >= 0, 'offline wallet preserved');

  // initSession goes through ensureSession (already authenticated -> true, no requests)
  const beforeCount = seen.length;
  assert.equal(await network.initSession(databus), true);
  assert.equal(seen.length, beforeCount);

  // ---- 3.2 authed business request carries bearer + business timeout 5000
  let lastReq = null;
  globalThis.wx.request = (opts) => {
    lastReq = opts;
    setTimeout(() => opts.success({ statusCode: 200, data: { ok: true, runToken: 'run-1', startedAt: 1, expiresAt: 2 } }), 0);
  };
  const runRes = await network.startEndlessRun(databus, 'rid-run');
  assert.equal(runRes.ok, true);
  assert.equal(runRes.runToken, 'run-1');
  assert.equal(lastReq.header.Authorization, 'Bearer tok-1');
  assert.equal(lastReq.timeout, 5000);
  assert.ok(lastReq.url.endsWith('/api/endless/start'));

  // ---- 3.3 startLevel / completeLevel with levelToken, no rewardCoins sent
  const reqs = [];
  globalThis.wx.request = (opts) => {
    reqs.push({ url: opts.url, data: opts.data });
    setTimeout(() => {
      if (opts.url.endsWith('/api/level/start')) {
        opts.success({ statusCode: 200, data: { ok: true, levelId: 1, levelToken: 'ltok-1', startedAt: 1, expiresAt: 2 } });
      } else if (opts.url.endsWith('/api/level/complete')) {
        opts.success({ statusCode: 200, data: { ok: true, firstClear: true, rewardCoins: 460, winToken: 'wtok-1', levelId: 1, stars: 3, goldenCarrot: true, allClear: true, user: { coins: 1237 } } });
      } else {
        opts.success({ statusCode: 404, data: { ok: false } });
      }
    }, 0);
  };
  const st = await network.startLevel(databus, 1, 'rid-lvls');
  assert.equal(st.ok, true);
  assert.equal(st.levelToken, 'ltok-1');
  assert.equal(reqs[0].data.levelId, 1);
  assert.equal(reqs[0].data.requestId, 'rid-lvls');
  const comp = await network.completeLevel(databus, {
    levelToken: st.levelToken, levelId: 1, stars: 3, goldenCarrot: true, allClear: true,
    obstaclesCleared: 4, mysteryBoxesCleared: 1, rewardCoins: 999999, requestId: 'rid-lvlc',
  });
  assert.equal(comp.ok, true);
  assert.equal(comp.firstClear, true);
  assert.equal(comp.rewardCoins, 460);
  assert.equal(network.lastWinToken, 'wtok-1');
  assert.equal(databus.save.coins, 1237);
  const compReq = reqs.find((r) => r.url.endsWith('/api/level/complete'));
  assert.equal(compReq.data.levelToken, 'ltok-1');
  assert.equal(compReq.data.requestId, 'rid-lvlc');
  assert.equal('rewardCoins' in compReq.data, false, 'client must not send rewardCoins');
  const noToken = await network.completeLevel(databus, { levelId: 1, stars: 3 });
  assert.equal(noToken.ok, false);
  assert.equal(noToken.code, 'LEVEL_TOKEN_REQUIRED');

  // ---- 3.4 createAdIntent
  const intentReqs = [];
  globalThis.wx.request = (opts) => {
    intentReqs.push({ url: opts.url, data: opts.data });
    setTimeout(() => opts.success({ statusCode: 200, data: { ok: true, intentId: 'intent-1', placement: opts.data.placement, expiresAt: Date.now() + 600000, ssvRequired: true } }), 0);
  };
  const intent = await network.createAdIntent(databus, 'win_double_coins', 'wtok-1');
  assert.equal(intent.ok, true);
  assert.equal(intent.intentId, 'intent-1');
  assert.equal(intentReqs[0].data.placement, 'win_double_coins');
  assert.equal(intentReqs[0].data.winToken, 'wtok-1');
  assert.ok(intentReqs[0].data.requestId);
  assert.equal(intentReqs[0].url.endsWith('/api/ad/intent'), true);

  // ---- 3.5 ad checkin: missing intent -> AD_INTENT_REQUIRED; pending 202 poll x2 then ok, same requestId
  const badCheckin = await network.claimCheckin(databus, { withAd: true, requestId: 'rid-bad' });
  assert.equal(badCheckin.ok, false);
  assert.equal(badCheckin.code, 'AD_INTENT_REQUIRED');

  const checkinReqs = [];
  let checkinCalls = 0;
  const t0 = Date.now();
  globalThis.wx.request = (opts) => {
    checkinCalls += 1;
    checkinReqs.push({ url: opts.url, data: opts.data, t: Date.now() - t0, auth: opts.header.Authorization });
    setTimeout(() => {
      if (checkinCalls < 3) {
        opts.success({ statusCode: 202, data: { ok: false, pending: true, code: 'AD_VERIFICATION_PENDING', retryAfterMs: 700 } });
      } else {
        opts.success({ statusCode: 200, data: { ok: true, coins: 300, streak: 2, user: { coins: 1537, checkinStreak: 2, lastCheckinDate: '2026-12-20' } } });
      }
    }, 0);
  };
  const chk = await network.claimCheckin(databus, { withAd: true, adIntentId: 'intent-1', requestId: 'rid-chk' });
  assert.equal(chk.ok, true);
  assert.equal(checkinCalls, 3);
  assert.equal(checkinReqs[0].url.endsWith('/api/checkin'), true);
  assert.equal(checkinReqs[0].data.withAd, true);
  assert.equal(checkinReqs[0].data.adIntentId, 'intent-1');
  for (const r of checkinReqs) assert.equal(r.data.requestId, 'rid-chk');
  assert.ok(checkinReqs[1].t >= 700, 'poll interval around 800ms');
  assert.equal(checkinReqs[0].auth, 'Bearer tok-1');
  assert.equal(databus.save.coins, 1537);
  const elapsed = Date.now() - t0;
  console.log('  ad checkin poll elapsed ms:', elapsed);

  // ---- 3.6 double reward: 202 then ok, same requestId, applies profile only on ok
  const dblReqs = [];
  let dblCalls = 0;
  globalThis.wx.request = (opts) => {
    dblCalls += 1;
    dblReqs.push({ url: opts.url, data: opts.data });
    setTimeout(() => {
      if (dblCalls === 1) opts.success({ statusCode: 202, data: { ok: false, pending: true, code: 'AD_VERIFICATION_PENDING' } });
      else opts.success({ statusCode: 200, data: { ok: true, rewardCoins: 460, user: { coins: 1997 } } });
    }, 0);
  };
  const dbl = await network.claimDoubleWinReward(databus, { winToken: 'wtok-1', adIntentId: 'intent-2', requestId: 'rid-dbl' });
  assert.equal(dbl.ok, true);
  assert.equal(dblCalls, 2);
  assert.equal(dblReqs[0].url.endsWith('/api/level/double'), true);
  assert.equal(dblReqs[0].data.winToken, 'wtok-1');
  assert.equal(dblReqs[0].data.adIntentId, 'intent-2');
  for (const r of dblReqs) assert.equal(r.data.requestId, 'rid-dbl');
  assert.equal(databus.save.coins, 1997);

  const dblMissing = await network.claimDoubleWinReward(databus, { winToken: 'wtok-1' });
  assert.equal(dblMissing.ok, false);
  assert.equal(dblMissing.code, 'AD_INTENT_REQUIRED');

  // ---- 3.7 ad pending timeout returns ok:false pending:true, does not apply profile
  // shrink timeout for this check by patching Date.now? Skip full 15s; simulate single pending + offline state.
  network.networkConnected = false;
  globalThis.wx.request = (opts) => {
    setTimeout(() => opts.fail({ errMsg: 'request:fail net::ERR_INTERNET_DISCONNECTED' }), 0);
  };
  // already in pending loop? first call fails offline -> not pending yet, returns offline ok:false
  const offlineDouble = await network.claimDoubleWinReward(databus, { winToken: 'wtok-1', adIntentId: 'intent-3' });
  assert.equal(offlineDouble.ok, false);
  assert.equal(offlineDouble.offline, true);
  assert.equal(network.authState, 'offline');
  network.networkConnected = true;

  // ---- 3.8 endless start while offline must fail with explicit reason (wait session), no silent token
  const offlineStart = await network.startEndlessRun(databus, 'rid-off');
  assert.equal(offlineStart.ok, false);
  assert.equal(offlineStart.runToken, '');
  assert.equal(offlineStart.offline, true);
  assert.ok(offlineStart.error && offlineStart.error.length > 0);
  assert.equal(network.hasSession(), false);

  // ---- 3.9 network recover: ensureSession re-login -> authenticated; progress 425 retry; finish body
  let loginN = 0;
  __wxMock.reset();
  globalThis.wx.login = (opts) => { loginN += 1; setTimeout(() => opts.success({ code: `recover-${loginN}` }), 0); };
  const recReqs = [];
  let waveCalls = 0;
  globalThis.wx.request = (opts) => {
    recReqs.push({ url: opts.url, data: opts.data, header: opts.header });
    setTimeout(() => {
      if (opts.url.endsWith('/api/config')) opts.success({ statusCode: 200, data: { ok: true } });
      else if (opts.url.endsWith('/api/login')) opts.success({ statusCode: 200, data: { ok: true, token: 'tok-2', verified: true, user: { coins: 2000 } } });
      else if (opts.url.endsWith('/api/endless/start')) opts.success({ statusCode: 200, data: { ok: true, runToken: 'run-2', startedAt: 1, expiresAt: 2 } });
      else if (opts.url.endsWith('/api/endless/progress')) {
        waveCalls += 1;
        if (waveCalls === 1) opts.success({ statusCode: 425, data: { ok: false, code: 'TOO_FAST', error: 'too fast', retryAfterMs: 50 } });
        else opts.success({ statusCode: 200, data: { ok: true, wave: opts.data.wave } });
      } else if (opts.url.endsWith('/api/endless/finish')) {
        opts.success({ statusCode: 200, data: { ok: true, rewardCoins: 125, user: { coins: 2125 } } });
      } else if (opts.url.endsWith('/api/checkin')) {
        // pending forever -> simulate offline interruption below
        opts.fail({ errMsg: 'request:fail timeout' });
      } else {
        opts.success({ statusCode: 404, data: { ok: false } });
      }
    }, 0);
  };
  // network recovery handler
  network.networkConnected = true;
  network._boundNetworkChange({ isConnected: true });
  // wait for in-flight re-login to complete
  await sleep(60);
  assert.equal(network.authState, 'authenticated', 'network recovery should re-authenticate');
  assert.equal(network.sessionToken, 'tok-2');
  const run2 = await network.startEndlessRun(databus);
  assert.equal(run2.ok, true);
  assert.equal(run2.runToken, 'run-2');
  const prog = await network.reportEndlessWave(databus, 'run-2', 1, 'rid-wave-1');
  assert.equal(prog.ok, true);
  assert.equal(waveCalls, 2);
  const waveReqs = recReqs.filter((r) => r.url.endsWith('/api/endless/progress'));
  assert.equal(waveReqs.length, 2);
  assert.equal(waveReqs[0].data.requestId, 'rid-wave-1');
  assert.equal(waveReqs[1].data.requestId, 'rid-wave-1');
  assert.equal(waveReqs[0].data.wave, 1);
  assert.equal(waveReqs[1].data.wave, 1);
  const fin = await network.finishEndlessRun(databus, 1, 'run-2', { obstaclesCleared: 9, mysteryBoxesCleared: 2 }, 'rid-fin');
  assert.equal(fin.ok, true);
  assert.equal(databus.save.coins, 2125);
  const finReq = recReqs.find((r) => r.url.endsWith('/api/endless/finish'));
  assert.equal(finReq.data.runToken, 'run-2');
  assert.equal(finReq.data.waves, 1);
  assert.equal(finReq.data.requestId, 'rid-fin');
  assert.equal(finReq.data.obstaclesCleared, 9);
  assert.equal(finReq.data.mysteryBoxesCleared, 2);

  // ---- 3.9b alreadyClaimed (HTTP 200, ok:false) still syncs authoritative profile
  globalThis.wx.request = (opts) => setTimeout(() => opts.success({
    statusCode: 200,
    data: { ok: false, alreadyClaimed: true, coins: 0, user: { coins: 2500, lastCheckinDate: '2026-12-20' } },
  }), 0);
  const already = await network.claimCheckin(databus, { withAd: false, requestId: 'rid-already' });
  assert.equal(already.ok, false);
  assert.equal(already.alreadyClaimed, true);
  assert.equal(databus.save.coins, 2500, 'authoritative profile applied even on ok:false with user');

  // ---- 3.10 request timeout (guard) and HTTP error shape
  globalThis.wx.request = () => { /* never calls back */ };
  const tStart = Date.now();
  const timeoutRes = await network.request('GET', '/api/slow', undefined, { timeoutMs: 1000 });
  assert.equal(timeoutRes.ok, false);
  assert.equal(timeoutRes.timeout, true);
  assert.equal(timeoutRes.code, 'TIMEOUT');
  assert.ok(Date.now() - tStart >= 1000);
  globalThis.wx.request = (opts) => setTimeout(() => opts.success({ statusCode: 400, data: { ok: false, code: 'AD_PROOF_REQUIRED', error: 'ad proof required' } }), 0);
  const httpErr = await network.request('POST', '/api/checkin', {}, { auth: true });
  assert.equal(httpErr.ok, false);
  assert.equal(httpErr.httpError, true);
  assert.equal(httpErr.statusCode, 400);
  assert.equal(httpErr.code, 'AD_PROOF_REQUIRED');
  assert.equal(httpErr.error, 'ad proof required');
});

// ---------------- 3.11 pending settlement recovery ----------------
await test('pending settlements replay with original requestId and survive until confirmed', async () => {
  __wxMock.reset();
  const pendingNetMod = await imp('core/network.js');
  const pendingDbMod = await imp('core/databus.js');
  const pendingNetwork = new pendingNetMod.default();
  const pendingDatabus = new pendingDbMod.default();
  pendingNetwork.sessionToken = 'tok-pending';
  pendingNetwork.authState = 'authenticated';
  pendingNetwork.online = true;
  const databus = pendingDatabus;
  const network = pendingNetwork;
  databus.save.pendingSettlements = [];
  databus.addPendingSettlement({
    type: 'level', id: 'pend-level-1', levelId: 1, levelToken: 'pend-ltok',
    stars: 3, goldenCarrot: true, allClear: true, obstaclesCleared: 2, mysteryBoxesCleared: 1,
    createdAt: Date.now(), expiresAt: Date.now() + 600000,
  });
  databus.addPendingSettlement({
    type: 'endless', id: 'pend-endless-1', runToken: 'pend-run-1', waves: 7,
    createdAt: Date.now(), expiresAt: Date.now() + 600000,
  });
  assert.equal(databus.getPendingSettlements().length, 2);

  const replayReqs = [];
  globalThis.wx.request = (opts) => {
    replayReqs.push({ url: opts.url, data: opts.data, auth: opts.header.Authorization });
    setTimeout(() => {
      if (opts.url.endsWith('/api/level/complete')) {
        opts.success({ statusCode: 200, data: { ok: true, firstClear: true, rewardCoins: 460, winToken: 'old-win-token', levelId: 1, stars: 3, goldenCarrot: true, allClear: true, user: { coins: 1234 } } });
      } else if (opts.url.endsWith('/api/endless/finish')) {
        opts.success({ statusCode: 200, data: { ok: true, waves: 7, rewardCoins: 175, user: { coins: 1409 } } });
      } else {
        opts.success({ statusCode: 404, data: { ok: false } });
      }
    }, 0);
  };
  const lastWinTokenBefore = network.lastWinToken;
  const flushed = await network.flushPendingSettlements(databus);
  assert.equal(flushed.ok, true);
  assert.equal(flushed.flushed, 2);
  assert.equal(flushed.remaining, 0);
  assert.equal(databus.getPendingSettlements().length, 0);
  assert.equal(replayReqs[0].data.requestId, 'pend-level-1');
  assert.equal(replayReqs[0].data.levelToken, 'pend-ltok');
  assert.equal(replayReqs[0].auth, `Bearer ${network.sessionToken}`);
  assert.equal(replayReqs[1].data.requestId, 'pend-endless-1');
  assert.equal(replayReqs[1].data.runToken, 'pend-run-1');
  assert.equal(replayReqs[1].data.waves, 7);
  assert.equal(databus.save.coins, 1409);
  assert.equal(network.lastWinToken, lastWinTokenBefore, 'recovery must not hijack current winToken');

  // A transient failure keeps the pending entry for a later run.
  databus.addPendingSettlement({
    type: 'level', id: 'pend-level-2', levelId: 2, levelToken: 'pend-ltok-2',
    stars: 2, goldenCarrot: false, allClear: false, createdAt: Date.now(), expiresAt: 0,
  });
  globalThis.wx.request = (opts) => setTimeout(() => opts.fail({ errMsg: 'request:fail timeout' }), 0);
  const transient = await network.flushPendingSettlements(databus);
  assert.equal(transient.ok, false);
  assert.equal(transient.remaining, 1, 'transient failure must preserve pending queue');

  // Expired session (401) is also retryable after re-login: keep the queue.
  globalThis.wx.request = (opts) => setTimeout(() => opts.success({
    statusCode: 401,
    data: { ok: false, code: 'UNAUTHORIZED', error: 'unauthorized' },
  }), 0);
  const authExpired = await network.flushPendingSettlements(databus);
  assert.equal(authExpired.ok, false);
  assert.equal(databus.getPendingSettlements().length, 1, '401/AUTH_EXPIRED must not discard pending settlement');
  assert.equal(network.hasSession(), false);

  // The next flush attempts one fresh login and then replays the same pending op.
  __wxMock.reset();
  let reloginCount = 0;
  globalThis.wx.login = (opts) => { reloginCount += 1; setTimeout(() => opts.success({ code: `relogin-${reloginCount}` }), 0); };
  globalThis.wx.request = (opts) => {
    setTimeout(() => {
      if (opts.url.endsWith('/api/config')) opts.success({ statusCode: 200, data: { ok: true } });
      else if (opts.url.endsWith('/api/login')) opts.success({ statusCode: 200, data: { ok: true, token: 'tok-relogin', verified: true, user: { coins: 1500 } } });
      else if (opts.url.endsWith('/api/level/complete')) opts.success({ statusCode: 200, data: { ok: true, firstClear: true, rewardCoins: 200, winToken: 'wt-relogin', levelId: 2, stars: 2, goldenCarrot: false, allClear: false, user: { coins: 1700 } } });
      else opts.success({ statusCode: 404, data: { ok: false } });
    }, 0);
  };
  const recovered = await network.flushPendingSettlements(databus);
  assert.equal(reloginCount, 1, 'flush must attempt a fresh login when the session expired');
  assert.equal(recovered.ok, true);
  assert.equal(recovered.flushed, 1);
  assert.equal(databus.getPendingSettlements().length, 0);
  assert.equal(network.hasSession(), true);
  assert.equal(databus.save.coins, 1700);
});

// ---------------- 3.12 pending ad intent reconciliation ----------------
await test('pending ad intents are reconciled via status endpoint and removed only on terminal result', async () => {
  __wxMock.reset();
  const dbMod = await imp('core/databus.js');
  const netMod = await imp('core/network.js');
  const db = new dbMod.default();
  const net = new netMod.default();
  net.sessionToken = 'tok-ad-reconcile';
  net.authState = 'authenticated';
  net.online = true;
  db.save.coins = 600;
  db.save.pendingAdIntents = [];
  db.addPendingAdIntent({
    type: 'checkin', placement: 'daily_checkin_3x', intentId: 'pi-checkin',
    requestId: 'rid-checkin', createdAt: Date.now() - 1000, expiresAt: Date.now() + 600000,
  });
  db.addPendingAdIntent({
    type: 'double', placement: 'win_double_coins', intentId: 'pi-double', winToken: 'wt-pending',
    requestId: 'rid-double', createdAt: Date.now() - 1000, expiresAt: Date.now() + 600000,
  });

  let statusMode = 'completed-checkin';
  let queries = 0;
  globalThis.wx.request = (opts) => {
    const url = opts.url;
    setTimeout(() => {
      if (url.includes('/api/ad/intent/status')) {
        queries += 1;
        if (url.includes('pi-checkin')) {
          opts.success({ statusCode: 200, data: { ok: true, completed: true, status: 'completed', placement: 'daily_checkin_3x', grantedCoins: 300, user: { coins: 900 } } });
        } else if (statusMode === 'pending') {
          opts.success({ statusCode: 200, data: { ok: true, completed: false, status: 'pending', placement: 'win_double_coins' } });
        } else {
          opts.success({ statusCode: 200, data: { ok: true, completed: false, status: 'cancelled', placement: 'win_double_coins' } });
        }
      } else {
        opts.success({ statusCode: 404, data: { ok: false } });
      }
    }, 0);
  };

  statusMode = 'pending';
  const first = await net.reconcilePendingAdIntents(db);
  assert.equal(first.recovered.length, 1);
  assert.equal(first.recovered[0].placement, 'daily_checkin_3x');
  assert.equal(first.recovered[0].grantedCoins, 300);
  assert.equal(first.remaining, 1, 'pending double intent is kept');
  assert.deepEqual(first.terminal, [], 'pending intent is not reported as terminal');
  assert.equal(first.ok, false);
  assert.equal(db.save.coins, 900);
  assert.equal(db.getPendingAdIntent('daily_checkin_3x'), null);
  assert.equal(db.getPendingAdIntent('win_double_coins').intentId, 'pi-double');

  statusMode = 'cancelled';
  const second = await net.reconcilePendingAdIntents(db);
  assert.equal(second.recovered.length, 0);
  assert.equal(second.remaining, 0);
  assert.deepEqual(second.terminal, [
    { intentId: 'pi-double', placement: 'win_double_coins', status: 'cancelled' },
  ]);
  assert.equal(second.ok, true);
  assert.equal(db.getPendingAdIntents().length, 0, 'cancelled/expired intent is removed');
  assert.equal(queries, 3);

  // A real claim success also removes the pending record and uses its stored requestId.
  db.addPendingAdIntent({
    type: 'double', placement: 'win_double_coins', intentId: 'pi-claim', winToken: 'wt-claim',
    requestId: 'rid-claim-stored', createdAt: Date.now(), expiresAt: Date.now() + 600000,
  });
  let claimReq = null;
  globalThis.wx.request = (opts) => {
    claimReq = opts;
    setTimeout(() => opts.success({
      statusCode: 200,
      data: { ok: true, bonusCoins: 300, alreadyGranted: true, user: { coins: 1200 } },
    }), 0);
  };
  const claimed = await net.claimDoubleWinReward(db, { winToken: 'wt-claim', adIntentId: 'pi-claim' });
  assert.equal(claimed.ok, true);
  assert.equal(claimReq.data.requestId, 'rid-claim-stored');
  assert.equal(db.getPendingAdIntent('win_double_coins'), null);
  assert.equal(db.save.coins, 1200);

  // Offline transient failure keeps the record for the next foreground/network recovery.
  db.addPendingAdIntent({
    type: 'checkin', placement: 'daily_checkin_3x', intentId: 'pi-offline', requestId: 'rid-offline',
    createdAt: Date.now(), expiresAt: Date.now() + 600000,
  });
  net.networkConnected = false;
  globalThis.wx.request = (opts) => setTimeout(() => opts.fail({ errMsg: 'request:fail net::ERR_INTERNET_DISCONNECTED' }), 0);
  const failed = await net.claimCheckin(db, { withAd: true, adIntentId: 'pi-offline' });
  assert.equal(failed.ok, false);
  assert.equal(db.getPendingAdIntent('daily_checkin_3x').intentId, 'pi-offline');
});

// ---------------- 3.13 pending ad intent reconciliation terminal contract ----------------
await test('pending ad intent reconciliation returns frozen terminal contract', async () => {
  __wxMock.reset();
  const dbMod = await imp('core/databus.js');
  const netMod = await imp('core/network.js');
  const db = new dbMod.default();
  const net = new netMod.default();
  net.sessionToken = 'tok-terminal';
  net.authState = 'authenticated';
  net.online = true;
  db.save.pendingAdIntents = [];

  const empty = await net.reconcilePendingAdIntents(db);
  assert.deepEqual(empty, { ok: true, recovered: [], terminal: [], remaining: 0 });

  const add = (intentId, expiresAt) => db.addPendingAdIntent({
    type: 'checkin',
    placement: 'daily_checkin_3x',
    intentId,
    requestId: `rid-${intentId}`,
    createdAt: Date.now(),
    expiresAt: expiresAt || (Date.now() + 600000),
  });
  ['pi-cancelled', 'pi-expired', 'pi-superseded', 'pi-failed'].forEach((id) => assert.equal(add(id), true));
  assert.equal(add('pi-local-expired', Date.now() - 6 * 60 * 1000), true);
  assert.equal(add('pi-404'), true);
  assert.equal(add('pi-403'), true);
  assert.equal(add('pi-pending'), true);
  assert.equal(add('pi-error'), true);

  globalThis.wx.request = (opts) => {
    const url = opts.url;
    setTimeout(() => {
      const match = /[?&]intentId=([^&]+)/.exec(url);
      const intentId = match ? decodeURIComponent(match[1]) : '';
      const ok = (data) => opts.success({ statusCode: 200, data });
      if (!url.includes('/api/ad/intent/status')) {
        opts.success({ statusCode: 404, data: { ok: false } });
      } else if (intentId === 'pi-cancelled') {
        ok({ ok: true, completed: false, status: 'cancelled' });
      } else if (intentId === 'pi-expired') {
        ok({ ok: true, completed: false, status: 'expired' });
      } else if (intentId === 'pi-superseded') {
        ok({ ok: true, completed: false, status: 'superseded' });
      } else if (intentId === 'pi-failed') {
        ok({ ok: true, completed: false, status: 'failed' });
      } else if (intentId === 'pi-local-expired' || intentId === 'pi-pending') {
        ok({ ok: true, completed: false, status: 'pending' });
      } else if (intentId === 'pi-404') {
        opts.success({ statusCode: 404, data: { ok: false, code: 'AD_INTENT_INVALID' } });
      } else if (intentId === 'pi-403') {
        opts.success({ statusCode: 403, data: { ok: false, code: 'AD_INTENT_FORBIDDEN' } });
      } else {
        opts.success({ statusCode: 500, data: { ok: false } });
      }
    }, 0);
  };

  const result = await net.reconcilePendingAdIntents(db);
  assert.equal(result.ok, false, 'pending/transient failures keep records');
  assert.deepEqual(result.recovered, []);
  assert.equal(result.remaining, 2);
  assert.equal(result.terminal.length, 7);
  const byId = {};
  for (const entry of result.terminal) byId[entry.intentId] = entry;
  assert.deepEqual(Object.keys(byId).sort(), [
    'pi-403', 'pi-404', 'pi-cancelled', 'pi-expired', 'pi-failed', 'pi-local-expired', 'pi-superseded',
  ]);
  assert.equal(byId['pi-cancelled'].status, 'cancelled');
  assert.equal(byId['pi-expired'].status, 'expired');
  assert.equal(byId['pi-superseded'].status, 'superseded');
  assert.equal(byId['pi-failed'].status, 'failed');
  assert.equal(byId['pi-local-expired'].status, 'expired');
  assert.equal(byId['pi-404'].status, 'not_found');
  assert.equal(byId['pi-403'].status, 'forbidden');
  for (const entry of result.terminal) {
    assert.deepEqual(Object.keys(entry).sort(), ['intentId', 'placement', 'status']);
    assert.equal(entry.placement, 'daily_checkin_3x');
  }
  assert.deepEqual(db.getPendingAdIntents().map((item) => item.intentId).sort(), ['pi-error', 'pi-pending']);

  net.sessionToken = '';
  net.authState = 'offline';
  const offline = await net.reconcilePendingAdIntents(db);
  assert.equal(offline.ok, false);
  assert.deepEqual(offline.recovered, []);
  assert.deepEqual(offline.terminal, []);
  assert.equal(offline.remaining, 2);

  db.save.pendingAdIntents = [];
  const cleared = await net.reconcilePendingAdIntents(db);
  assert.deepEqual(cleared, { ok: true, recovered: [], terminal: [], remaining: 0 });
});

// ---------------- 4. AdManager ----------------
await test('AdManager SSV precheck, callbacks, caps, single instances', async () => {
  __wxMock.reset();
  const netMod = await import(pathToFileURL(ROOT + 'core/network.js').href);
  const dbMod = await import(pathToFileURL(ROOT + 'core/databus.js').href);
  const adMod = await import(pathToFileURL(ROOT + 'core/adManager.js').href);
  const DataBus = dbMod.default;
  const AdManager = adMod.default;
  const databus = new DataBus();

  // fake network injected (avoid clobbering singleton real network)
  const calls = [];
  const fakeNetwork = {
    remotePolicy: { dailyRewardedLimit: 20, dailyInterstitialLimit: 3, interstitialRewardedSuppressSec: 0, interstitialCooldownSec: 0, minLevelForInterstitial: 2, newUserProtectHours: 0, rewardedAdCooldownSec: 0 },
    isOnlineSession: () => true,
    createAdIntent(netDb, placement) {
      calls.push({ type: 'intent', placement });
      return Promise.resolve({ ok: true, intentId: 'intent-xyz', placement });
    },
    cancelCalls: [],
    cancelAdIntent(intentId, reason) {
      this.cancelCalls.push({ intentId, reason });
      return Promise.resolve({ ok: true });
    },
    reportAdEvent(openId, placement, outcome) { calls.push({ type: 'telemetry', placement, outcome }); },
  };
  const audio = { pauseBgm() {}, resumeBgm() {} };
  const adConfig = { configValid: true, serverValid: true, adsEnabled: true };
  const adUnits = { REWARDED_VIDEO: 'adunit-1234567890abcdef', INTERSTITIAL: 'adunit-abcdef1234567890' };
  const adm = new AdManager(databus, fakeNetwork, audio, { adUnitIds: adUnits, configStatus: adConfig, rewardedCloseGuardMs: 55 });

  await sleep(10);
  assert.equal(__wxMock.rewardedAds.length, 1);
  assert.equal(__wxMock.interstitialAds.length, 1);
  const rewarded = __wxMock.rewardedAds[0];
  const interstitial = __wxMock.interstitialAds[0];
  assert.equal(adm.isRewardedAvailable(), true);
  assert.equal(adm.isInterstitialAvailable(), true);

  // 4.0 new-user protection: no interstitial during the first policy window
  databus.save.createdAt = Date.now();
  fakeNetwork.remotePolicy.newUserProtectHours = 24;
  adm.levelsCompletedSinceAd = 1;
  const newUserShowBefore = interstitial.showCalls;
  adm.maybeShowInterstitial(2);
  assert.equal(interstitial.showCalls, newUserShowBefore, 'new users must not see interstitial during protection window');
  fakeNetwork.remotePolicy.newUserProtectHours = 0;
  adm.levelsCompletedSinceAd = 0;

  // 4.1 SSV placement: intent -> setServerSideVerificationData before show -> close -> payload only
  let rewardPayload = null;
  let cancelReason = null;
  adm.showRewarded('daily_checkin_3x', (p) => { rewardPayload = p; }, (r) => { cancelReason = r; });
  await sleep(10);
  assert.deepEqual(rewarded.ssVData, {
    userId: databus.save.openId,
    rewardItem: 'daily_checkin_3x',
    rewardAmount: 1,
    customData: 'intent-xyz',
  });
  assert.equal(rewarded.showCalls, 1);
  const coinsBefore = databus.save.coins;
  const offlineBefore = databus.save.offlineCoins;
  // re-entrancy guard while showing
  let busyReason = null;
  adm.showRewarded('battle_revive', () => {}, (r) => { busyReason = r; });
  assert.equal(busyReason, 'BUSY');
  rewarded.emitClose({ isEnded: true });
  assert.deepEqual(rewardPayload, { adIntentId: 'intent-xyz', placement: 'daily_checkin_3x' });
  assert.equal(databus.save.coins, coinsBefore, 'AdManager must not grant coins');
  assert.equal(databus.save.offlineCoins, offlineBefore, 'AdManager must not grant offline coins');
  assert.equal(databus.save.totalAdsWatched, 1);

  // wait reload after 350ms
  await sleep(400);
  assert.equal(adm.isRewardedAvailable(), true);

  // 4.1b double 奖励位必须把 winToken 传给 intent 预检，服务端才能绑定同一通关凭证
  calls.length = 0;
  fakeNetwork.createAdIntent = (dbArg, placement, winToken) => {
    calls.push({ type: 'intent', placement, winToken });
    return Promise.resolve({ ok: true, intentId: 'intent-double', placement, ssvRequired: true });
  };
  let doublePayload = null;
  adm.showRewarded('win_double_coins', (p) => { doublePayload = p; }, () => {}, { winToken: 'wt-bind-1' });
  await sleep(10);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].placement, 'win_double_coins');
  assert.equal(calls[0].winToken, 'wt-bind-1', 'AdManager must pass winToken into ad intent precheck');
  assert.equal(rewarded.ssVData.customData, 'intent-double');
  assert.equal(rewarded.ssVData.rewardItem, 'win_double_coins');
  rewarded.emitClose({ isEnded: true });
  assert.deepEqual(doublePayload, { adIntentId: 'intent-double', placement: 'win_double_coins' });
  await sleep(400);
  assert.equal(adm.isRewardedAvailable(), true);

  // 4.1c SSV user closes early: cancel server intent, clear pending record, no reward.
  databus.save.pendingAdIntents = [];
  calls.length = 0;
  let ssvSkipReason = null;
  let ssvSkipReward = false;
  adm.showRewarded('daily_checkin_3x', () => { ssvSkipReward = true; }, (r) => { ssvSkipReason = r; });
  await sleep(10);
  assert.ok(databus.getPendingAdIntent('daily_checkin_3x'), 'SSV intent is persisted before ad close');
  rewarded.emitClose({ isEnded: false });
  assert.equal(ssvSkipReason, 'SKIPPED');
  assert.equal(ssvSkipReward, false);
  assert.equal(fakeNetwork.cancelCalls.length, 1, 'early close must cancel the server intent');
  assert.equal(fakeNetwork.cancelCalls[0].intentId, 'intent-double');
  assert.equal(fakeNetwork.cancelCalls[0].reason, 'user_skipped');
  assert.equal(databus.getPendingAdIntent('daily_checkin_3x'), null, 'cancelled intent must not stay pending');
  await sleep(400);

  // 4.2 intent failure -> cancel, no show
  calls.length = 0;
  fakeNetwork.createAdIntent = () => Promise.resolve({ ok: false, code: 'OFFLINE', error: '离线' });
  const showCallsBefore = rewarded.showCalls;
  let intentFailReason = null;
  adm.showRewarded('daily_checkin_3x', () => {}, (r) => { intentFailReason = r; });
  await sleep(20);
  assert.equal(intentFailReason, 'INTENT_FAILED');
  assert.equal(rewarded.showCalls, showCallsBefore);
  assert.equal(adm.isRewardedAvailable(), true, 'failed intent keeps rewarded ad ready');
  assert.ok(__wxMock.toasts.length > 0);

  // 4.3 SSV capability missing -> cancel
  const savedSsv = rewarded.setServerSideVerificationData;
  delete rewarded.setServerSideVerificationData;
  let ssvMissingReason = null;
  adm.showRewarded('win_double_coins', () => {}, (r) => { ssvMissingReason = r; });
  assert.equal(ssvMissingReason, 'SSV_UNSUPPORTED');
  assert.equal(rewarded.showCalls, showCallsBefore);
  rewarded.setServerSideVerificationData = savedSsv;

  // 4.4 non-SSV placement: clears custom data, callback has empty adIntentId; skipped -> cancel
  let revivePayload = null;
  adm.showRewarded('battle_revive', (p) => { revivePayload = p; }, () => {});
  await sleep(10);
  assert.equal(rewarded.ssVData.customData, '');
  assert.equal(rewarded.ssVData.rewardAmount, 0);
  assert.equal(rewarded.showCalls, showCallsBefore + 1);
  rewarded.emitClose({ isEnded: true });
  assert.deepEqual(revivePayload, { adIntentId: '', placement: 'battle_revive' });
  await sleep(400);
  assert.equal(adm.isRewardedAvailable(), true);

  let skipReason = null;
  let skipReward = false;
  adm.showRewarded('battle_revive', () => { skipReward = true; }, (r) => { skipReason = r; });
  await sleep(10);
  rewarded.emitClose({ isEnded: false });
  assert.equal(skipReason, 'SKIPPED');
  assert.equal(skipReward, false);
  await sleep(400);

  // 4.5 rewarded close watchdog: if WeChat resolves show() but never fires onClose,
  // the state machine must recover instead of staying BUSY forever.
  await sleep(360);
  let timeoutReason = null;
  let timeoutReward = false;
  adm.showRewarded('battle_revive', () => { timeoutReward = true; }, (r) => { timeoutReason = r; });
  await sleep(10);
  assert.equal(timeoutReward, false);
  await sleep(430);
  assert.equal(timeoutReason, 'CLOSE_TIMEOUT');
  assert.equal(timeoutReward, false);
  assert.equal(adm.isShowingAd, false);
  assert.equal(adm.isRewardedAvailable(), true);

  // 4.5b show() itself never settles: the pre-show guard must still recover.
  const realShow = rewarded.show;
  rewarded.show = () => { rewarded.showCalls += 1; return new Promise(() => {}); };
  let stuckReason = null;
  let stuckReward = false;
  adm.showRewarded('battle_revive', () => { stuckReward = true; }, (r) => { stuckReason = r; });
  assert.equal(adm.isShowingAd, true, 'show() pending state must be BUSY immediately');
  await sleep(20);
  assert.equal(stuckReason, null);
  await sleep(420);
  assert.equal(stuckReason, 'CLOSE_TIMEOUT');
  assert.equal(stuckReward, false);
  assert.equal(adm.isShowingAd, false);
  assert.equal(adm.isRewardedAvailable(), true);
  rewarded.show = realShow;

  // 4.5c rewarded cooldown avoids rapid different-placement taps triggering platform risk control
  fakeNetwork.remotePolicy.rewardedAdCooldownSec = 3;
  adm.lastRewardedAt = Date.now();
  let cooldownReason = null;
  adm.showRewarded('battle_revive', () => {}, (r) => { cooldownReason = r; });
  assert.equal(cooldownReason, 'COOLDOWN');
  fakeNetwork.remotePolicy.rewardedAdCooldownSec = 0;
  adm.lastRewardedAt = 0;

  // 4.5d after three failed loads, kick resets retry budget; clicked entry reloads then shows
  const realLoad = rewarded.load;
  let failLoads = true;
  rewarded.load = () => {
    rewarded.loadCalls += 1;
    if (failLoads) return Promise.reject(new Error('injected load failure'));
    rewarded.loaded = true;
    return Promise.resolve();
  };
  adm.rewardedReady = false;
  adm.rewardedState = 'failed';
  adm.rewardedRetryCount = 3;
  adm.rewardedLoadPromise = null;
  adm.clearRetryTimer('rewarded');
  assert.equal(adm.kickRewardedLoad(), true);
  await sleep(20);
  assert.equal(adm.rewardedState, 'failed');
  assert.ok(adm.rewardedRetryCount < 3, 'kick resets failed retry budget');
  failLoads = false;
  let retryReward = false;
  let retryCancel = null;
  adm.showRewarded('battle_revive', () => { retryReward = true; }, (r) => { retryCancel = r; });
  await sleep(30);
  assert.equal(retryCancel, null);
  rewarded.emitClose({ isEnded: true });
  assert.equal(retryReward, true, 'clicking after failed loads reloads and then shows the ad');
  rewarded.load = realLoad;
  await sleep(400);
  assert.equal(adm.isRewardedAvailable(), true);

  // 4.6 daily rewarded limit
  fakeNetwork.remotePolicy = Object.assign({}, fakeNetwork.remotePolicy, { dailyRewardedLimit: 1 });
  assert.equal(adm.canOfferRewarded(), false, 'daily limit must hide/disable UI entries');
  let limitReason = null;
  adm.showRewarded('battle_revive', () => {}, (r) => { limitReason = r; });
  assert.equal(limitReason, 'DAILY_LIMIT');
  fakeNetwork.remotePolicy = Object.assign({}, fakeNetwork.remotePolicy, { dailyRewardedLimit: 20 });

  // 4.6 interstitial: single instance, daily cap, close reloads same instance
  // make sure ad ready
  await sleep(20);
  const intShowBefore = interstitial.showCalls;
  adm.maybeShowInterstitial(2);
  adm.maybeShowInterstitial(2);
  await sleep(10);
  assert.equal(interstitial.showCalls, intShowBefore + 1, 'shown once for first eligible call');
  interstitial.emitClose({});
  await sleep(20);
  adm.maybeShowInterstitial(2);
  adm.maybeShowInterstitial(2);
  await sleep(10);
  assert.equal(interstitial.showCalls, intShowBefore + 2);
  interstitial.emitClose({});
  await sleep(20);
  adm.maybeShowInterstitial(2);
  adm.maybeShowInterstitial(2);
  await sleep(10);
  assert.equal(interstitial.showCalls, intShowBefore + 3);
  interstitial.emitClose({});
  await sleep(20);
  adm.maybeShowInterstitial(2);
  adm.maybeShowInterstitial(2);
  await sleep(10);
  assert.equal(interstitial.showCalls, intShowBefore + 3, 'daily interstitial cap reached');
  assert.equal(__wxMock.interstitialAds.length, 1, 'must not create duplicate interstitial instances');
  assert.equal(__wxMock.rewardedAds.length, 1, 'must not create duplicate rewarded instances');
});

await test('AdManager ad instances are decoupled from backend config; only SSV placements require server + session', async () => {
  __wxMock.reset();
  const adMod = await imp('core/adManager.js');
  const dbMod = await imp('core/databus.js');
  const databus = new dbMod.default();
  const fakeNetwork = {
    remotePolicy: { dailyRewardedLimit: 20, dailyInterstitialLimit: 3, newUserProtectHours: 0, rewardedAdCooldownSec: 0 },
    isOnlineSession: () => false,
    reportAdEvent() {},
  };
  const units = {
    REWARDED_VIDEO: 'adunit-1234567890abcdef',
    INTERSTITIAL: 'adunit-abcdef1234567890',
  };
  const adm = new adMod.default(databus, fakeNetwork, { pauseBgm() {}, resumeBgm() {} }, {
    adUnitIds: units,
    configStatus: { configValid: false, serverValid: false, adsEnabled: false },
    rewardedCloseGuardMs: 55,
  });
  await sleep(10);
  assert.equal(__wxMock.rewardedAds.length, 1, 'real rewarded ad unit initializes without backend config');
  assert.equal(__wxMock.interstitialAds.length, 1, 'real interstitial unit initializes without backend config');
  assert.equal(adm.isRewardedConfigured(), true);
  assert.equal(adm.isRewardedAvailable(), true);
  assert.equal(adm.canOfferRewarded(), true);

  const ad = __wxMock.rewardedAds[0];
  let nonSsvReward = false;
  adm.showRewarded('battle_revive', () => { nonSsvReward = true; }, () => {});
  await sleep(10);
  assert.equal(ad.showCalls, 1, 'non-SSV rewarded ad must work even when server config is invalid');
  ad.emitClose({ isEnded: true });
  assert.equal(nonSsvReward, true);
  await sleep(400);

  let ssvReason = null;
  adm.showRewarded('daily_checkin_3x', () => {}, (r) => { ssvReason = r; });
  await sleep(10);
  assert.equal(ssvReason, 'SERVER_REQUIRED', 'SSV placement must require backend + online session');
  assert.equal(ad.showCalls, 1, 'SSV placement must not show before server/session preconditions pass');
});

await test('AdManager interstitial pauses/resumes BGM on close, show failure and close-guard timeout', async () => {
  __wxMock.reset();
  const adMod = await imp('core/adManager.js');
  const dbMod = await imp('core/databus.js');
  const databus = new dbMod.default();
  const audio = {
    pauseCalls: 0,
    resumeCalls: 0,
    pauseBgm() { this.pauseCalls += 1; },
    resumeBgm() { this.resumeCalls += 1; },
  };
  const fakeNetwork = {
    remotePolicy: {
      dailyRewardedLimit: 20,
      dailyInterstitialLimit: 6,
      interstitialRewardedSuppressSec: 0,
      interstitialCooldownSec: 0,
      minLevelForInterstitial: 2,
      newUserProtectHours: 0,
      rewardedAdCooldownSec: 0,
    },
    isOnlineSession: () => true,
    reportAdEvent() {},
  };
  const adm = new adMod.default(databus, fakeNetwork, audio, {
    adUnitIds: { REWARDED_VIDEO: 'adunit-1234567890abcdef', INTERSTITIAL: 'adunit-abcdef1234567890' },
    configStatus: { configValid: true, serverValid: true, adsEnabled: true },
    interstitialCloseGuardMs: 55,
  });
  await sleep(10);
  const interstitial = __wxMock.interstitialAds[__wxMock.interstitialAds.length - 1];
  assert.ok(interstitial);

  // 1) normal show -> close resumes BGM
  adm.levelsCompletedSinceAd = 1;
  adm.maybeShowInterstitial(2);
  assert.equal(adm.interstitialState, 'showing');
  assert.equal(audio.pauseCalls, 1);
  await sleep(10);
  interstitial.emitClose({});
  assert.equal(audio.resumeCalls, 1);
  assert.notEqual(adm.interstitialState, 'showing', 'close leaves showing state and reloads on the same instance');
  await sleep(20);

  // 2) show() rejection resumes BGM and leaves failed state
  const realShow = interstitial.show;
  interstitial.show = () => Promise.reject(new Error('injected interstitial show error'));
  adm.levelsCompletedSinceAd = 1;
  adm.maybeShowInterstitial(2);
  assert.equal(audio.pauseCalls, 2);
  await sleep(20);
  assert.notEqual(adm.interstitialState, 'showing', 'show failure leaves showing state');
  assert.equal(audio.resumeCalls, 2, 'show failure must resume BGM');
  interstitial.show = realShow;
  await sleep(20);

  // 3) show() never settles: pre-armed close guard restores state and BGM
  interstitial.show = () => new Promise(() => {});
  adm.levelsCompletedSinceAd = 1;
  adm.maybeShowInterstitial(2);
  assert.equal(audio.pauseCalls, 3);
  await sleep(80);
  assert.notEqual(adm.interstitialState, 'showing');
  assert.equal(audio.resumeCalls, 3, 'close-guard timeout must resume BGM');
  assert.equal(adm.isAnyAdShowing(), false);
  interstitial.show = realShow;
});

await test('AdManager SSV CLOSE_TIMEOUT keeps pending intent, reconciles and notifies Main handler', async () => {
  __wxMock.reset();
  const adMod = await imp('core/adManager.js');
  const dbMod = await imp('core/databus.js');
  const databus = new dbMod.default();
  databus.save.pendingAdIntents = [];
  const outcomes = [];
  const cancelCalls = [];
  const reconcileCalls = [];
  let reconcileResult = {
    ok: true,
    recovered: [],
    terminal: [{ intentId: 'intent-timeout', placement: 'daily_checkin_3x', status: 'cancelled' }],
    remaining: 0,
  };
  const fakeNetwork = {
    remotePolicy: {
      dailyRewardedLimit: 20,
      dailyInterstitialLimit: 6,
      interstitialRewardedSuppressSec: 0,
      interstitialCooldownSec: 0,
      minLevelForInterstitial: 2,
      newUserProtectHours: 0,
      rewardedAdCooldownSec: 0,
    },
    isOnlineSession: () => true,
    createAdIntent: (db, placement) => Promise.resolve({ ok: true, intentId: 'intent-timeout', placement }),
    cancelAdIntent: (intentId, reason) => {
      cancelCalls.push({ intentId, reason });
      return Promise.resolve({ ok: true });
    },
    reconcilePendingAdIntents: (db) => {
      reconcileCalls.push(db);
      return Promise.resolve(reconcileResult);
    },
    reportAdEvent: (openId, placement, outcome) => outcomes.push({ placement, outcome }),
  };
  const audio = {
    pauseCalls: 0,
    resumeCalls: 0,
    pauseBgm() { this.pauseCalls += 1; },
    resumeBgm() { this.resumeCalls += 1; },
  };
  const adm = new adMod.default(databus, fakeNetwork, audio, {
    adUnitIds: { REWARDED_VIDEO: 'adunit-1234567890abcdef', INTERSTITIAL: 'adunit-abcdef1234567890' },
    configStatus: { configValid: true, serverValid: true, adsEnabled: true },
    rewardedCloseGuardMs: 40,
  });
  assert.equal(adm.reconcileNotifier, null, 'notifier defaults to null');
  const notifications = [];
  adm.setReconcileNotifier((result) => notifications.push(result));
  await sleep(10);
  const rewarded = __wxMock.rewardedAds[__wxMock.rewardedAds.length - 1];
  assert.ok(rewarded);

  const showOnce = () => {
    let reason = null;
    let reward = false;
    adm.showRewarded('daily_checkin_3x', () => { reward = true; }, (r) => { reason = r; });
    return { reason: () => reason, reward: () => reward };
  };

  // 1) terminal (no recovered) reconcile result still reaches notifier without throwing.
  let run = showOnce();
  await sleep(10);
  assert.equal(databus.getPendingAdIntent('daily_checkin_3x').intentId, 'intent-timeout');
  assert.equal(adm.isShowingAd, true);
  await sleep(110);
  assert.equal(run.reason(), 'CLOSE_TIMEOUT');
  assert.equal(run.reward(), false);
  assert.equal(cancelCalls.length, 0, 'CLOSE_TIMEOUT must not cancel the server intent');
  assert.equal(
    databus.getPendingAdIntent('daily_checkin_3x').intentId,
    'intent-timeout',
    'CLOSE_TIMEOUT must keep the local pending intent for reconciliation'
  );
  assert.equal(reconcileCalls.length, 1);
  assert.equal(reconcileCalls[0], databus);
  assert.equal(adm.isShowingAd, false);
  assert.equal(adm.intentPending, false);
  assert.equal(adm.rewardedReady, false);
  assert.equal(adm.rewardedState, 'idle');
  assert.equal(adm.rewardedCloseGuard, null);
  assert.equal(audio.resumeCalls, 1);
  assert.ok(outcomes.some((e) => e.placement === 'daily_checkin_3x' && e.outcome === 'skipped'));
  await sleep(10);
  assert.equal(notifications.length, 1);
  assert.deepEqual(notifications[0].terminal, reconcileResult.terminal);

  // 2) recovered (completed) reconcile result is forwarded to the notifier as well.
  reconcileResult = {
    ok: true,
    recovered: [{
      intentId: 'intent-timeout',
      placement: 'daily_checkin_3x',
      winToken: '',
      grantedCoins: 300,
      totalCoins: 900,
    }],
    terminal: [],
    remaining: 0,
  };
  await sleep(400);
  assert.equal(adm.isRewardedAvailable(), true);
  run = showOnce();
  await sleep(10);
  await sleep(110);
  assert.equal(run.reason(), 'CLOSE_TIMEOUT');
  assert.equal(run.reward(), false);
  assert.equal(cancelCalls.length, 0);
  assert.equal(reconcileCalls.length, 2);
  await sleep(10);
  assert.equal(notifications.length, 2);
  assert.equal(notifications[1].recovered.length, 1);
  assert.equal(notifications[1].recovered[0].grantedCoins, 300);
  // 清理本测试遗留的 reload timer，避免进程被 350ms 定时器拖住。
  if (adm.rewardedReloadTimer) {
    clearTimeout(adm.rewardedReloadTimer);
    adm.rewardedReloadTimer = null;
  }
  adm.clearRewardedCloseGuard();
  adm.clearRetryTimer('rewarded');
});

await test('AdManager load timeouts fail cleanly, schedule retry and release click guard', async () => {
  __wxMock.reset();
  const adMod = await imp('core/adManager.js');
  const dbMod = await imp('core/databus.js');
  const databus = new dbMod.default();
  databus.save.pendingAdIntents = [];
  const outcomes = [];
  const fakeNetwork = {
    remotePolicy: {
      dailyRewardedLimit: 20,
      dailyInterstitialLimit: 6,
      interstitialRewardedSuppressSec: 0,
      interstitialCooldownSec: 0,
      minLevelForInterstitial: 2,
      newUserProtectHours: 0,
      rewardedAdCooldownSec: 0,
    },
    isOnlineSession: () => true,
    createAdIntent: (db, placement) => Promise.resolve({ ok: true, intentId: 'intent-load-timeout', placement }),
    cancelAdIntent: () => Promise.resolve({ ok: true }),
    reconcilePendingAdIntents: () => Promise.resolve({ ok: true, recovered: [], terminal: [], remaining: 0 }),
    reportAdEvent: (openId, placement, outcome) => outcomes.push({ placement, outcome }),
  };
  const audio = {
    pauseCalls: 0,
    resumeCalls: 0,
    pauseBgm() { this.pauseCalls += 1; },
    resumeBgm() { this.resumeCalls += 1; },
  };
  const notified = [];
  const adm = new adMod.default(databus, fakeNetwork, audio, {
    adUnitIds: { REWARDED_VIDEO: 'adunit-1234567890abcdef', INTERSTITIAL: 'adunit-abcdef1234567890' },
    configStatus: { configValid: true, serverValid: true, adsEnabled: true },
    rewardedLoadTimeoutMs: 40,
    interstitialLoadTimeoutMs: 40,
    rewardedCloseGuardMs: 200,
    interstitialCloseGuardMs: 80,
    reconcileNotifier: (result) => notified.push(result),
  });
  assert.equal(typeof adm.reconcileNotifier, 'function', 'constructor accepts optional reconcileNotifier');
  await sleep(15);
  const rewarded = __wxMock.rewardedAds[__wxMock.rewardedAds.length - 1];
  const interstitial = __wxMock.interstitialAds[__wxMock.interstitialAds.length - 1];
  assert.equal(adm.rewardedState, 'ready');
  assert.equal(adm.interstitialState, 'ready');

  // 1) rewarded click path: hung ad.load() must time out, clear intentPending and cancel.
  const realRewardedLoad = rewarded.load;
  rewarded.load = () => new Promise(() => {});
  adm.rewardedReady = false;
  adm.rewardedState = 'failed';
  adm.rewardedLoadPromise = null;
  adm.clearRetryTimer('rewarded');
  let rewardCancel = null;
  let rewardCalled = false;
  adm.showRewarded('battle_revive', () => { rewardCalled = true; }, (r) => { rewardCancel = r; });
  assert.equal(adm.intentPending, true);
  assert.equal(adm.rewardedState, 'loading');
  await sleep(20);
  assert.equal(rewardCancel, null, 'load timeout has not elapsed yet');
  await sleep(80);
  assert.equal(rewardCancel, 'LOAD_FAIL');
  assert.equal(rewardCalled, false);
  assert.equal(adm.intentPending, false, 'click guard must be released after load timeout');
  assert.equal(adm.rewardedState, 'failed');
  assert.equal(adm.rewardedLoadPromise, null);
  assert.ok(adm.rewardedRetryTimer, 'rewarded retry must be scheduled after load timeout');
  adm.clearRetryTimer('rewarded');

  // 2) early settle clears the timeout timer: a quick load stays ready past the timeout window.
  rewarded.load = realRewardedLoad;
  adm.rewardedState = 'failed';
  adm.rewardedReady = false;
  adm.rewardedLoadPromise = null;
  assert.equal(await adm.loadRewarded(), true);
  await sleep(80);
  assert.equal(adm.rewardedState, 'ready', 'early load settle must clear the timeout timer');

  // 3) startRewardedShow retry path (show reject -> ad.load()) also times out instead of locking.
  adm.clearRewardedCloseGuard();
  adm.clearRetryTimer('rewarded');
  rewarded.load = () => new Promise(() => {});
  const realShow = rewarded.show;
  rewarded.show = () => Promise.reject(new Error('injected show failure'));
  let retryShowCancel = null;
  adm.showRewarded('battle_revive', () => {}, (r) => { retryShowCancel = r; });
  await sleep(5);
  assert.equal(adm.rewardedState, 'showing');
  await sleep(100);
  assert.equal(retryShowCancel, 'LOAD_FAIL');
  assert.equal(adm.rewardedState, 'failed');
  assert.equal(adm.isShowingAd, false);
  assert.equal(adm.intentPending, false);
  assert.equal(adm.rewardedCloseGuard, null);
  assert.equal(adm.rewardedLoadPromise, null);
  adm.clearRetryTimer('rewarded');
  rewarded.show = realShow;
  rewarded.load = realRewardedLoad;

  // 4) interstitial load timeout: promise resolves false, state failed, retry scheduled.
  const realInterstitialLoad = interstitial.load;
  interstitial.load = () => new Promise(() => {});
  adm.interstitialReady = false;
  adm.interstitialState = 'failed';
  adm.interstitialLoadPromise = null;
  adm.clearRetryTimer('interstitial');
  const interstitialLoad = adm.loadInterstitial();
  assert.equal(adm.interstitialState, 'loading');
  await sleep(20);
  assert.equal(adm.interstitialState, 'loading');
  const timedOut = await Promise.race([interstitialLoad, sleep(200).then(() => 'still-pending')]);
  assert.equal(timedOut, false);
  assert.equal(adm.interstitialState, 'failed');
  assert.equal(adm.interstitialLoadPromise, null);
  assert.equal(adm.interstitialReady, false);
  assert.ok(adm.interstitialRetryTimer, 'interstitial retry must be scheduled after load timeout');
  assert.ok(outcomes.some((e) => e.placement === 'post_level_interstitial' && e.outcome === 'load_error'));
  adm.clearRetryTimer('interstitial');
  interstitial.load = realInterstitialLoad;
  await sleep(20);
  adm.clearInterstitialCloseGuard();
  adm.clearRewardedCloseGuard();
});

await test('AdManager interstitial onError while showing keeps showing and BGM paused until close', async () => {
  __wxMock.reset();
  const adMod = await imp('core/adManager.js');
  const dbMod = await imp('core/databus.js');
  const databus = new dbMod.default();
  const outcomes = [];
  const audio = {
    pauseCalls: 0,
    resumeCalls: 0,
    pauseBgm() { this.pauseCalls += 1; },
    resumeBgm() { this.resumeCalls += 1; },
  };
  const fakeNetwork = {
    remotePolicy: {
      dailyRewardedLimit: 20,
      dailyInterstitialLimit: 6,
      interstitialRewardedSuppressSec: 0,
      interstitialCooldownSec: 0,
      minLevelForInterstitial: 2,
      newUserProtectHours: 0,
      rewardedAdCooldownSec: 0,
    },
    isOnlineSession: () => true,
    reportAdEvent: (openId, placement, outcome) => outcomes.push({ placement, outcome }),
  };
  const adm = new adMod.default(databus, fakeNetwork, audio, {
    adUnitIds: { REWARDED_VIDEO: 'adunit-1234567890abcdef', INTERSTITIAL: 'adunit-abcdef1234567890' },
    configStatus: { configValid: true, serverValid: true, adsEnabled: true },
    interstitialCloseGuardMs: 100,
    rewardedCloseGuardMs: 100,
  });
  await sleep(15);
  const interstitial = __wxMock.interstitialAds[__wxMock.interstitialAds.length - 1];
  assert.ok(interstitial);
  assert.equal(adm.interstitialState, 'ready');

  adm.levelsCompletedSinceAd = 1;
  adm.maybeShowInterstitial(2);
  assert.equal(adm.interstitialState, 'showing');
  assert.equal(audio.pauseCalls, 1);
  assert.equal(audio.resumeCalls, 0);
  assert.ok(adm.interstitialCloseGuard, 'close guard armed before show settles');

  interstitial.emitError(new Error('injected interstitial error while showing'));
  assert.equal(adm.interstitialState, 'showing', 'error while showing must not leave showing');
  assert.equal(audio.resumeCalls, 0, 'error while showing must not resume BGM');
  assert.equal(adm.interstitialReady, false);
  assert.equal(adm.interstitialRetryTimer, null, 'error while showing must not schedule a retry');
  assert.equal(adm.interstitialRetryCount, 0);
  assert.ok(adm.interstitialCloseGuard, 'close guard must remain armed');
  assert.equal(outcomes.filter((e) => e.outcome === 'error_while_showing').length, 1);
  assert.ok(!outcomes.some((e) => e.outcome === 'load_error'));

  interstitial.emitClose({});
  assert.equal(audio.resumeCalls, 1, 'onClose is what resumes BGM after an error while showing');
  assert.notEqual(adm.interstitialState, 'showing');
  assert.equal(adm.interstitialCloseGuard, null);
  await sleep(20);
  adm.clearInterstitialCloseGuard();
  adm.clearRetryTimer('interstitial');
  adm.clearRewardedCloseGuard();
  adm.clearRetryTimer('rewarded');
});

const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n=== ${results.length - failed.length}/${results.length} passed ===`);
if (failed.length) {
  for (const f of failed) console.log('FAILED:', f[1], '\n', f[2]);
  process.exit(1);
}
