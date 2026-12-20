import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  createAppServer,
  validateProdConfig,
  signToken,
  verifyToken,
  sanitizeNickname,
  loadData,
  getWeekKey,
  getTodayStr,
  computeWxAdSignature,
  verifyWxAdSignature,
  decryptWxAdCallback,
} = require('../server.js');

const SSV_TOKEN = 'test-ssv-token';
const SSV_AES_KEY = crypto.randomBytes(32).toString('base64').slice(0, 43);
const DEFAULT_REQUEST_ID = 'test-secret-key-at-least-16-chars';

function makeTempFile(name = 'data.json') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'carrot-td-test-'));
  return { dir, file: path.join(dir, name) };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startTestServer(extraOpts = {}) {
  const { env: extraEnv, ...rest } = extraOpts;
  let dir = '';
  let file = rest.dataFile;
  if (!file) {
    const made = makeTempFile();
    dir = made.dir;
    file = made.file;
  }
  const server = createAppServer({
    ...rest,
    port: 0,
    host: '127.0.0.1',
    dataFile: file,
    env: {
      NODE_ENV: 'test',
      TOKEN_SECRET: DEFAULT_REQUEST_ID,
      WX_AD_SSV_TOKEN: SSV_TOKEN,
      WX_AD_SSV_ENCODING_AES_KEY: SSV_AES_KEY,
      ...(extraEnv || {}),
    },
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    dir,
    file,
    async cleanup() {
      await server.closeApp();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function reqJson(baseUrl, pathname, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const resp = await fetch(`${baseUrl}${pathname}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined
      ? (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body))
      : undefined,
  });
  const data = await resp.json().catch(() => ({}));
  return { status: resp.status, data };
}

function post(ctx, pathname, token, body) {
  return reqJson(ctx.baseUrl, pathname, { method: 'POST', token, body });
}

function getWithToken(ctx, pathname, token) {
  return reqJson(ctx.baseUrl, pathname, { token });
}

async function loginAs(ctx, openId, nickname = '测试萝卜') {
  const login = await reqJson(ctx.baseUrl, '/api/login', {
    method: 'POST',
    body: { openId, nickname },
  });
  assert.equal(login.status, 200, `login failed for ${openId}: ${JSON.stringify(login.data)}`);
  assert.ok(login.data.token);
  return login.data.token;
}

function sha256Sorted(parts) {
  return crypto.createHash('sha256').update(parts.slice().sort().join('')).digest('hex');
}

function encryptSsvPayload(payload, encodingKey = SSV_AES_KEY) {
  const key = Buffer.from(`${encodingKey}=`, 'base64');
  assert.equal(key.length, 32);
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([
    iv,
    cipher.update(JSON.stringify(payload), 'utf8'),
    cipher.final(),
  ]).toString('base64');
}

async function ssvUrlVerify(ctx, opts = {}) {
  const timestamp = opts.timestamp || '1700000000';
  const nonce = opts.nonce || 'nonce-echo';
  const echostr = opts.echostr || 'hello-echostr';
  const signature = opts.signature !== undefined
    ? opts.signature
    : sha256Sorted([SSV_TOKEN, timestamp, nonce]);
  const qs = new URLSearchParams({ signature, timestamp, nonce, echostr });
  return reqJson(ctx.baseUrl, `/api/ad/ssv?${qs.toString()}`);
}

async function ssvReward(ctx, payload, opts = {}) {
  const timestamp = opts.timestamp || '1700000000';
  const nonce = opts.nonce || 'nonce-reward';
  const encrypt = opts.encrypt !== undefined ? opts.encrypt : encryptSsvPayload(payload);
  const signature = opts.signature !== undefined
    ? opts.signature
    : sha256Sorted([SSV_TOKEN, timestamp, nonce, encrypt]);
  const qs = new URLSearchParams({ signature, timestamp, nonce, encrypt });
  return reqJson(ctx.baseUrl, `/api/ad/ssv?${qs.toString()}`);
}

function ssvPayload(intentId, openId, placement, transactionId) {
  return {
    transaction_id: transactionId || `txn_${crypto.randomUUID()}`,
    user_id: openId,
    reward_item: placement,
    reward_amount: 1,
    custom_data: intentId,
  };
}

async function createAdIntent(ctx, token, placement, requestId, winToken) {
  const body = { placement, requestId };
  if (winToken !== undefined) body.winToken = winToken;
  return post(ctx, '/api/ad/intent', token, body);
}

async function startLevel(ctx, token, levelId, requestId) {
  const body = { levelId };
  if (requestId !== undefined) body.requestId = requestId;
  return post(ctx, '/api/level/start', token, body);
}

async function completeLevel(ctx, token, body) {
  return post(ctx, '/api/level/complete', token, body);
}

async function startEndless(ctx, token) {
  return post(ctx, '/api/endless/start', token, {});
}

async function progressEndless(ctx, token, runToken, wave, requestId) {
  const body = { runToken, wave };
  if (requestId !== undefined) body.requestId = requestId;
  return post(ctx, '/api/endless/progress', token, body);
}

async function finishEndless(ctx, token, runToken, waves, requestId) {
  return post(ctx, '/api/endless/finish', token, { runToken, waves, requestId });
}

async function getProfile(ctx, token) {
  const r = await getWithToken(ctx, '/api/profile', token);
  assert.equal(r.status, 200);
  return r.data.user;
}

async function waitForJsonFile(file, predicate, timeoutMs = 2500) {
  const start = Date.now();
  for (;;) {
    try {
      const raw = fs.readFileSync(file, 'utf8');
      const parsed = JSON.parse(raw);
      if (predicate(parsed, raw)) return { raw, parsed };
    } catch (e) {
      // Missing file or a partially written temp file: keep polling.
    }
    if (Date.now() - start >= timeoutMs) {
      throw new Error(`timed out waiting for persisted state in ${file}`);
    }
    await delay(25);
  }
}

test('production config fails closed until WeChat SSV credentials are present', () => {
  const base = {
    NODE_ENV: 'production',
    WX_APP_ID: 'wx1',
    WX_APP_SECRET: 'sec',
    TOKEN_SECRET: '0123456789abcdef',
  };
  assert.throws(() => validateProdConfig({ NODE_ENV: 'production' }), /WX_APP_ID/);
  assert.throws(
    () => validateProdConfig({ ...base, TOKEN_SECRET: 'short' }),
    /TOKEN_SECRET/
  );
  assert.throws(
    () => validateProdConfig({ ...base, ALLOW_DEV_GUEST: 'true' }),
    /ALLOW_DEV_GUEST/
  );
  assert.throws(
    () => validateProdConfig(base),
    /WX_AD_SSV_TOKEN/
  );
  assert.throws(
    () => validateProdConfig({ ...base, WX_AD_SSV_TOKEN: 'ssv-token' }),
    /WX_AD_SSV_ENCODING_AES_KEY/
  );
  assert.throws(
    () => validateProdConfig({
      ...base,
      WX_AD_SSV_TOKEN: 'ssv-token',
      WX_AD_SSV_ENCODING_AES_KEY: 'too-short',
    }),
    /43-char/
  );
  assert.doesNotThrow(() => validateProdConfig({
    ...base,
    WX_AD_SSV_TOKEN: 'ssv-token',
    WX_AD_SSV_ENCODING_AES_KEY: SSV_AES_KEY,
  }));
});

test('SSV signature and AES helpers follow the documented ordering and key derivation', () => {
  const token = 'helper-ssv-token';
  const timestamp = '1700000000';
  const nonce = 'helper-nonce';
  const encrypt = 'helper-encrypt';

  const rewardSignature = computeWxAdSignature({ token, timestamp, nonce, encrypt });
  assert.equal(rewardSignature, sha256Sorted([token, timestamp, nonce, encrypt]));
  assert.equal(
    computeWxAdSignature({ token, timestamp, nonce }),
    sha256Sorted([token, timestamp, nonce])
  );

  assert.equal(
    verifyWxAdSignature({ token, timestamp, nonce, encrypt, signature: rewardSignature }),
    true
  );
  assert.equal(
    verifyWxAdSignature({ token, timestamp, nonce, encrypt, signature: '0'.repeat(64) }),
    false
  );
  // The helper accepts both common positional orderings.
  assert.equal(verifyWxAdSignature(token, rewardSignature, timestamp, nonce, encrypt), true);
  assert.equal(verifyWxAdSignature(token, timestamp, nonce, encrypt, rewardSignature), true);

  const payload = {
    transaction_id: 'txn-helper',
    user_id: 'helper-openid',
    reward_item: 'daily_checkin_3x',
    reward_amount: 1,
    custom_data: 'intent-helper',
  };
  const encrypted = encryptSsvPayload(payload);
  assert.deepEqual(decryptWxAdCallback(encrypted, SSV_AES_KEY), payload);
  assert.throws(() => decryptWxAdCallback(encrypted, 'too-short'));
});

test('SSV endpoint verifies echostr, rejects forged signatures, and pays daily ad checkin exactly once', async () => {
  const ctx = await startTestServer();
  try {
    const okEcho = await ssvUrlVerify(ctx);
    assert.equal(okEcho.status, 200);
    assert.deepEqual(okEcho.data, { echostr: 'hello-echostr' });

    const forgedEcho = await ssvUrlVerify(ctx, {
      nonce: 'different-nonce',
      signature: sha256Sorted([SSV_TOKEN, '1700000000', 'nonce-echo']),
    });
    assert.equal(forgedEcho.status, 403);

    const token = await loginAs(ctx, 'ssv_checkin_user', '广告签到萝卜');
    assert.equal((await getProfile(ctx, token)).coins, 320);

    const intentRes = await createAdIntent(ctx, token, 'daily_checkin_3x', 'intent-checkin-1');
    assert.equal(intentRes.status, 200);
    assert.equal(intentRes.data.ssvRequired, true);
    const intentId = intentRes.data.intentId;
    assert.ok(intentId);

    const beforeProof = await post(ctx, '/api/checkin', token, {
      withAd: true,
      adIntentId: intentId,
      requestId: 'checkin-before-ssv',
    });
    assert.equal(beforeProof.status, 202);
    assert.equal(beforeProof.data.ok, false);
    assert.equal(beforeProof.data.pending, true);
    assert.equal(beforeProof.data.code, 'AD_VERIFICATION_PENDING');
    assert.equal(beforeProof.data.retryAfterMs, 700);
    assert.equal((await getProfile(ctx, token)).coins, 320);

    const payload = ssvPayload(intentId, 'ssv_checkin_user', 'daily_checkin_3x', 'txn-checkin-valid');
    const forgedReward = await ssvReward(ctx, payload, { signature: '0'.repeat(64) });
    assert.equal(forgedReward.status, 403);
    assert.equal((await getProfile(ctx, token)).coins, 320);

    const goodReward = await ssvReward(ctx, payload);
    assert.equal(goodReward.status, 200);
    assert.deepEqual(goodReward.data, { is_valid: true });
    assert.equal((await getProfile(ctx, token)).coins, 620);

    const duplicateReward = await ssvReward(ctx, payload);
    assert.equal(duplicateReward.status, 200);
    // Idempotent acknowledgement: WeChat stops retrying, but no extra coins.
    assert.deepEqual(duplicateReward.data, { is_valid: true });
    assert.equal((await getProfile(ctx, token)).coins, 620);

    const afterProof = await post(ctx, '/api/checkin', token, {
      withAd: true,
      adIntentId: intentId,
      requestId: 'checkin-after-ssv',
    });
    assert.equal(afterProof.status, 200);
    assert.equal(afterProof.data.ok, true);
    assert.equal(afterProof.data.coins, 300);
    assert.equal(afterProof.data.verifiedBySSV, true);
    assert.equal(afterProof.data.user.coins, 620);

    const afterProofReplay = await post(ctx, '/api/checkin', token, {
      withAd: true,
      adIntentId: intentId,
      requestId: 'checkin-after-ssv',
    });
    assert.equal(afterProofReplay.status, 200);
    assert.equal(afterProofReplay.data.user.coins, 620);

    const secondIntent = await createAdIntent(ctx, token, 'daily_checkin_3x', 'intent-checkin-2');
    assert.equal(secondIntent.status, 429);
    assert.equal(secondIntent.data.code, 'AD_REWARD_ALREADY_GRANTED');
    assert.equal((await getProfile(ctx, token)).coins, 620);
  } finally {
    await ctx.cleanup();
  }
});

test('SSV reward commits durably before is_valid: failure returns 500 and rolls back; restart stays idempotent', async () => {
  const temp = makeTempFile();
  let failNextCommit = false;
  const beforeCommit = () => {
    if (failNextCommit) {
      failNextCommit = false;
      throw new Error('injected disk full');
    }
  };
  const payload = ssvPayload('durable-intent', 'ssv_durable_user', 'daily_checkin_3x', 'txn-durable-1');
  let intentId = '';

  const ctx1 = await startTestServer({ dataFile: temp.file, beforeCommit });
  try {
    const token = await loginAs(ctx1, 'ssv_durable_user', '持久化测试');
    const intent = await createAdIntent(ctx1, token, 'daily_checkin_3x', 'durable-intent-req');
    assert.equal(intent.status, 200);
    intentId = intent.data.intentId;
    payload.custom_data = intentId;
    ctx1.server.flushSaveSync();
    const beforeFile = fs.readFileSync(ctx1.file, 'utf8');

    failNextCommit = true;
    const failed = await ssvReward(ctx1, payload);
    assert.equal(failed.status, 500);
    assert.equal(failed.data.code, 'SSV_PERSIST_FAILED');
    assert.equal((await getProfile(ctx1, token)).coins, 320, 'failed persistence must roll back coins');
    assert.equal(fs.readFileSync(ctx1.file, 'utf8'), beforeFile, 'failed commit must leave previous file intact');

    // Same transaction retried after the storage recovers: pays once and is durable before responding.
    const accepted = await ssvReward(ctx1, payload);
    assert.equal(accepted.status, 200);
    assert.deepEqual(accepted.data, { is_valid: true });
    assert.equal((await getProfile(ctx1, token)).coins, 620);
    const savedAfterAck = JSON.parse(fs.readFileSync(ctx1.file, 'utf8'));
    assert.equal(savedAfterAck.users.ssv_durable_user.coins, 620, 'coins are already on disk when 200 is sent');
    assert.ok(savedAfterAck.adTransactions['txn-durable-1']);
    assert.equal(savedAfterAck.adIntents[intentId].status, 'completed');

    const duplicate = await ssvReward(ctx1, payload);
    assert.equal(duplicate.status, 200);
    assert.deepEqual(duplicate.data, { is_valid: true });
    assert.equal((await getProfile(ctx1, token)).coins, 620);
  } finally {
    await ctx1.cleanup();
  }

  const ctx2 = await startTestServer({ dataFile: temp.file });
  try {
    const token2 = await loginAs(ctx2, 'ssv_durable_user', '持久化测试');
    assert.equal((await getProfile(ctx2, token2)).coins, 620);
    const duplicateAfterRestart = await ssvReward(ctx2, payload);
    assert.equal(duplicateAfterRestart.status, 200);
    assert.deepEqual(duplicateAfterRestart.data, { is_valid: true });
    assert.equal((await getProfile(ctx2, token2)).coins, 620, 'restart + duplicate callback cannot double-pay');
  } finally {
    await ctx2.cleanup();
    fs.rmSync(temp.dir, { recursive: true, force: true });
  }
});

test('SSV failure with a pending normal save restores local state and the scheduled save persists prior progress', async () => {
  const temp = makeTempFile();
  let failNextCommit = false;
  const beforeCommit = () => {
    if (failNextCommit) {
      failNextCommit = false;
      throw new Error('injected disk full');
    }
  };
  const ctx = await startTestServer({ dataFile: temp.file, beforeCommit });
  try {
    const token = await loginAs(ctx, 'ssv_pending_user', '待保存萝卜');
    const intent = await createAdIntent(ctx, token, 'daily_checkin_3x', 'intent-pending-save');
    assert.equal(intent.status, 200);
    const intentId = intent.data.intentId;
    const normalCheckin = await post(ctx, '/api/checkin', token, { requestId: 'normal-checkin-before-ssv' });
    assert.equal(normalCheckin.status, 200);
    assert.equal(normalCheckin.data.user.coins, 420);
    ctx.server.flushSaveSync();
    const baseline = JSON.parse(fs.readFileSync(ctx.file, 'utf8'));
    assert.equal(baseline.users.ssv_pending_user.coins, 420);
    assert.equal(baseline.users.ssv_pending_user.lastCheckinDate, getTodayStr());
    assert.equal(baseline.adIntents[intentId].status, 'pending');

    const payload = ssvPayload(intentId, 'ssv_pending_user', 'daily_checkin_3x', 'txn-pending-fail');
    // A normal request leaves debounced (300ms) unsaved state, then the SSV
    // callback flushes and hits the injected failure.
    failNextCommit = true;
    const adEvent = await post(ctx, '/api/ad-event', token, { placement: 'battle_revive', outcome: 'rewarded' });
    assert.equal(adEvent.status, 200);
    const failed = await ssvReward(ctx, payload);
    assert.equal(failed.status, 500);
    assert.equal(failed.data.code, 'SSV_PERSIST_FAILED');

    // Wait for the scheduled save without issuing more requests, so the file
    // can only contain state that the pending timer persisted.
    const { raw: rawAfterFail, parsed: savedAfterFail } = await waitForJsonFile(
      ctx.file,
      (data) => Array.isArray(data.adEvents)
        && data.adEvents.some((ev) => ev.placement === 'battle_revive' && ev.outcome === 'rewarded')
    );
    assert.equal(rawAfterFail, JSON.stringify(JSON.parse(rawAfterFail)), 'saved data uses compact JSON');
    assert.equal(/\n\s+"/.test(rawAfterFail), false, 'saved data must not contain pretty-print indentation');
    assert.equal(savedAfterFail.users.ssv_pending_user.coins, 420, 'failed SSV reward is rolled back on disk');
    assert.equal(savedAfterFail.users.ssv_pending_user.lastCheckinDate, getTodayStr());
    assert.equal(savedAfterFail.users.ssv_pending_user.lastAdCheckinDate, '', 'rollback clears lastAdCheckinDate');
    assert.equal(savedAfterFail.users.ssv_pending_user.adRewardDate, '', 'rollback clears adRewardDate');
    assert.equal(savedAfterFail.users.ssv_pending_user.ledger.length, 1);
    assert.equal(savedAfterFail.users.ssv_pending_user.ledger[0].type, 'daily_checkin');
    assert.equal(savedAfterFail.users.ssv_pending_user.ledger[0].meta.withAd, false);
    assert.equal(savedAfterFail.adIntents[intentId].status, 'pending');
    assert.equal(
      Object.prototype.hasOwnProperty.call(savedAfterFail.adIntents[intentId], 'rewardDay'),
      false,
      'intent.rewardDay added inside the failed callback must be removed'
    );
    assert.equal(savedAfterFail.adTransactions['txn-pending-fail'], undefined);
    const today = getTodayStr();
    // The day bucket already existed (created by earlier metric bumps), with
    // empty bucket objects; rollback restores them to empty, not to mutated.
    assert.deepEqual(savedAfterFail.metrics.days[today].ssvRewards, {}, 'metrics added by the failed callback are rolled back');
    assert.deepEqual(savedAfterFail.metrics.days[today].ssvCoins, {});
    assert.equal(savedAfterFail.metrics.days[today].adEvents['battle_revive|rewarded'], 1,
      'the pending normal request state is persisted by the scheduled save');

    // Memory was restored too.
    const profileAfterFail = await getProfile(ctx, token);
    assert.equal(profileAfterFail.coins, 420);
    assert.equal(profileAfterFail.checkinStreak, 1);
    const intentAfterFail = await reqJson(
      ctx.baseUrl,
      `/api/ad/intent/status?intentId=${encodeURIComponent(intentId)}`,
      { token }
    );
    assert.equal(intentAfterFail.status, 200);
    assert.equal(intentAfterFail.data.status, 'pending');
    assert.equal(intentAfterFail.data.completed, false);
    assert.equal(intentAfterFail.data.grantedCoins, undefined);

    // Retrying the same transaction after storage recovers pays exactly once
    // and the file is already durable when the 200 response is sent.
    const accepted = await ssvReward(ctx, payload);
    assert.equal(accepted.status, 200);
    assert.deepEqual(accepted.data, { is_valid: true });
    const rawAfterAck = fs.readFileSync(ctx.file, 'utf8');
    assert.equal(rawAfterAck, JSON.stringify(JSON.parse(rawAfterAck)), 'saved data uses compact JSON');
    assert.equal(/\n\s+"/.test(rawAfterAck), false, 'saved data must not contain pretty-print indentation');
    const savedAfterAck = JSON.parse(rawAfterAck);
    assert.equal(savedAfterAck.users.ssv_pending_user.coins, 620);
    assert.equal(savedAfterAck.users.ssv_pending_user.lastAdCheckinDate, today);
    assert.equal(savedAfterAck.users.ssv_pending_user.adRewardDate, today);
    assert.equal(savedAfterAck.users.ssv_pending_user.adRewardCounts.daily_checkin_3x, 1);
    assert.equal(savedAfterAck.users.ssv_pending_user.ledger.length, 2);
    assert.equal(savedAfterAck.users.ssv_pending_user.ledger[1].type, 'daily_checkin');
    assert.equal(savedAfterAck.users.ssv_pending_user.ledger[1].meta.withAd, true);
    assert.equal(savedAfterAck.adIntents[intentId].status, 'completed');
    assert.equal(savedAfterAck.adIntents[intentId].rewardDay, today);
    assert.equal(savedAfterAck.adIntents[intentId].transactionId, 'txn-pending-fail');
    assert.ok(savedAfterAck.adTransactions['txn-pending-fail']);
    assert.equal(savedAfterAck.metrics.days[today].ssvRewards.daily_checkin_3x, 1);
    assert.equal(savedAfterAck.metrics.days[today].ssvCoins.daily_checkin_3x, 200);
    assert.equal((await getProfile(ctx, token)).coins, 620, 'retry pays the top-up exactly once');
  } finally {
    await ctx.cleanup();
    fs.rmSync(temp.dir, { recursive: true, force: true });
  }
});

test('SSV failure rollback removes metrics containers that did not exist and restores user logs exactly', async () => {
  const temp = makeTempFile();
  const today = getTodayStr();
  const now = Date.now();
  const intentId = 'preseeded-ssv-intent';
  const seedLedger = [
    { type: 'seed_entry', deltaCoins: 5, meta: { note: 'seed' }, ts: 111 },
    { type: 'seed_entry_2', deltaCoins: 7, meta: { note: 'keep' }, ts: 222 },
  ];
  fs.writeFileSync(temp.file, JSON.stringify({
    currentWeekKey: getWeekKey(),
    users: {
      ssv_preseed_user: {
        openId: 'ssv_preseed_user',
        nickname: '预置萝卜',
        coins: 320,
        weekKey: getWeekKey(),
        lastCheckinDate: '',
        lastAdCheckinDate: '',
        checkinStreak: 3,
        adRewardDate: '',
        adRewardCounts: { win_double_coins: 2 },
        ledger: seedLedger,
        updatedAt: 12345,
      },
    },
    runs: {},
    winTokens: {},
    adEvents: [],
    weeklyHistory: {},
    adIntents: {
      [intentId]: {
        intentId,
        openId: 'ssv_preseed_user',
        placement: 'daily_checkin_3x',
        winToken: '',
        createdDay: today,
        createdAt: now,
        expiresAt: now + 10 * 60 * 1000,
        status: 'pending',
        transactionId: '',
        grantedCoins: 0,
      },
    },
    adTransactions: {},
    metrics: {},
    levelSessions: {},
    riskEvents: [],
  }), 'utf8');

  let failNextCommit = false;
  const beforeCommit = () => {
    if (failNextCommit) {
      failNextCommit = false;
      throw new Error('injected disk full');
    }
  };
  const ctx = await startTestServer({ dataFile: temp.file, beforeCommit });
  try {
    const payload = ssvPayload(intentId, 'ssv_preseed_user', 'daily_checkin_3x', 'txn-preseed-fail');
    failNextCommit = true;
    const failed = await ssvReward(ctx, payload);
    assert.equal(failed.status, 500);
    assert.equal(failed.data.code, 'SSV_PERSIST_FAILED');

    // The failed callback scheduled a rollback save; wait for it, then inspect
    // both the file (compact JSON) and memory.
    const { raw: rawAfterFail, parsed: savedAfterFail } = await waitForJsonFile(
      ctx.file,
      (data) => data.users && data.users.ssv_preseed_user
    );
    assert.equal(rawAfterFail, JSON.stringify(JSON.parse(rawAfterFail)), 'saved data uses compact JSON');
    assert.equal(/\n\s+"/.test(rawAfterFail), false, 'saved data must not contain pretty-print indentation');
    assert.deepEqual(savedAfterFail.metrics, {}, 'metrics.days created by the failed callback must be deleted');
    assert.equal(Object.prototype.hasOwnProperty.call(savedAfterFail.metrics, 'days'), false);
    const u = savedAfterFail.users.ssv_preseed_user;
    assert.equal(u.coins, 320);
    assert.equal(u.checkinStreak, 3);
    assert.equal(u.lastCheckinDate, '');
    assert.equal(u.lastAdCheckinDate, '');
    assert.equal(u.adRewardDate, '');
    assert.deepEqual(u.adRewardCounts, { win_double_coins: 2 });
    assert.deepEqual(u.ledger, seedLedger);
    assert.equal(u.updatedAt, 12345);
    const savedIntent = savedAfterFail.adIntents[intentId];
    assert.equal(savedIntent.status, 'pending');
    assert.equal(savedIntent.grantedCoins, 0);
    assert.equal(savedIntent.totalCoins, undefined);
    assert.equal(savedIntent.transactionId, '');
    assert.equal(Object.prototype.hasOwnProperty.call(savedIntent, 'rewardDay'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(savedIntent, 'completedAt'), false);
    assert.deepEqual(savedAfterFail.adTransactions, {});

    // In-memory state agrees with the rolled-back file.
    const token = await loginAs(ctx, 'ssv_preseed_user', '预置萝卜');
    const profileAfterFail = await getProfile(ctx, token);
    assert.equal(profileAfterFail.coins, 320);
    assert.equal(profileAfterFail.checkinStreak, 3);
    assert.equal(profileAfterFail.lastCheckinDate, '');
    const intentAfterFail = await reqJson(
      ctx.baseUrl,
      `/api/ad/intent/status?intentId=${encodeURIComponent(intentId)}`,
      { token }
    );
    assert.equal(intentAfterFail.status, 200);
    assert.equal(intentAfterFail.data.status, 'pending');
    assert.equal(intentAfterFail.data.completed, false);

    // Retry the same transaction: pays once, and the day bucket (deleted on
    // rollback because it never existed) is recreated and durable on 200.
    const accepted = await ssvReward(ctx, payload);
    assert.equal(accepted.status, 200);
    assert.deepEqual(accepted.data, { is_valid: true });
    const rawAfterAck = fs.readFileSync(ctx.file, 'utf8');
    assert.equal(rawAfterAck, JSON.stringify(JSON.parse(rawAfterAck)), 'saved data uses compact JSON');
    const savedAfterAck = JSON.parse(rawAfterAck);
    const u2 = savedAfterAck.users.ssv_preseed_user;
    assert.equal(u2.coins, 620);
    assert.equal(u2.checkinStreak, 4);
    assert.equal(u2.lastCheckinDate, today);
    assert.equal(u2.lastAdCheckinDate, today);
    assert.equal(u2.adRewardDate, today);
    assert.deepEqual(u2.adRewardCounts, { daily_checkin_3x: 1 });
    assert.equal(u2.ledger.length, 3);
    assert.equal(u2.ledger[2].type, 'daily_checkin');
    assert.equal(u2.ledger[2].deltaCoins, 300);
    assert.equal(savedAfterAck.adIntents[intentId].status, 'completed');
    assert.equal(savedAfterAck.adIntents[intentId].rewardDay, today);
    assert.equal(savedAfterAck.adIntents[intentId].grantedCoins, 300);
    assert.equal(savedAfterAck.adIntents[intentId].totalCoins, 300);
    assert.ok(savedAfterAck.adTransactions['txn-preseed-fail']);
    assert.equal(savedAfterAck.metrics.days[today].ssvRewards.daily_checkin_3x, 1);
    assert.equal(savedAfterAck.metrics.days[today].ssvCoins.daily_checkin_3x, 300);
    assert.equal((await getProfile(ctx, token)).coins, 620, 'retry pays exactly once');
  } finally {
    await ctx.cleanup();
    fs.rmSync(temp.dir, { recursive: true, force: true });
  }
});

test('unauthenticated invalid SSV callbacks do not trigger whole-database disk writes', async () => {
  const ctx = await startTestServer();
  try {
    const token = await loginAs(ctx, 'ssv_flood_guard', '洪水测试');
    ctx.server.flushSaveSync();
    await delay(30);
    const before = fs.statSync(ctx.file).mtimeMs;
    const payload = ssvPayload('not-an-intent', 'ssv_flood_guard', 'daily_checkin_3x', 'txn-flood');
    for (let i = 0; i < 8; i += 1) {
      const res = await ssvReward(ctx, payload, { signature: 'f'.repeat(64) });
      assert.equal(res.status, 403);
    }
    await delay(450);
    const after = fs.statSync(ctx.file).mtimeMs;
    assert.equal(after, before, 'invalid SSV noise must not schedule a JSON flush');
    assert.ok((await getProfile(ctx, token)).coins === 320);
  } finally {
    await ctx.cleanup();
  }
});

test('normal checkin remains 100 coins, fake withAd is rejected, and requestId is endpoint-scoped', async () => {
  const ctx = await startTestServer();
  try {
    const token = await loginAs(ctx, 'normal_checkin_user', '普通签到萝卜');
    assert.equal((await getProfile(ctx, token)).coins, 320);

    const fakeAd = await post(ctx, '/api/checkin', token, {
      withAd: true,
      requestId: 'fake-with-ad',
    });
    assert.equal(fakeAd.status, 400);
    assert.equal(fakeAd.data.code, 'AD_PROOF_REQUIRED');
    assert.equal((await getProfile(ctx, token)).coins, 320);

    const fakeIntent = await post(ctx, '/api/checkin', token, {
      withAd: true,
      adIntentId: 'not-a-real-intent',
      requestId: 'fake-intent',
    });
    assert.equal(fakeIntent.status, 400);
    assert.equal(fakeIntent.data.code, 'AD_INTENT_INVALID');
    assert.equal((await getProfile(ctx, token)).coins, 320);

    const missingRequestId = await post(ctx, '/api/checkin', token, { withAd: false });
    assert.equal(missingRequestId.status, 400);
    assert.equal(missingRequestId.data.code, 'REQUEST_ID_REQUIRED');

    const normal = await post(ctx, '/api/checkin', token, {
      withAd: false,
      requestId: 'shared-endpoint-request-id',
    });
    assert.equal(normal.status, 200);
    assert.equal(normal.data.ok, true);
    assert.equal(normal.data.coins, 100);
    assert.equal(normal.data.user.coins, 420);

    const normalReplay = await post(ctx, '/api/checkin', token, {
      withAd: false,
      requestId: 'shared-endpoint-request-id',
    });
    assert.equal(normalReplay.status, 200);
    assert.equal(normalReplay.data.user.coins, 420);

    const sameDay = await post(ctx, '/api/checkin', token, {
      withAd: false,
      requestId: 'normal-same-day-2',
    });
    assert.equal(sameDay.status, 200);
    assert.equal(sameDay.data.alreadyClaimed, true);
    assert.equal(sameDay.data.user.coins, 420);

    // Same requestId on another endpoint must not collide with the checkin cache entry.
    const upgrade = await post(ctx, '/api/tower/upgrade', token, {
      towerId: 'bottle',
      requestId: 'shared-endpoint-request-id',
    });
    assert.equal(upgrade.status, 200);
    assert.equal(upgrade.data.level, 2);
    assert.equal(upgrade.data.user.coins, 300);
  } finally {
    await ctx.cleanup();
  }
});

test('ad intents are user-bound, supersedable, expiring, and daily-limited', async () => {
  const ctx = await startTestServer();
  try {
    const tokenA = await loginAs(ctx, 'ad_intent_user_a', '广告甲');
    const tokenB = await loginAs(ctx, 'ad_intent_user_b', '广告乙');

    const first = await createAdIntent(ctx, tokenA, 'daily_checkin_3x', 'intent-a-1');
    assert.equal(first.status, 200);
    const firstId = first.data.intentId;

    const second = await createAdIntent(ctx, tokenA, 'daily_checkin_3x', 'intent-a-2');
    assert.equal(second.status, 200);
    const secondId = second.data.intentId;
    assert.notEqual(firstId, secondId);

    const superseded = await ssvReward(
      ctx,
      ssvPayload(firstId, 'any_callback_user_id', 'daily_checkin_3x', 'txn-superseded')
    );
    assert.equal(superseded.status, 200);
    assert.deepEqual(superseded.data, { is_valid: false });

    // Platform user_id encoding is not assumed to equal openid; the signed
    // custom_data intent is bound to the user and is the attribution source.
    const accepted = await ssvReward(
      ctx,
      ssvPayload(secondId, 'platform_encoded_user_id', 'daily_checkin_3x', 'txn-accepted')
    );
    assert.equal(accepted.status, 200);
    assert.deepEqual(accepted.data, { is_valid: true });
    assert.equal((await getProfile(ctx, tokenA)).coins, 620);

    const intentB = await createAdIntent(ctx, tokenB, 'daily_checkin_3x', 'intent-b-1');
    assert.equal(intentB.status, 200);
    const crossUse = await post(ctx, '/api/checkin', tokenA, {
      withAd: true,
      adIntentId: intentB.data.intentId,
      requestId: 'cross-user-checkin',
    });
    assert.equal(crossUse.status, 400);
    assert.equal(crossUse.data.code, 'AD_INTENT_INVALID');
    assert.equal((await getProfile(ctx, tokenB)).coins, 320);

    const acceptedB = await ssvReward(
      ctx,
      ssvPayload(intentB.data.intentId, 'ad_intent_user_b', 'daily_checkin_3x', 'txn-accepted-b')
    );
    assert.equal(acceptedB.status, 200);
    assert.deepEqual(acceptedB.data, { is_valid: true });
    assert.equal((await getProfile(ctx, tokenB)).coins, 620);

    const tokenC = await loginAs(ctx, 'ad_intent_user_c', '广告丙');
    for (let i = 1; i <= 5; i++) {
      const r = await createAdIntent(ctx, tokenC, 'daily_checkin_3x', `intent-c-${i}`);
      assert.equal(r.status, 200, `intent ${i} should be allowed: ${JSON.stringify(r.data)}`);
    }
    const overRate = await createAdIntent(ctx, tokenC, 'daily_checkin_3x', 'intent-c-6');
    assert.equal(overRate.status, 429);
    assert.equal(overRate.data.code, 'AD_INTENT_RATE_LIMIT');
    assert.equal(overRate.data.layer, 'minute', 'failed/cancelled intents may hit transient create rate, not daily reward quota');

    // Failed load / show error / user cancel must not consume the real daily reward.
    const tokenD = await loginAs(ctx, 'ad_intent_user_d', '广告丁');
    const d1 = await createAdIntent(ctx, tokenD, 'daily_checkin_3x', 'intent-d-1');
    assert.equal(d1.status, 200);
    const cancelLoadFail = await post(ctx, '/api/ad/intent/cancel', tokenD, {
      intentId: d1.data.intentId,
      reason: 'load_fail',
    });
    assert.equal(cancelLoadFail.status, 200);
    assert.equal(cancelLoadFail.data.status, 'cancelled');
    const canceledSsv = await ssvReward(
      ctx,
      ssvPayload(d1.data.intentId, 'ad_intent_user_d', 'daily_checkin_3x', 'txn-cancelled')
    );
    assert.deepEqual(canceledSsv.data, { is_valid: false });
    assert.equal((await getProfile(ctx, tokenD)).coins, 320);

    const d2 = await createAdIntent(ctx, tokenD, 'daily_checkin_3x', 'intent-d-2');
    assert.equal(d2.status, 200, 'a failed/cancelled intent must not have consumed the daily reward');
    const cancelShowFail = await post(ctx, '/api/ad/intent/cancel', tokenD, {
      intentId: d2.data.intentId,
      reason: 'show_error',
    });
    assert.equal(cancelShowFail.data.status, 'cancelled');
    const cancelReplay = await post(ctx, '/api/ad/intent/cancel', tokenD, {
      intentId: d2.data.intentId,
      reason: 'user_cancel',
    });
    assert.equal(cancelReplay.status, 200, 'cancel is idempotent');
    assert.equal(cancelReplay.data.cancelled, false);

    const d3 = await createAdIntent(ctx, tokenD, 'daily_checkin_3x', 'intent-d-3');
    assert.equal(d3.status, 200);
    const pendingStatus = await reqJson(ctx.baseUrl, `/api/ad/intent/status?intentId=${encodeURIComponent(d3.data.intentId)}`, { token: tokenD });
    assert.equal(pendingStatus.status, 200);
    assert.equal(pendingStatus.data.completed, false);
    assert.equal(pendingStatus.data.status, 'pending');
    const crossStatus = await reqJson(ctx.baseUrl, `/api/ad/intent/status?intentId=${encodeURIComponent(d3.data.intentId)}`, { token: tokenA });
    assert.equal(crossStatus.status, 403);
    const d3Accepted = await ssvReward(
      ctx,
      ssvPayload(d3.data.intentId, 'ad_intent_user_d', 'daily_checkin_3x', 'txn-d3-valid')
    );
    assert.deepEqual(d3Accepted.data, { is_valid: true });
    assert.equal((await getProfile(ctx, tokenD)).coins, 620);
    const completedStatus = await reqJson(ctx.baseUrl, `/api/ad/intent/status?intentId=${encodeURIComponent(d3.data.intentId)}`, { token: tokenD });
    assert.equal(completedStatus.status, 200);
    assert.equal(completedStatus.data.completed, true);
    assert.equal(completedStatus.data.grantedCoins, 300);
    assert.equal(completedStatus.data.user.coins, 620);
    const cancelCompleted = await post(ctx, '/api/ad/intent/cancel', tokenD, {
      intentId: d3.data.intentId,
      reason: 'user_cancel',
    });
    assert.equal(cancelCompleted.status, 409);
    assert.equal(cancelCompleted.data.code, 'AD_INTENT_ALREADY_COMPLETED');
    const afterReward = await createAdIntent(ctx, tokenD, 'daily_checkin_3x', 'intent-d-4');
    assert.equal(afterReward.status, 429);
    assert.equal(afterReward.data.code, 'AD_REWARD_ALREADY_GRANTED');
    ctx.server.flushSaveSync();
    const persisted = JSON.parse(fs.readFileSync(ctx.file, 'utf8'));
    assert.equal(persisted.users.ad_intent_user_d.adRewardCounts.daily_checkin_3x, 1,
      'daily reward counter increments only after verified SSV success');
  } finally {
    await ctx.cleanup();
  }

  const expiringCtx = await startTestServer({ adIntentTtlMs: 40 });
  try {
    const token = await loginAs(expiringCtx, 'expired_intent_user', '过期广告');
    const intent = await createAdIntent(expiringCtx, token, 'daily_checkin_3x', 'intent-expire');
    assert.equal(intent.status, 200);
    await delay(80);
    const expiredStatus = await reqJson(
      expiringCtx.baseUrl,
      `/api/ad/intent/status?intentId=${encodeURIComponent(intent.data.intentId)}`,
      { token }
    );
    assert.equal(expiredStatus.status, 200, 'expired intents stay queryable until retention');
    assert.equal(expiredStatus.data.status, 'expired');
    assert.equal(expiredStatus.data.completed, false);
    const expiredCheckin = await post(expiringCtx, '/api/checkin', token, {
      withAd: true,
      adIntentId: intent.data.intentId,
      requestId: 'checkin-expired-intent',
    });
    assert.equal(expiredCheckin.status, 400);
    assert.ok(['AD_INTENT_INVALID', 'AD_INTENT_EXPIRED'].includes(expiredCheckin.data.code));
    const expiredCallback = await ssvReward(
      expiringCtx,
      ssvPayload(intent.data.intentId, 'expired_intent_user', 'daily_checkin_3x', 'txn-expired')
    );
    assert.equal(expiredCallback.status, 200);
    assert.deepEqual(expiredCallback.data, { is_valid: false });
    assert.equal((await getProfile(expiringCtx, token)).coins, 320);
  } finally {
    await expiringCtx.cleanup();
  }
});

test('ad intent create rate limit survives TTL expiry and pruning', async () => {
  const ctx = await startTestServer({ adIntentTtlMs: 40 });
  try {
    const token = await loginAs(ctx, 'intent_rate_ttl_user', '频控过期用户');
    const created = [];
    for (let i = 1; i <= 5; i++) {
      const r = await createAdIntent(ctx, token, 'daily_checkin_3x', `intent-rate-ttl-${i}`);
      assert.equal(r.status, 200, `intent ${i} should be allowed: ${JSON.stringify(r.data)}`);
      created.push(r.data.intentId);
    }
    await delay(80);
    // The last intent is now past its TTL; the next request prunes it to
    // status='expired' and retains it (no deletion, no 404). Earlier pending
    // intents were superseded by the later creates and are retained as well.
    const status = await reqJson(
      ctx.baseUrl,
      `/api/ad/intent/status?intentId=${encodeURIComponent(created[4])}`,
      { token }
    );
    assert.equal(status.status, 200);
    assert.equal(status.data.status, 'expired');
    assert.equal(status.data.completed, false);

    const overRate = await createAdIntent(ctx, token, 'daily_checkin_3x', 'intent-rate-ttl-6');
    assert.equal(overRate.status, 429, 'expired/pruned intents must not reset the create rate limit');
    assert.equal(overRate.data.code, 'AD_INTENT_RATE_LIMIT');
    assert.equal(overRate.data.layer, 'minute');
    assert.equal(overRate.data.retryAfterMs, 60 * 1000);

    ctx.server.flushSaveSync();
    const saved = JSON.parse(fs.readFileSync(ctx.file, 'utf8'));
    for (const id of created) {
      assert.ok(saved.adIntents[id], 'expired/superseded intent is retained until the retention window');
      // Earlier creates are superseded, or already expired if the TTL elapsed
      // between requests on a slow run; either way they must not be deleted.
      assert.ok(['superseded', 'expired'].includes(saved.adIntents[id].status));
    }
    assert.equal(saved.adIntents[created[4]].status, 'expired');
    assert.equal(saved.users.intent_rate_ttl_user.adIntentCreateLog.daily_checkin_3x.length, 5,
      'only the 5 successful creates are logged; the rejected 6th is not');
    assert.equal(JSON.stringify(saved).includes('intent-rate-ttl-6'), false);
  } finally {
    await ctx.cleanup();
  }
});

test('level sessions enforce ownership, timing, prerequisite levels, one-time tokens, and ignore client rewards', async () => {
  const ctx = await startTestServer({ levelMinClearMs: 0 });
  try {
    const tokenA = await loginAs(ctx, 'level_user_a', '关卡甲');
    const tokenB = await loginAs(ctx, 'level_user_b', '关卡乙');

    const firstStart = await startLevel(ctx, tokenA, 1);
    assert.equal(firstStart.status, 200);
    assert.ok(firstStart.data.levelToken);
    assert.ok(firstStart.data.expiresAt > firstStart.data.startedAt);

    const secondStart = await startLevel(ctx, tokenA, 1, 'start-level-1');
    assert.equal(secondStart.status, 200);
    const secondStartReplay = await startLevel(ctx, tokenA, 1, 'start-level-1');
    assert.equal(secondStartReplay.status, 200);
    assert.equal(secondStartReplay.data.levelToken, secondStart.data.levelToken);

    const supersededComplete = await completeLevel(ctx, tokenA, {
      levelToken: firstStart.data.levelToken,
      levelId: 1,
      stars: 2,
      goldenCarrot: false,
      allClear: false,
      requestId: 'complete-superseded-session',
    });
    assert.equal(supersededComplete.status, 400);
    assert.equal(supersededComplete.data.code, 'LEVEL_SESSION_INVALID');

    const noSession = await completeLevel(ctx, tokenA, {
      levelId: 1,
      stars: 1,
      goldenCarrot: false,
      allClear: false,
      requestId: 'complete-without-session',
    });
    assert.equal(noSession.status, 400);
    assert.equal(noSession.data.code, 'LEVEL_SESSION_REQUIRED');

    const firstClear = await completeLevel(ctx, tokenA, {
      levelToken: secondStart.data.levelToken,
      levelId: 1,
      stars: 2,
      goldenCarrot: false,
      allClear: false,
      obstaclesCleared: 2,
      mysteryBoxesCleared: 1,
      rewardCoins: 999999,
      requestId: 'complete-level-1',
    });
    assert.equal(firstClear.status, 200);
    assert.equal(firstClear.data.firstClear, true);
    assert.equal(firstClear.data.rewardCoins, 200);
    assert.equal(firstClear.data.user.coins, 520);
    assert.equal(firstClear.data.user.stars, 2);
    assert.equal(firstClear.data.user.goldenCarrots, 0);
    assert.ok(firstClear.data.winToken);

    const cachedComplete = await completeLevel(ctx, tokenA, {
      levelToken: secondStart.data.levelToken,
      levelId: 1,
      stars: 2,
      goldenCarrot: false,
      allClear: false,
      rewardCoins: 999999,
      requestId: 'complete-level-1',
    });
    assert.equal(cachedComplete.status, 200);
    assert.equal(cachedComplete.data.rewardCoins, 200);
    assert.equal(cachedComplete.data.user.coins, 520);

    const tokenReplay = await completeLevel(ctx, tokenA, {
      levelToken: secondStart.data.levelToken,
      levelId: 1,
      stars: 2,
      goldenCarrot: false,
      allClear: false,
      requestId: 'complete-level-1-replay',
    });
    assert.equal(tokenReplay.status, 400);
    assert.equal(tokenReplay.data.code, 'LEVEL_SESSION_USED');
    assert.equal((await getProfile(ctx, tokenA)).coins, 520);

    const level2Start = await startLevel(ctx, tokenA, 2);
    assert.equal(level2Start.status, 200);
    const level2Token = level2Start.data.levelToken;

    const crossUser = await completeLevel(ctx, tokenB, {
      levelToken: level2Token,
      levelId: 2,
      stars: 1,
      goldenCarrot: false,
      allClear: false,
      requestId: 'cross-user-level-2',
    });
    assert.equal(crossUser.status, 403);
    assert.equal(crossUser.data.code, 'LEVEL_SESSION_FORBIDDEN');
    assert.equal((await getProfile(ctx, tokenA)).coins, 520);

    const badGolden = await completeLevel(ctx, tokenA, {
      levelToken: level2Token,
      levelId: 2,
      stars: 3,
      goldenCarrot: false,
      allClear: false,
      requestId: 'bad-golden-1',
    });
    assert.equal(badGolden.status, 400);
    assert.equal(badGolden.data.code, 'INVALID_STAR_GOLDEN_COMBINATION');

    const badStars = await completeLevel(ctx, tokenA, {
      levelToken: level2Token,
      levelId: 2,
      stars: 2,
      goldenCarrot: true,
      allClear: false,
      requestId: 'bad-golden-2',
    });
    assert.equal(badStars.status, 400);
    assert.equal(badStars.data.code, 'INVALID_STAR_GOLDEN_COMBINATION');

    const level2Clear = await completeLevel(ctx, tokenA, {
      levelToken: level2Token,
      levelId: 2,
      stars: 1,
      goldenCarrot: false,
      allClear: false,
      rewardCoins: 500000,
      requestId: 'complete-level-2',
    });
    assert.equal(level2Clear.status, 200);
    assert.equal(level2Clear.data.firstClear, true);
    assert.equal(level2Clear.data.rewardCoins, 160);
    assert.equal(level2Clear.data.user.coins, 680);
    assert.ok(level2Clear.data.winToken);

    const reClearStart = await startLevel(ctx, tokenA, 1);
    assert.equal(reClearStart.status, 200);
    const reClear = await completeLevel(ctx, tokenA, {
      levelToken: reClearStart.data.levelToken,
      levelId: 1,
      stars: 3,
      goldenCarrot: true,
      allClear: true,
      rewardCoins: 999999,
      requestId: 'reclear-level-1',
    });
    assert.equal(reClear.status, 200);
    assert.equal(reClear.data.firstClear, false);
    assert.equal(reClear.data.rewardCoins, 0);
    assert.equal(reClear.data.winToken, null);
    assert.equal(reClear.data.user.coins, 680);
    assert.equal(reClear.data.user.stars, 4);
    assert.equal(reClear.data.user.goldenCarrots, 1);

    const level4Start = await startLevel(ctx, tokenA, 4);
    assert.equal(level4Start.status, 403);
    assert.equal(level4Start.data.code, 'PREVIOUS_LEVEL_NOT_CLEARED');

    // Failed run can be reported once for funnel analytics and cannot later be settled as a win.
    const level3Start = await startLevel(ctx, tokenA, 3);
    assert.equal(level3Start.status, 200);
    const failedRun = await post(ctx, '/api/level/fail', tokenA, {
      levelToken: level3Start.data.levelToken,
      requestId: 'fail-level-3',
    });
    assert.equal(failedRun.status, 200);
    assert.equal(failedRun.data.ok, true);
    const failedReplay = await post(ctx, '/api/level/fail', tokenA, {
      levelToken: level3Start.data.levelToken,
      requestId: 'fail-level-3',
    });
    assert.equal(failedReplay.status, 200);
    const winAfterFail = await completeLevel(ctx, tokenA, {
      levelToken: level3Start.data.levelToken,
      levelId: 3,
      stars: 3,
      goldenCarrot: true,
      allClear: true,
      requestId: 'win-after-fail',
    });
    assert.equal(winAfterFail.status, 400);
    assert.equal(winAfterFail.data.code, 'LEVEL_SESSION_INVALID');
    assert.equal((await getProfile(ctx, tokenA)).coins, 680);

    const level2BeforeLevel1 = await startLevel(ctx, tokenB, 2);
    assert.equal(level2BeforeLevel1.status, 403);
  } finally {
    await ctx.cleanup();
  }

  const timingCtx = await startTestServer({ levelMinClearMs: 5000, levelSessionTtlMs: 40 });
  try {
    const token = await loginAs(timingCtx, 'level_timing_user', '关卡计时');
    const started = await startLevel(timingCtx, token, 1);
    assert.equal(started.status, 200);
    const tooFast = await completeLevel(timingCtx, token, {
      levelToken: started.data.levelToken,
      levelId: 1,
      stars: 1,
      goldenCarrot: false,
      allClear: false,
      requestId: 'too-fast-level',
    });
    assert.equal(tooFast.status, 425);
    assert.equal(tooFast.data.code, 'LEVEL_TOO_FAST');
    assert.ok(tooFast.data.retryAfterMs > 0);
    assert.equal((await getProfile(timingCtx, token)).coins, 320);

    await delay(80);
    const expired = await completeLevel(timingCtx, token, {
      levelToken: started.data.levelToken,
      levelId: 1,
      stars: 1,
      goldenCarrot: false,
      allClear: false,
      requestId: 'expired-level-session',
    });
    assert.equal(expired.status, 400);
    assert.ok(['LEVEL_SESSION_EXPIRED', 'LEVEL_SESSION_INVALID'].includes(expired.data.code));
    assert.equal((await getProfile(timingCtx, token)).coins, 320);
  } finally {
    await timingCtx.cleanup();
  }
});

test('level double needs a verified SSV ad intent bound to the same winToken and never pays twice', async () => {
  const ctx = await startTestServer({ levelMinClearMs: 0 });
  try {
    const tokenA = await loginAs(ctx, 'double_user_a', '双倍甲');
    const tokenB = await loginAs(ctx, 'double_user_b', '双倍乙');

    const level1Start = await startLevel(ctx, tokenA, 1);
    const level1 = await completeLevel(ctx, tokenA, {
      levelToken: level1Start.data.levelToken,
      levelId: 1,
      stars: 2,
      goldenCarrot: false,
      allClear: false,
      requestId: 'double-level-1',
    });
    assert.equal(level1.status, 200);
    assert.equal(level1.data.rewardCoins, 200);
    const winToken1 = level1.data.winToken;

    const level2Start = await startLevel(ctx, tokenA, 2);
    const level2 = await completeLevel(ctx, tokenA, {
      levelToken: level2Start.data.levelToken,
      levelId: 2,
      stars: 1,
      goldenCarrot: false,
      allClear: false,
      requestId: 'double-level-2',
    });
    assert.equal(level2.status, 200);
    assert.equal(level2.data.rewardCoins, 160);
    const winToken2 = level2.data.winToken;
    assert.equal(level2.data.user.coins, 680);

    const onlyWinToken = await post(ctx, '/api/level/double', tokenA, {
      winToken: winToken2,
      requestId: 'double-without-ad',
    });
    assert.equal(onlyWinToken.status, 400);
    assert.equal(onlyWinToken.data.code, 'AD_PROOF_REQUIRED');
    assert.equal((await getProfile(ctx, tokenA)).coins, 680);

    const noWinTokenIntent = await createAdIntent(ctx, tokenA, 'win_double_coins', 'intent-no-win');
    assert.equal(noWinTokenIntent.status, 400);
    assert.equal(noWinTokenIntent.data.code, 'WIN_TOKEN_REQUIRED');

    const intent = await createAdIntent(
      ctx,
      tokenA,
      'win_double_coins',
      'intent-double-2',
      winToken2
    );
    assert.equal(intent.status, 200);
    const intentId = intent.data.intentId;

    const mismatchedWinToken = await post(ctx, '/api/level/double', tokenA, {
      winToken: winToken1,
      adIntentId: intentId,
      requestId: 'double-mismatch-token',
    });
    assert.equal(mismatchedWinToken.status, 400);
    assert.equal(mismatchedWinToken.data.code, 'AD_INTENT_MISMATCH');
    assert.equal((await getProfile(ctx, tokenA)).coins, 680);

    const pending = await post(ctx, '/api/level/double', tokenA, {
      winToken: winToken2,
      adIntentId: intentId,
      requestId: 'double-pending',
    });
    assert.equal(pending.status, 202);
    assert.equal(pending.data.pending, true);
    assert.equal(pending.data.code, 'AD_VERIFICATION_PENDING');
    assert.equal(pending.data.retryAfterMs, 700);
    assert.equal((await getProfile(ctx, tokenA)).coins, 680);

    const payload = ssvPayload(intentId, 'double_user_a', 'win_double_coins', 'txn-double-valid');

    const forged = await ssvReward(ctx, payload, { signature: 'f'.repeat(64) });
    assert.equal(forged.status, 403);
    assert.equal((await getProfile(ctx, tokenA)).coins, 680);

    const wrongPlacement = await ssvReward(ctx, {
      ...payload,
      transaction_id: 'txn-double-wrong-placement',
      reward_item: 'daily_checkin_3x',
    });
    assert.equal(wrongPlacement.status, 200);
    assert.deepEqual(wrongPlacement.data, { is_valid: false });
    assert.equal((await getProfile(ctx, tokenA)).coins, 680);

    // user_id is informational only; custom_data=intentId owns attribution.
    const paid = await ssvReward(ctx, {
      ...payload,
      user_id: 'platform_encoded_callback_user',
    });
    assert.equal(paid.status, 200);
    assert.deepEqual(paid.data, { is_valid: true });
    assert.equal((await getProfile(ctx, tokenA)).coins, 840);

    const finalResult = await post(ctx, '/api/level/double', tokenA, {
      winToken: winToken2,
      adIntentId: intentId,
      requestId: 'double-pending',
    });
    assert.equal(finalResult.status, 200);
    assert.equal(finalResult.data.ok, true);
    assert.equal(finalResult.data.bonusCoins, 160);
    assert.equal(finalResult.data.alreadyGranted, true);
    assert.equal(finalResult.data.user.coins, 840);

    const anotherRequestId = await post(ctx, '/api/level/double', tokenA, {
      winToken: winToken2,
      adIntentId: intentId,
      requestId: 'double-new-request-id',
    });
    assert.equal(anotherRequestId.status, 200);
    assert.equal(anotherRequestId.data.user.coins, 840);

    const duplicateCallback = await ssvReward(ctx, payload);
    assert.equal(duplicateCallback.status, 200);
    assert.deepEqual(duplicateCallback.data, { is_valid: true });
    assert.equal((await getProfile(ctx, tokenA)).coins, 840);

    const reuseIntent = await createAdIntent(
      ctx,
      tokenA,
      'win_double_coins',
      'intent-double-reuse',
      winToken2
    );
    assert.equal(reuseIntent.status, 400);
    assert.equal(reuseIntent.data.code, 'WIN_TOKEN_UNAVAILABLE');

    const crossIntent = await createAdIntent(
      ctx,
      tokenB,
      'win_double_coins',
      'intent-cross-b',
      winToken2
    );
    assert.equal(crossIntent.status, 403);
    assert.equal(crossIntent.data.code, 'WIN_TOKEN_FORBIDDEN');

    const crossDouble = await post(ctx, '/api/level/double', tokenB, {
      winToken: winToken2,
      adIntentId: intentId,
      requestId: 'double-cross-user',
    });
    assert.equal(crossDouble.status, 403);
    assert.equal(crossDouble.data.code, 'WIN_TOKEN_FORBIDDEN');
    assert.equal((await getProfile(ctx, tokenA)).coins, 840);
    assert.equal((await getProfile(ctx, tokenB)).coins, 320);
  } finally {
    await ctx.cleanup();
  }
});

test('idempotency cache stays compact and completed sessions/runs survive cache eviction', async () => {
  const ctx = await startTestServer({ levelMinClearMs: 0, endlessMinWaveMs: 0 });
  try {
    const token = await loginAs(ctx, 'durable_user', '耐久测试');

    const start1 = await startLevel(ctx, token, 1, 'durable-start-1');
    assert.equal(start1.status, 200);
    const complete1 = await completeLevel(ctx, token, {
      levelToken: start1.data.levelToken,
      levelId: 1,
      stars: 2,
      goldenCarrot: false,
      allClear: false,
      requestId: 'durable-complete-1',
    });
    assert.equal(complete1.status, 200);
    assert.equal(complete1.data.rewardCoins, 200);
    assert.equal(complete1.data.user.coins, 520);
    ctx.server.flushSaveSync();

    const savedAfterComplete = JSON.parse(fs.readFileSync(ctx.file, 'utf8'));
    const cache = savedAfterComplete.users.durable_user.recentRequests;
    const cacheKey = '/api/level/complete|durable-complete-1';
    assert.ok(cache[cacheKey], 'successful reply should be cached');
    assert.equal(Object.prototype.hasOwnProperty.call(cache[cacheKey].payload, 'user'), false,
      'cached reply must not persist the full profile snapshot');

    // Evict the 50-entry request-id cache with unrelated idempotent requests.
    for (let i = 0; i < 55; i += 1) {
      const evict = await startLevel(ctx, token, 1, `durable-evict-${i}`);
      assert.equal(evict.status, 200);
    }
    const replay = await completeLevel(ctx, token, {
      levelToken: start1.data.levelToken,
      levelId: 1,
      stars: 2,
      goldenCarrot: false,
      allClear: false,
      requestId: 'durable-complete-1',
    });
    assert.equal(replay.status, 200, 'session tombstone must survive cache eviction');
    assert.equal(replay.data.rewardCoins, 200);
    assert.equal(replay.data.user.coins, 520, 'replay must not add coins');
    assert.ok(replay.data.user, 'current authoritative profile is attached to replayed reply');

    const startRun = await startEndless(ctx, token);
    assert.equal(startRun.status, 200);
    const w1 = await progressEndless(ctx, token, startRun.data.runToken, 1, 'durable-wave-1');
    const w2 = await progressEndless(ctx, token, startRun.data.runToken, 2, 'durable-wave-2');
    assert.equal(w1.status, 200);
    assert.equal(w2.status, 200);
    const finish1 = await finishEndless(ctx, token, startRun.data.runToken, 2, 'durable-endless-1');
    assert.equal(finish1.status, 200);
    assert.equal(finish1.data.rewardCoins, 50);
    assert.equal(finish1.data.user.coins, 570);

    for (let i = 0; i < 55; i += 1) {
      const evict = await startLevel(ctx, token, 1, `durable-endless-evict-${i}`);
      assert.equal(evict.status, 200);
    }
    const replayRun = await finishEndless(ctx, token, startRun.data.runToken, 2, 'durable-endless-1');
    assert.equal(replayRun.status, 200, 'finished run tombstone must survive cache eviction');
    assert.equal(replayRun.data.rewardCoins, 50);
    assert.equal(replayRun.data.user.coins, 570, 'endless replay must not add coins');
  } finally {
    await ctx.cleanup();
  }
});

test('endless daily cap defers overflow as debt instead of silently deleting it', async () => {
  const ctx = await startTestServer({
    levelMinClearMs: 0,
    endlessMinWaveMs: 0,
    endlessDailyRewardCap: 100,
  });
  try {
    const token = await loginAs(ctx, 'endless_debt_user', '欠款测试');
    const start = await startEndless(ctx, token);
    assert.equal(start.status, 200);
    for (let wave = 1; wave <= 12; wave += 1) {
      const progress = await progressEndless(ctx, token, start.data.runToken, wave, `debt-wave-${wave}`);
      assert.equal(progress.status, 200);
    }
    const finish = await finishEndless(ctx, token, start.data.runToken, 12, 'debt-finish');
    assert.equal(finish.status, 200);
    assert.equal(finish.data.rewardCoins, 100, 'daily cap limits coins paid now');
    assert.equal(finish.data.deferredCoins, 200, 'overflow is recorded instead of discarded');
    assert.equal(finish.data.user.coins, 420);
    assert.equal(finish.data.user.weeklyEndlessBest, 12);
    assert.equal(finish.data.user.endlessRewardDebt, 200);

    const profile = await getProfile(ctx, token);
    assert.equal(profile.coins, 420);
    assert.equal(profile.endlessRewardDebt, 200);
  } finally {
    await ctx.cleanup();
  }
});

test('endless runs enforce server-side waves, replay rejection, and weekly-height-only rewards', async () => {
  const ctx = await startTestServer({ endlessMinWaveMs: 0 });
  try {
    const token = await loginAs(ctx, 'endless_secure_user', '无尽安全');
    assert.equal((await getProfile(ctx, token)).coins, 320);

    const run1 = await startEndless(ctx, token);
    assert.equal(run1.status, 200);
    assert.equal(run1.data.expiresAt - run1.data.startedAt, 60 * 60 * 1000);

    const run2 = await startEndless(ctx, token);
    assert.equal(run2.status, 200);
    const run2Token = run2.data.runToken;

    const oldProgress = await progressEndless(ctx, token, run1.data.runToken, 1);
    assert.equal(oldProgress.status, 400);
    assert.equal(oldProgress.data.code, 'ENDLESS_RUN_INVALID');
    const oldFinish = await finishEndless(ctx, token, run1.data.runToken, 0, 'finish-superseded-run');
    assert.equal(oldFinish.status, 400);

    const jumpedWave = await progressEndless(ctx, token, run2Token, 2);
    assert.equal(jumpedWave.status, 400);
    assert.equal(jumpedWave.data.code, 'INVALID_WAVE_SEQUENCE');
    assert.equal(jumpedWave.data.expectedWave, 1);

    const instantSixty = await finishEndless(ctx, token, run2Token, 60, 'finish-instant-60');
    assert.equal(instantSixty.status, 400);
    assert.equal(instantSixty.data.code, 'ENDLESS_WAVES_MISMATCH');
    assert.equal(instantSixty.data.serverWave, 0);
    assert.equal((await getProfile(ctx, token)).coins, 320);

    for (let wave = 1; wave <= 5; wave++) {
      const p = await progressEndless(
        ctx,
        token,
        run2Token,
        wave,
        wave === 1 ? 'progress-wave-1' : undefined
      );
      assert.equal(p.status, 200, `wave ${wave}: ${JSON.stringify(p.data)}`);
      assert.equal(p.data.wave, wave);
    }

    const wrongFinish = await finishEndless(ctx, token, run2Token, 4, 'finish-wrong-waves');
    assert.equal(wrongFinish.status, 400);
    assert.equal(wrongFinish.data.code, 'ENDLESS_WAVES_MISMATCH');

    const finish5 = await finishEndless(ctx, token, run2Token, 5, 'finish-run-2');
    assert.equal(finish5.status, 200);
    assert.equal(finish5.data.waves, 5);
    assert.equal(finish5.data.rewardCoins, 125);
    assert.equal(finish5.data.user.coins, 445);
    assert.equal(finish5.data.user.weeklyEndlessBest, 5);
    assert.equal(finish5.data.user.weeklyScore, 2500);

    const finish5Replay = await finishEndless(ctx, token, run2Token, 5, 'finish-run-2');
    assert.equal(finish5Replay.status, 200);
    assert.equal(finish5Replay.data.rewardCoins, 125);
    assert.equal(finish5Replay.data.user.coins, 445);

    const runReplay = await finishEndless(ctx, token, run2Token, 5, 'finish-run-2-replay');
    assert.equal(runReplay.status, 400);
    assert.equal(runReplay.data.code, 'ENDLESS_RUN_USED');
    assert.equal((await getProfile(ctx, token)).coins, 445);

    const run3 = await startEndless(ctx, token);
    assert.equal(run3.status, 200);
    for (let wave = 1; wave <= 2; wave++) {
      assert.equal((await progressEndless(ctx, token, run3.data.runToken, wave)).status, 200);
    }
    const finishBelowBest = await finishEndless(ctx, token, run3.data.runToken, 2, 'finish-run-3');
    assert.equal(finishBelowBest.status, 200);
    assert.equal(finishBelowBest.data.rewardCoins, 0);
    assert.equal(finishBelowBest.data.user.coins, 445);
    assert.equal(finishBelowBest.data.user.weeklyEndlessBest, 5);

    const run4 = await startEndless(ctx, token);
    assert.equal(run4.status, 200);
    for (let wave = 1; wave <= 7; wave++) {
      assert.equal((await progressEndless(ctx, token, run4.data.runToken, wave)).status, 200);
    }
    const finishNewBest = await finishEndless(ctx, token, run4.data.runToken, 7, 'finish-run-4');
    assert.equal(finishNewBest.status, 200);
    assert.equal(finishNewBest.data.rewardCoins, 50);
    assert.equal(finishNewBest.data.user.coins, 495);
    assert.equal(finishNewBest.data.user.weeklyEndlessBest, 7);
  } finally {
    await ctx.cleanup();
  }

  const timingCtx = await startTestServer({ endlessMinWaveMs: 5000, runTtlMs: 40 });
  try {
    const token = await loginAs(timingCtx, 'endless_timing_user', '无尽计时');
    const started = await startEndless(timingCtx, token);
    assert.equal(started.status, 200);
    const tooFast = await progressEndless(timingCtx, token, started.data.runToken, 1);
    assert.equal(tooFast.status, 425);
    assert.equal(tooFast.data.code, 'ENDLESS_TOO_FAST');
    assert.ok(tooFast.data.retryAfterMs > 0);
    assert.equal((await getProfile(timingCtx, token)).coins, 320);

    await delay(80);
    const expiredProgress = await progressEndless(timingCtx, token, started.data.runToken, 1);
    assert.equal(expiredProgress.status, 400);
    assert.equal(expiredProgress.data.code, 'ENDLESS_RUN_INVALID');
    assert.equal((await getProfile(timingCtx, token)).coins, 320);
  } finally {
    await timingCtx.cleanup();
  }
});

test('security state persists, expired ad intents are retained as expired, and risk events never contain secrets', async () => {
  const ctx = await startTestServer({
    levelMinClearMs: 5000,
    endlessMinWaveMs: 5000,
    adIntentTtlMs: 40,
  });
  try {
    const secretOpenId = 'risk_user_sensitive_openid';
    const token = await loginAs(ctx, secretOpenId, '风控用户');

    const level = await startLevel(ctx, token, 1);
    assert.equal(level.status, 200);
    const tooFastLevel = await completeLevel(ctx, token, {
      levelToken: level.data.levelToken,
      levelId: 1,
      stars: 1,
      goldenCarrot: false,
      allClear: false,
      requestId: 'risk-level-fast',
    });
    assert.equal(tooFastLevel.status, 425);

    const run = await startEndless(ctx, token);
    assert.equal(run.status, 200);
    const tooFastWave = await progressEndless(ctx, token, run.data.runToken, 1);
    assert.equal(tooFastWave.status, 425);

    const forgedCallback = await ssvReward(
      ctx,
      ssvPayload('risk-intent-not-created', secretOpenId, 'daily_checkin_3x', 'txn-risk-forged'),
      { signature: 'a'.repeat(64) }
    );
    assert.equal(forgedCallback.status, 403);

    const intent = await createAdIntent(ctx, token, 'daily_checkin_3x', 'risk-intent-request');
    assert.equal(intent.status, 200);
    const intentId = intent.data.intentId;
    await delay(80);

    // Any authenticated or public request prunes expired state before handling.
    const config = await reqJson(ctx.baseUrl, '/api/config');
    assert.equal(config.status, 200);
    ctx.server.flushSaveSync();

    const saved = JSON.parse(fs.readFileSync(ctx.file, 'utf8'));
    assert.ok(Array.isArray(saved.riskEvents));
    assert.ok(saved.riskEvents.length >= 2, 'level/endless too-fast events are persisted');
    assert.ok(saved.riskEvents.length <= 200);
    assert.ok(saved.adIntents && typeof saved.adIntents === 'object');
    assert.ok(saved.adTransactions && typeof saved.adTransactions === 'object');
    assert.ok(saved.levelSessions && typeof saved.levelSessions === 'object');
    // Expired pending intents are retained as status='expired' until the
    // retention window (expiresAt + 24h) passes, instead of being deleted.
    assert.ok(saved.adIntents[intentId], 'expired intent must still be persisted before retention');
    assert.equal(saved.adIntents[intentId].status, 'expired');
    assert.ok(Number(saved.adIntents[intentId].expiredAt) > 0, 'expiry timestamp is recorded');

    // Analytics counters are written into the persisted data and are reportable offline.
    const today = getTodayStr();
    assert.ok(saved.metrics && saved.metrics.days && saved.metrics.days[today]);
    const metricDay = saved.metrics.days[today];
    assert.equal(metricDay.levelStarts['1'], 1);
    assert.equal(metricDay.endlessStarts.all, 1);
    assert.equal(metricDay.adIntents.daily_checkin_3x, 1);
    assert.ok(metricDay.ssvRejects.invalid_signature >= 1, 'invalid SSV noise is counted without polluting risk ring');
    assert.equal(saved.users[secretOpenId].firstSeenDate, today);
    assert.ok(saved.users[secretOpenId].seenDates.includes(today));

    const riskJson = JSON.stringify(saved.riskEvents);
    const secrets = [
      token,
      secretOpenId,
      level.data.levelToken,
      run.data.runToken,
      intentId,
      'txn-risk-forged',
    ];
    for (const secret of secrets) {
      assert.equal(riskJson.includes(secret), false, `risk event leaked ${secret}`);
    }
    for (const ev of saved.riskEvents) {
      assert.equal(Object.prototype.hasOwnProperty.call(ev, 'openId'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(ev, 'token'), false);
      assert.ok(ev.type);
      assert.ok(ev.ts);
      assert.match(ev.playerId, /^(?:|p_[0-9a-f]{12})$/);
    }

    const reloaded = loadData(ctx.file, false);
    assert.ok(reloaded.riskEvents.length >= 2);
    assert.ok(reloaded.adIntents && typeof reloaded.adIntents === 'object');
  } finally {
    await ctx.cleanup();
  }
});

test('non-security economy, upgrade, skin, achievement, sync, leaderboard, ad-event, and seed features do not regress', async () => {
  const ctx = await startTestServer({ endlessMinWaveMs: 0 });
  try {
    const token = await loginAs(ctx, 'regression_user', '回归萝卜');

    const config = await reqJson(ctx.baseUrl, '/api/config');
    assert.equal(config.status, 200);
    assert.equal(config.data.adPolicy.ssvRequired, true);
    assert.equal(config.data.adPolicy.dailyCheckinCoins, 100);
    assert.equal(config.data.adPolicy.dailyAdCheckinCoins, 300);
    assert.equal(config.data.adPolicy.interstitialCooldownSec, 90);
    assert.equal(config.data.adPolicy.minLevelForInterstitial, 3);
    assert.equal(config.data.adPolicy.dailyInterstitialLimit, 6);
    assert.equal(config.data.adPolicy.newUserProtectHours, 0);

    const checkin = await post(ctx, '/api/checkin', token, {
      withAd: false,
      requestId: 'shared-endpoint-request-id',
    });
    assert.equal(checkin.status, 200);
    assert.equal(checkin.data.user.coins, 420);

    const run = await startEndless(ctx, token);
    assert.equal(run.status, 200);
    for (let wave = 1; wave <= 10; wave++) {
      const p = await progressEndless(ctx, token, run.data.runToken, wave);
      assert.equal(p.status, 200);
    }
    const endless = await finishEndless(ctx, token, run.data.runToken, 10, 'regression-endless');
    assert.equal(endless.status, 200);
    assert.equal(endless.data.rewardCoins, 250);
    assert.equal(endless.data.user.coins, 670);
    assert.equal(endless.data.user.weeklyEndlessBest, 10);

    const achievement = await post(ctx, '/api/achievement/claim', token, {
      achievementId: 'endless_10',
      requestId: 'achievement-1',
    });
    assert.equal(achievement.status, 200);
    assert.equal(achievement.data.rewardCoins, 260);
    assert.equal(achievement.data.user.coins, 930);
    const achievementReplay = await post(ctx, '/api/achievement/claim', token, {
      achievementId: 'endless_10',
      requestId: 'achievement-1',
    });
    assert.equal(achievementReplay.status, 200);
    assert.equal(achievementReplay.data.user.coins, 930);
    const achievementDuplicate = await post(ctx, '/api/achievement/claim', token, {
      achievementId: 'endless_10',
      requestId: 'achievement-2',
    });
    assert.equal(achievementDuplicate.status, 400);
    assert.equal((await getProfile(ctx, token)).coins, 930);

    const upgrade = await post(ctx, '/api/tower/upgrade', token, {
      towerId: 'bottle',
      requestId: 'shared-endpoint-request-id',
    });
    assert.equal(upgrade.status, 200);
    assert.equal(upgrade.data.level, 2);
    assert.equal(upgrade.data.cost, 120);
    assert.equal(upgrade.data.user.coins, 810);
    const upgradeReplay = await post(ctx, '/api/tower/upgrade', token, {
      towerId: 'bottle',
      requestId: 'shared-endpoint-request-id',
    });
    assert.equal(upgradeReplay.status, 200);
    assert.equal(upgradeReplay.data.user.coins, 810);

    const skin = await post(ctx, '/api/skin/unlock', token, {
      skinId: 'cool',
      requestId: 'skin-1',
    });
    assert.equal(skin.status, 200);
    assert.equal(skin.data.cost, 220);
    assert.equal(skin.data.user.coins, 590);
    assert.equal(skin.data.user.skin, 'cool');
    assert.ok(skin.data.user.unlockedSkins.includes('cool'));
    const skinReplay = await post(ctx, '/api/skin/unlock', token, {
      skinId: 'cool',
      requestId: 'skin-1',
    });
    assert.equal(skinReplay.status, 200);
    assert.equal(skinReplay.data.user.coins, 590);

    const sync = await post(ctx, '/api/sync', token, {
      coins: 999999,
      stars: 72,
      skin: 'rich',
      nickname: '诚实玩家',
    });
    assert.equal(sync.status, 200);
    assert.equal(sync.data.user.coins, 590);
    assert.equal(sync.data.user.stars, 0);
    assert.equal(sync.data.user.skin, 'cool');
    assert.equal(sync.data.user.nickname, '诚实玩家');
    assert.equal(sync.data.user.unlockedSkins.includes('rich'), false);
    assert.equal((await getProfile(ctx, token)).coins, 590);

    const unauthAdEvent = await reqJson(ctx.baseUrl, '/api/ad-event', {
      method: 'POST',
      body: { placement: 'battle_revive', outcome: 'rewarded' },
    });
    assert.equal(unauthAdEvent.status, 401);
    const badPlacement = await post(ctx, '/api/ad-event', token, {
      placement: 'evil_placement',
      outcome: 'rewarded',
    });
    assert.equal(badPlacement.status, 400);
    const adEvent = await post(ctx, '/api/ad-event', token, {
      placement: 'battle_revive',
      outcome: 'rewarded',
    });
    assert.equal(adEvent.status, 200);

    const spoofedBoard = await reqJson(
      ctx.baseUrl,
      '/api/leaderboard?tab=weekly&openId=regression_user'
    );
    assert.equal(spoofedBoard.status, 200);
    assert.equal(spoofedBoard.data.myRank, null);
    assert.ok(spoofedBoard.data.list.some((row) => row.isSeed));
    for (const row of spoofedBoard.data.list) {
      assert.equal(row.openId, undefined);
      assert.ok(row.playerId.startsWith('p_'));
    }

    const weeklyBoard = await getWithToken(ctx, '/api/leaderboard?tab=weekly', token);
    assert.equal(weeklyBoard.status, 200);
    assert.ok(weeklyBoard.data.myRank >= 1);
    const me = weeklyBoard.data.list.find((row) => row.isMe);
    assert.ok(me);
    assert.equal(me.score, 5000);
    assert.equal(me.weeklyEndlessBest, 10);

    const permanentBoard = await getWithToken(ctx, '/api/leaderboard?tab=permanent', token);
    assert.equal(permanentBoard.status, 200);
    assert.equal(permanentBoard.data.myRank, 5);
  } finally {
    await ctx.cleanup();
  }
});

test('weekly rollover archives the old top list and resets the user weekly endless best', async () => {
  const temp = makeTempFile();
  const oldWeek = '1999-W01';
  const oldUser = {
    openId: 'rollover_user',
    nickname: '周重置萝卜',
    skin: 'classic',
    unlockedSkins: ['classic'],
    coins: 100,
    stars: 10,
    goldenCarrots: 2,
    endlessBest: 9,
    weeklyEndlessBest: 9,
    weekKey: oldWeek,
    weeklyScore: 4500,
    permanentScore: 4200,
    score: 8700,
    lastCheckinDate: '',
    lastAdCheckinDate: '',
    checkinStreak: 2,
    towerTech: { bottle: 1, sun: 1, lemon: 1, windmill: 1, tesla: 1, rocket: 1 },
    levelStats: {},
    claimedAchievements: [],
    stats: { obstacles: 0, mysteryBoxes: 0, totalWins: 0 },
    recentRequests: {},
    ledger: [],
    updatedAt: Date.now(),
  };
  fs.writeFileSync(
    temp.file,
    JSON.stringify({
      currentWeekKey: oldWeek,
      users: { rollover_user: oldUser },
      runs: {},
      winTokens: {},
      adEvents: [],
      weeklyHistory: {},
    }),
    'utf8'
  );
  const ctx = await startTestServer({ dataFile: temp.file });
  try {
    const config = await reqJson(ctx.baseUrl, '/api/config');
    assert.equal(config.status, 200);
    const login = await reqJson(ctx.baseUrl, '/api/login', {
      method: 'POST',
      body: { openId: 'rollover_user' },
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.user.weekKey, getWeekKey());
    assert.equal(login.data.user.weeklyEndlessBest, 0);
    assert.equal(login.data.user.weeklyScore, 0);
    assert.equal(login.data.user.endlessBest, 9);

    ctx.server.flushSaveSync();
    const saved = JSON.parse(fs.readFileSync(temp.file, 'utf8'));
    assert.ok(Array.isArray(saved.weeklyHistory[oldWeek]));
    assert.equal(saved.weeklyHistory[oldWeek][0].weeklyEndlessBest, 9);
    assert.equal(saved.weeklyHistory[oldWeek][0].playerId.startsWith('p_'), true);
    assert.equal(saved.weeklyHistory[oldWeek][0].openId, undefined);
  } finally {
    await ctx.cleanup();
    fs.rmSync(temp.dir, { recursive: true, force: true });
  }
});

test('legacy request-id cache is migrated to compact envelopes without profile snapshots', () => {
  const temp = makeTempFile();
  fs.writeFileSync(
    temp.file,
    JSON.stringify({
      users: {
        legacy_cache_user: {
          openId: 'legacy_cache_user',
          nickname: '旧缓存',
          coins: 100,
          recentRequests: {
            '/api/level/complete|old-raw': { ok: true, coins: 200, user: { coins: 9999, nickname: 'old' } },
            '/api/checkin|old-wrapped': {
              status: 200,
              payload: { ok: true, coins: 100, user: { coins: 8888, nickname: 'old2' } },
              ts: 123,
            },
          },
        },
      },
    }),
    'utf8'
  );
  const db = loadData(temp.file, false);
  const cache = db.users.legacy_cache_user.recentRequests;
  assert.ok(cache['/api/level/complete|old-raw'].payload);
  assert.equal(cache['/api/level/complete|old-raw'].hadUser, true);
  assert.equal(cache['/api/level/complete|old-raw'].payload.user, undefined);
  assert.ok(cache['/api/checkin|old-wrapped'].payload);
  assert.equal(cache['/api/checkin|old-wrapped'].hadUser, true);
  assert.equal(cache['/api/checkin|old-wrapped'].payload.user, undefined);
  assert.equal(JSON.stringify(cache).includes('9999'), false);
  assert.equal(JSON.stringify(cache).includes('8888'), false);
  fs.rmSync(temp.dir, { recursive: true, force: true });
});

test('token helpers, corrupt data quarantine, and malformed body handling still work', () => {
  const secret = '0123456789abcdef0123456789abcdef';
  const tok = signToken('openid_abc', secret);
  const parts = tok.split('.');
  assert.equal(parts.length, 5);
  assert.equal(parts[4].length, 64);
  assert.equal(verifyToken(tok, secret).openId, 'openid_abc');
  const flipped = `${parts.slice(0, 4).join('.')}.${parts[4].slice(0, 63)}${parts[4].endsWith('a') ? 'b' : 'a'}`;
  assert.equal(verifyToken(flipped, secret), null);
  assert.equal(verifyToken(tok, 'wrong-secret-key'), null);

  const { dir, file } = makeTempFile('data.json');
  fs.writeFileSync(file, '{broken json', 'utf8');
  const db = loadData(file, false);
  assert.ok(db.users.seed_1);
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('data.json.corrupt.')));
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(sanitizeNickname('\x00\x07萝卜\n王\x7f'), '萝卜王');
});
