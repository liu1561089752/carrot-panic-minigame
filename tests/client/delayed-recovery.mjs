import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import './setup.mjs';

const require = createRequire(import.meta.url);
const { createAppServer, computeWxAdSignature } = require('../../server/server.js');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const JS_ROOT = path.resolve(HERE, '../../js');
const BASE_URL = 'http://127.0.0.1:3000';
const SSV_TOKEN = 'delayed-recovery-token';
const AES_KEY_43 = Buffer.alloc(32, 9).toString('base64').replace(/=+$/, '');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function bridgeWxToServer() {
  globalThis.wx.request = (opts) => {
    const headers = Object.assign({}, opts.header || {});
    const init = { method: opts.method || 'GET', headers };
    if (init.method !== 'GET' && opts.data !== undefined) init.body = JSON.stringify(opts.data);
    fetch(opts.url, init).then(async (resp) => {
      const text = await resp.text();
      let data = {};
      try { data = JSON.parse(text); } catch (e) { data = {}; }
      if (opts.success) opts.success({ statusCode: resp.status, data });
    }).catch((err) => {
      if (opts.fail) opts.fail({ errMsg: `request:fail ${err && err.message ? err.message : 'network'}` });
    });
    return { abort() {} };
  };
  globalThis.wx.login = (opts) => setTimeout(() => opts.success && opts.success({ code: 'delayed-code' }), 0);
}

async function deliverSsv(intentId, placement, transactionId) {
  const key = Buffer.from(`${AES_KEY_43}=`, 'base64');
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify({
      transaction_id: transactionId,
      user_id: 'delayed-platform-user',
      reward_item: placement,
      reward_amount: 1,
      custom_data: intentId,
    }), 'utf8'),
    cipher.final(),
  ]);
  const encrypt = Buffer.concat([iv, ciphertext]).toString('base64');
  const timestamp = String(Date.now());
  const nonce = String(Date.now());
  const signature = computeWxAdSignature(SSV_TOKEN, timestamp, nonce, encrypt);
  const resp = await fetch(`${BASE_URL}/api/ad/ssv?signature=${signature}&timestamp=${timestamp}&nonce=${nonce}&encrypt=${encodeURIComponent(encrypt)}`);
  return { status: resp.status, data: await resp.json() };
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'carrot-delayed-recovery-'));
  const server = createAppServer({
    port: 3000,
    host: '127.0.0.1',
    dataFile: path.join(dir, 'data.json'),
    env: {
      NODE_ENV: 'test',
      TOKEN_SECRET: 'delayed-recovery-secret-16chars',
      WX_AD_SSV_TOKEN: SSV_TOKEN,
      WX_AD_SSV_ENCODING_AES_KEY: AES_KEY_43,
    },
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(3000, '127.0.0.1', resolve);
  });

  try {
    bridgeWxToServer();
    const DataBus = (await import(pathToFileURL(path.join(JS_ROOT, 'core/databus.js')).href)).default;
    const NetworkClient = (await import(pathToFileURL(path.join(JS_ROOT, 'core/network.js')).href)).default;
    const db = new DataBus();
    const net = new NetworkClient();
    assert.equal(await net.ensureSession(db), true);
    db.save.coins = 320;
    db.save.pendingAdIntents = [];

    const intent = await net.createAdIntent(db, 'daily_checkin_3x');
    assert.equal(intent.ok, true);
    db.addPendingAdIntent({
      type: 'checkin',
      placement: 'daily_checkin_3x',
      intentId: intent.intentId,
      winToken: '',
      requestId: intent.requestId,
      createdAt: Date.now(),
      expiresAt: intent.expiresAt,
    });

    const startedAt = Date.now();
    const claim = await net.claimCheckin(db, { withAd: true, adIntentId: intent.intentId });
    const claimElapsed = Date.now() - startedAt;
    assert.equal(claim.ok, false, 'claim must time out while SSV callback is delayed');
    assert.equal(claim.pending, true);
    assert.equal(claim.code, 'AD_VERIFICATION_TIMEOUT');
    assert.ok(claimElapsed >= 14000, `polling should wait most of the 15s budget, got ${claimElapsed}ms`);
    assert.ok(db.getPendingAdIntent('daily_checkin_3x'), 'timed-out intent stays persisted');
    assert.equal(db.save.coins, 320, 'client must not credit before SSV confirmation');

    // Ensure the platform callback arrives strictly after the 15s polling window.
    const waitMore = 15500 - (Date.now() - startedAt);
    if (waitMore > 0) await sleep(waitMore);
    assert.ok(Date.now() - startedAt > 15000);

    const ssv = await deliverSsv(intent.intentId, 'daily_checkin_3x', 'txn-delayed-checkin');
    assert.equal(ssv.status, 200);
    assert.deepEqual(ssv.data, { is_valid: true });
    assert.equal(db.save.coins, 320, 'client still has not queried the completed intent');

    // Simulate cold start: a fresh DataBus module instance reloads the persisted pending record.
    const coldDbMod = await import(`${pathToFileURL(path.join(JS_ROOT, 'core/databus.js')).href}?cold=${Date.now()}`);
    const coldDb = new coldDbMod.default();
    assert.equal(coldDb.getPendingAdIntents().length, 1, 'cold-start storage still has the pending ad intent');
    const recovered = await net.reconcilePendingAdIntents(coldDb);
    assert.equal(recovered.ok, true);
    assert.equal(recovered.remaining, 0);
    assert.equal(recovered.recovered.length, 1);
    assert.equal(recovered.recovered[0].placement, 'daily_checkin_3x');
    assert.equal(recovered.recovered[0].grantedCoins, 300);
    assert.equal(coldDb.getPendingAdIntents().length, 0);
    assert.equal(coldDb.save.coins, 620, 'late SSV reward is applied after reconciliation');
    console.log(`PASS delayed SSV recovery after ${claimElapsed}ms poll timeout + late callback`);
  } finally {
    try { server.flushSaveSync(); } catch (e) { /* ignore */ }
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('FAIL delayed SSV recovery:', err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
