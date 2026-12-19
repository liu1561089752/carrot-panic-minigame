import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  createAppServer,
  validateProdConfig,
  signToken,
  verifyToken,
  sanitizeNickname,
  loadData,
} = require('../server.js');

function makeTempFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'carrot-td-test-'));
  return { dir, file: path.join(dir, name || 'data.json') };
}

async function startTestServer(extraOpts = {}) {
  const { dir, file } = makeTempFile();
  const server = createAppServer({
    port: 0,
    host: '127.0.0.1',
    dataFile: file,
    env: {
      NODE_ENV: 'test',
      TOKEN_SECRET: 'test-secret-key-at-least-16-chars',
      ...extraOpts.env,
    },
    ...extraOpts,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    server,
    baseUrl,
    dir,
    file,
    async cleanup() {
      await server.closeApp();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function reqJson(baseUrl, pathname, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const resp = await fetch(`${baseUrl}${pathname}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)) : undefined,
  });
  const data = await resp.json().catch(() => ({}));
  return { status: resp.status, data };
}

test('production fail-closed checks', () => {
  assert.throws(() => validateProdConfig({ NODE_ENV: 'production' }), /WX_APP_ID/);
  assert.throws(
    () => validateProdConfig({ NODE_ENV: 'production', WX_APP_ID: 'wx1', WX_APP_SECRET: 'sec', TOKEN_SECRET: 'short' }),
    /TOKEN_SECRET/
  );
  assert.throws(
    () =>
      validateProdConfig({
        NODE_ENV: 'production',
        WX_APP_ID: 'wx1',
        WX_APP_SECRET: 'sec',
        TOKEN_SECRET: '0123456789abcdef',
        ALLOW_DEV_GUEST: 'true',
      }),
    /ALLOW_DEV_GUEST/
  );
  assert.doesNotThrow(() =>
    validateProdConfig({
      NODE_ENV: 'production',
      WX_APP_ID: 'wx1',
      WX_APP_SECRET: 'sec',
      TOKEN_SECRET: '0123456789abcdef',
    })
  );
});

test('full 64-char HMAC token verification uses timingSafeEqual and rejects forged tokens', () => {
  const secret = '0123456789abcdef0123456789abcdef';
  const tok = signToken('openid_abc', secret);
  const parts = tok.split('.');
  assert.equal(parts.length, 5);
  assert.equal(parts[4].length, 64);

  const ok = verifyToken(tok, secret);
  assert.equal(ok.openId, 'openid_abc');

  const flipped = `${parts.slice(0, 4).join('.')}.${parts[4].slice(0, 63)}${parts[4].endsWith('a') ? 'b' : 'a'}`;
  assert.equal(verifyToken(flipped, secret), null);
  assert.equal(verifyToken(tok, 'wrong-secret-key'), null);
});

test('corrupted data.json is quarantined instead of silently discarded', () => {
  const { dir, file } = makeTempFile('data.json');
  fs.writeFileSync(file, '{broken json', 'utf8');
  const db = loadData(file, false);
  assert.ok(db.users.seed_1);
  const files = fs.readdirSync(dir);
  assert.ok(files.some((f) => f.startsWith('data.json.corrupt.')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('corrupt JSON body returns 400 and nickname strips control chars', async () => {
  const ctx = await startTestServer();
  try {
    const bad = await reqJson(ctx.baseUrl, '/api/login', {
      method: 'POST',
      body: '{"bad":',
    });
    assert.equal(bad.status, 400);
    assert.equal(sanitizeNickname('\x00\x07萝卜\n王\x7f'), '萝卜王');
  } finally {
    await ctx.cleanup();
  }
});

test('authoritative economy: profile recovery, idempotency, upgrades, skins, checkin & sync hardening', async () => {
  const ctx = await startTestServer();
  try {
    const login = await reqJson(ctx.baseUrl, '/api/login', {
      method: 'POST',
      body: { openId: 'player_1', nickname: '测试萝卜' },
    });
    assert.equal(login.status, 200);
    const token = login.data.token;
    assert.equal(login.data.user.coins, 320);

    // Refresh token works
    const refreshed = await reqJson(ctx.baseUrl, '/api/auth/refresh', {
      method: 'POST',
      token,
      body: {},
    });
    assert.equal(refreshed.status, 200);
    assert.ok(refreshed.data.token);

    // Server checkin adds coins and rejects duplicate same-day checkin
    const checkin1 = await reqJson(ctx.baseUrl, '/api/checkin', {
      method: 'POST',
      token,
      body: { withAd: false },
    });
    assert.equal(checkin1.status, 200);
    assert.equal(checkin1.data.coins, 100);
    assert.equal(checkin1.data.user.coins, 420);

    const checkin2 = await reqJson(ctx.baseUrl, '/api/checkin', {
      method: 'POST',
      token,
      body: { withAd: true },
    });
    assert.equal(checkin2.data.alreadyClaimed, true);
    assert.equal(checkin2.data.user.coins, 420);

    // /api/sync cannot forge coins or stars or locked skin
    const tamper = await reqJson(ctx.baseUrl, '/api/sync', {
      method: 'POST',
      token,
      body: { coins: 999999, stars: 72, skin: 'rich', nickname: '诚实玩家' },
    });
    assert.equal(tamper.status, 200);
    assert.equal(tamper.data.user.coins, 420);
    assert.equal(tamper.data.user.stars, 0);
    assert.equal(tamper.data.user.skin, 'classic');
    assert.equal(tamper.data.user.nickname, '诚实玩家');

    // Tower upgrade validates cost and requestId idempotency
    const upg1 = await reqJson(ctx.baseUrl, '/api/tower/upgrade', {
      method: 'POST',
      token,
      body: { towerId: 'bottle', requestId: 'req-upg-1' },
    });
    assert.equal(upg1.status, 200);
    assert.equal(upg1.data.level, 2);
    assert.equal(upg1.data.user.coins, 300);

    const upgDup = await reqJson(ctx.baseUrl, '/api/tower/upgrade', {
      method: 'POST',
      token,
      body: { towerId: 'bottle', requestId: 'req-upg-1' },
    });
    assert.equal(upgDup.status, 200);
    assert.equal(upgDup.data.user.coins, 300);

    // Cannot skip directly to level 5
    const skipLvl = await reqJson(ctx.baseUrl, '/api/level/complete', {
      method: 'POST',
      token,
      body: { levelId: 5, stars: 3, goldenCarrot: true },
    });
    assert.equal(skipLvl.status, 403);

    // Complete level 1 with 3 stars + allClear -> +300 coins, goldenCarrot=true
    const win1 = await reqJson(ctx.baseUrl, '/api/level/complete', {
      method: 'POST',
      token,
      body: { levelId: 1, stars: 3, goldenCarrot: true, allClear: true, requestId: 'req-win-1' },
    });
    assert.equal(win1.status, 200);
    assert.equal(win1.data.rewardCoins, 300);
    assert.equal(win1.data.user.coins, 600);
    assert.equal(win1.data.user.stars, 3);
    assert.equal(win1.data.user.goldenCarrots, 1);

    // Double reward via winToken works once
    const dbl1 = await reqJson(ctx.baseUrl, '/api/level/double', {
      method: 'POST',
      token,
      body: { winToken: win1.data.winToken, requestId: 'req-dbl-1' },
    });
    assert.equal(dbl1.status, 200);
    assert.equal(dbl1.data.user.coins, 900);
    const dblReuse = await reqJson(ctx.baseUrl, '/api/level/double', {
      method: 'POST',
      token,
      body: { winToken: win1.data.winToken, requestId: 'req-dbl-2' },
    });
    assert.equal(dblReuse.status, 400);

    // Unlock skin 'cool' (cost 220)
    const skin1 = await reqJson(ctx.baseUrl, '/api/skin/unlock', {
      method: 'POST',
      token,
      body: { skinId: 'cool', requestId: 'req-skin-1' },
    });
    assert.equal(skin1.status, 200);
    assert.equal(skin1.data.user.coins, 680);
    assert.equal(skin1.data.user.skin, 'cool');
    assert.ok(skin1.data.user.unlockedSkins.includes('cool'));

    // Profile recovery reflects all persisted authoritative state
    const prof = await reqJson(ctx.baseUrl, '/api/profile', { token });
    assert.equal(prof.status, 200);
    assert.equal(prof.data.user.coins, 680);
    assert.equal(prof.data.user.stars, 3);
  } finally {
    await ctx.cleanup();
  }
});

test('endless runToken lifecycle + leaderboard privacy and weekly/permanent split', async () => {
  const ctx = await startTestServer();
  try {
    const login = await reqJson(ctx.baseUrl, '/api/login', {
      method: 'POST',
      body: { openId: 'secret_openid_xyz', nickname: '无尽大佬' },
    });
    const token = login.data.token;

    const startRun = await reqJson(ctx.baseUrl, '/api/endless/start', {
      method: 'POST',
      token,
      body: {},
    });
    assert.equal(startRun.status, 200);
    const runToken = startRun.data.runToken;

    const finish = await reqJson(ctx.baseUrl, '/api/endless/finish', {
      method: 'POST',
      token,
      body: { runToken, waves: 12, requestId: 'req-endless-1' },
    });
    assert.equal(finish.status, 200);
    assert.equal(finish.data.waves, 12);
    assert.equal(finish.data.rewardCoins, 300);
    assert.equal(finish.data.user.weeklyScore, 6000);

    // One-time runToken cannot be re-submitted with another requestId
    const replay = await reqJson(ctx.baseUrl, '/api/endless/finish', {
      method: 'POST',
      token,
      body: { runToken, waves: 50, requestId: 'req-endless-2' },
    });
    assert.equal(replay.status, 400);

    // Leaderboard never leaks openId and ignores ?openId= spoofing
    const lbSpoof = await reqJson(ctx.baseUrl, '/api/leaderboard?tab=weekly&openId=secret_openid_xyz');
    assert.equal(lbSpoof.status, 200);
    assert.equal(lbSpoof.data.myRank, null);
    for (const row of lbSpoof.data.list) {
      assert.equal(row.openId, undefined);
      assert.ok(row.playerId.startsWith('p_'));
    }

    const lbWeekly = await reqJson(ctx.baseUrl, '/api/leaderboard?tab=weekly', { token });
    assert.equal(lbWeekly.status, 200);
    assert.ok(lbWeekly.data.myRank >= 1);
    const meWeekly = lbWeekly.data.list.find((r) => r.isMe);
    assert.ok(meWeekly);
    assert.equal(meWeekly.score, 6000);

    const lbPerm = await reqJson(ctx.baseUrl, '/api/leaderboard?tab=permanent', { token });
    assert.equal(lbPerm.status, 200);
    // Still 0 stars & 0 golden carrots -> permanent rank below seeds
    assert.equal(lbPerm.data.myRank, 5);
  } finally {
    await ctx.cleanup();
  }
});

test('ad-event requires auth and validates placement/outcome allowlist', async () => {
  const ctx = await startTestServer();
  try {
    const login = await reqJson(ctx.baseUrl, '/api/login', {
      method: 'POST',
      body: { openId: 'ad_tester' },
    });
    const token = login.data.token;

    const unauth = await reqJson(ctx.baseUrl, '/api/ad-event', {
      method: 'POST',
      body: { placement: 'battle_revive', outcome: 'rewarded' },
    });
    assert.equal(unauth.status, 401);

    const badPlacement = await reqJson(ctx.baseUrl, '/api/ad-event', {
      method: 'POST',
      token,
      body: { placement: 'evil_placement', outcome: 'rewarded' },
    });
    assert.equal(badPlacement.status, 400);

    const ok = await reqJson(ctx.baseUrl, '/api/ad-event', {
      method: 'POST',
      token,
      body: { placement: 'battle_revive', outcome: 'rewarded' },
    });
    assert.equal(ok.status, 200);
  } finally {
    await ctx.cleanup();
  }
});
