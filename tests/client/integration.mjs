import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import './setup.mjs';

const require = createRequire(import.meta.url);
const {
  createAppServer,
  computeWxAdSignature,
} = require('../../server/server.js');

const SSV_TOKEN = 'e2e-test-token';
const AES_KEY_43 = Buffer.alloc(32, 7).toString('base64').replace(/=+$/, '');
const BASE_URL = 'http://127.0.0.1:3000';
const results = [];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'carrot-e2e-'));
let server = null;

function ssvCallbackBase64(payload) {
  const key = Buffer.from(`${AES_KEY_43}=`, 'base64');
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(payload), 'utf8'),
    cipher.final(),
  ]);
  return Buffer.concat([iv, ciphertext]).toString('base64');
}

async function deliverSsv(intentId, placement, transactionId) {
  const encrypt = ssvCallbackBase64({
    transaction_id: transactionId,
    user_id: 'mock-platform-user',
    reward_item: placement,
    reward_amount: 1,
    custom_data: intentId,
  });
  const timestamp = String(Date.now());
  const nonce = String(Date.now());
  const signature = computeWxAdSignature(SSV_TOKEN, timestamp, nonce, encrypt);
  const url = `${BASE_URL}/api/ad/ssv?signature=${signature}&timestamp=${timestamp}` +
    `&nonce=${nonce}&encrypt=${encodeURIComponent(encrypt)}`;
  const resp = await fetch(url);
  const data = await resp.json();
  assert.equal(resp.status, 200);
  return data;
}

function installFetchBridge() {
  globalThis.wx.request = (opts) => {
    const headers = Object.assign({}, opts.header || {});
    const init = {
      method: opts.method || 'GET',
      headers,
    };
    if (init.method !== 'GET' && opts.data !== undefined) {
      init.body = JSON.stringify(opts.data);
    }
    fetch(opts.url, init).then(async (resp) => {
      const text = await resp.text();
      let data = {};
      try {
        data = JSON.parse(text);
      } catch (e) {
        data = {};
      }
      if (opts.success) opts.success({ statusCode: resp.status, data });
    }).catch((err) => {
      if (opts.fail) opts.fail({ errMsg: `request:fail ${err && err.message ? err.message : 'network'}` });
    });
    return { abort() {} };
  };
  globalThis.wx.login = (opts) => setTimeout(() => opts.success && opts.success({ code: 'e2e-code' }), 0);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(condition, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return true;
    await sleep(10);
  }
  throw new Error('waitFor timeout');
}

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

async function main() {
  server = createAppServer({
    port: 3000,
    host: '127.0.0.1',
    dataFile: path.join(dir, 'data.json'),
    env: {
      NODE_ENV: 'test',
      TOKEN_SECRET: 'e2e-secret-key-at-least-16-chars',
      WX_AD_SSV_TOKEN: SSV_TOKEN,
      WX_AD_SSV_ENCODING_AES_KEY: AES_KEY_43,
    },
    levelMinClearMs: 0,
    endlessMinWaveMs: 0,
    levelSessionTtlMs: 600000,
    adIntentTtlMs: 600000,
    runTtlMs: 600000,
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(3000, '127.0.0.1', resolve);
  });

  installFetchBridge();
  const cfgMod = await import('../../js/config/ads.js');
  assert.equal(cfgMod.getAdConfigStatus().serverBaseUrl, BASE_URL);
  const DataBus = (await import('../../js/core/databus.js')).default;
  const NetworkClient = (await import('../../js/core/network.js')).default;
  const databus = new DataBus();
  const network = new NetworkClient();

  await test('client and server agree on login, level session and server-computed reward', async () => {
    assert.equal(await network.ensureSession(databus), true);
    assert.equal(network.authState, 'guest');
    assert.ok(network.sessionToken);
    assert.equal(databus.save.coins, 320);

    const start = await network.startLevel(databus, 1, 'e2e-start-level-1');
    assert.equal(start.ok, true);
    assert.ok(start.levelToken);
    const complete = await network.completeLevel(databus, {
      levelToken: start.levelToken,
      levelId: 1,
      stars: 3,
      goldenCarrot: true,
      allClear: true,
      obstaclesCleared: 2,
      mysteryBoxesCleared: 1,
      requestId: 'e2e-complete-level-1',
      rewardCoins: 999999,
    });
    assert.equal(complete.ok, true);
    assert.equal(complete.firstClear, true);
    assert.equal(complete.rewardCoins, 300);
    assert.ok(complete.winToken);
    assert.equal(databus.save.coins, 620);
    network.lastWinToken = complete.winToken;
  });

  await test('double reward requires an SSV-verified intent bound to the winToken (real AdManager chain)', async () => {
    const noAd = await network.claimDoubleWinReward(databus, {
      winToken: network.lastWinToken,
      requestId: 'e2e-double-no-ad',
    });
    assert.equal(noAd.ok, false);
    assert.equal(noAd.code, 'AD_INTENT_REQUIRED');
    assert.equal(databus.save.coins, 620);

    // Real AdManager -> real NetworkClient -> test server: winToken must reach /api/ad/intent
    // and customData must be the server-issued intent id. This catches the earlier bug where
    // the double-ad intent was created without the winToken and was therefore always rejected.
    const AdManager = (await import('../../js/core/adManager.js')).default;
    const adManager = new AdManager(
      databus,
      network,
      { pauseBgm() {}, resumeBgm() {} },
      {
        configStatus: { configValid: true, serverValid: true, adsEnabled: true },
        adUnitIds: {
          REWARDED_VIDEO: 'adunit-1234567890abcdef',
          INTERSTITIAL: 'adunit-abcdef1234567890',
        },
      }
    );
    await waitFor(() => adManager.isRewardedAvailable());
    assert.ok(__wxMock.rewardedAds.length >= 1);
    const rewardedAd = __wxMock.rewardedAds[__wxMock.rewardedAds.length - 1];

    let rewardPayload = null;
    let cancelReason = '';
    adManager.showRewarded(
      'win_double_coins',
      (payload) => { rewardPayload = payload; },
      (reason) => { cancelReason = reason; },
      { winToken: network.lastWinToken }
    );
    await waitFor(() => rewardedAd.showCalls > 0);
    assert.equal(cancelReason, '');
    assert.ok(rewardedAd.ssVData, 'AdManager must set SSV data before show');
    assert.equal(rewardedAd.ssVData.rewardItem, 'win_double_coins');
    assert.equal(rewardedAd.ssVData.rewardAmount, 1);
    assert.ok(rewardedAd.ssVData.customData, 'intent must be created with winToken');
    const intentId = rewardedAd.ssVData.customData;

    rewardedAd.emitClose({ isEnded: true });
    await waitFor(() => Boolean(rewardPayload));
    assert.deepEqual(rewardPayload, { adIntentId: intentId, placement: 'win_double_coins' });
    assert.equal(databus.save.coins, 620, 'front-end close must not credit before SSV/API confirm');

    const ssv = await deliverSsv(intentId, 'win_double_coins', 'e2e-txn-double');
    assert.deepEqual(ssv, { is_valid: true });
    const doubled = await network.claimDoubleWinReward(databus, {
      winToken: network.lastWinToken,
      adIntentId: intentId,
      requestId: 'e2e-double-confirm',
    });
    assert.equal(doubled.ok, true);
    assert.equal(doubled.bonusCoins, 300);
    assert.equal(databus.save.coins, 920);
    // Replaying the same intent cannot double-credit.
    const replay = await network.claimDoubleWinReward(databus, {
      winToken: network.lastWinToken,
      adIntentId: intentId,
      requestId: 'e2e-double-replay',
    });
    assert.equal(replay.ok, true, 'same completed intent is a read-only confirmation');
    assert.equal(replay.bonusCoins, 300);
    assert.equal(databus.save.coins, 920);
  });

  await test('ad checkin is credited by SSV callback; forged withAd never reaches bonus', async () => {
    const forged = await network.claimCheckin(databus, {
      withAd: true,
      requestId: 'e2e-checkin-forged',
    });
    assert.equal(forged.ok, false);
    assert.equal(forged.code, 'AD_INTENT_REQUIRED');
    assert.equal(databus.save.coins, 920);

    const intent = await network.createAdIntent(databus, 'daily_checkin_3x');
    assert.equal(intent.ok, true);
    const ssv = await deliverSsv(intent.intentId, 'daily_checkin_3x', 'e2e-txn-checkin');
    assert.deepEqual(ssv, { is_valid: true });
    const claimed = await network.claimCheckin(databus, {
      withAd: true,
      adIntentId: intent.intentId,
      requestId: 'e2e-checkin-confirm',
    });
    assert.equal(claimed.ok, true);
    assert.equal(claimed.verifiedBySSV, true);
    assert.equal(databus.save.coins, 1220);

    const again = await network.claimCheckin(databus, {
      withAd: false,
      requestId: 'e2e-checkin-second',
    });
    assert.equal(again.ok, false);
    assert.equal(again.alreadyClaimed, true);
    assert.equal(databus.save.coins, 1220);
  });

  await test('endless run requires progress; finish uses server wave count and pays only weekly height', async () => {
    const start = await network.startEndlessRun(databus);
    assert.equal(start.ok, true);
    assert.ok(start.runToken);

    const tooSoon = await network.finishEndlessRun(databus, 2, start.runToken, {}, 'e2e-endless-cheat');
    assert.equal(tooSoon.ok, false);
    assert.equal(tooSoon.code, 'ENDLESS_WAVES_MISMATCH');

    const w1 = await network.reportEndlessWave(databus, start.runToken, 1, 'e2e-wave-1');
    const w2 = await network.reportEndlessWave(databus, start.runToken, 2, 'e2e-wave-2');
    assert.equal(w1.ok, true);
    assert.equal(w2.ok, true);
    const finish = await network.finishEndlessRun(databus, 2, start.runToken, {}, 'e2e-endless-finish');
    assert.equal(finish.ok, true);
    assert.equal(finish.waves, 2);
    assert.equal(finish.rewardCoins, 50);
    assert.equal(databus.save.coins, 1270);

    const secondStart = await network.startEndlessRun(databus);
    assert.equal(secondStart.ok, true);
    await network.reportEndlessWave(databus, secondStart.runToken, 1, 'e2e-wave-2-1');
    await network.reportEndlessWave(databus, secondStart.runToken, 2, 'e2e-wave-2-2');
    const secondFinish = await network.finishEndlessRun(databus, 2, secondStart.runToken, {}, 'e2e-endless-finish-2');
    assert.equal(secondFinish.ok, true);
    assert.equal(secondFinish.rewardCoins, 0, 'same weekly height cannot be farmed repeatedly');
    assert.equal(databus.save.coins, 1270);
  });
}

main().catch((e) => {
  console.error(e && e.stack ? e.stack : e);
  return false;
}).then(async (ok) => {
  const failed = results.filter((r) => r[0] === 'FAIL');
  if (!ok && results.length === 0) results.push(['FAIL', 'integration bootstrap', 'uncaught bootstrap error']);
  console.log(`\n=== ${results.length - failed.length}/${results.length} passed (e2e) ===`);
  if (server) {
    try {
      server.flushSaveSync();
    } catch (e) {
      // ignore
    }
    await new Promise((resolve) => server.close(resolve));
  }
  fs.rmSync(dir, { recursive: true, force: true });
  if (failed.length || results.some((r) => r[0] === 'FAIL')) {
    for (const f of failed) console.log('FAILED:', f[1], '\n', f[2]);
    process.exit(1);
  }
});
