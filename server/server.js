const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const DATA_FILE = path.join(__dirname, 'data.json');

function loadData() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    }
  } catch (e) {
    // fallback to default
  }
  return {
    users: {
      seed_1: { openId: 'seed_1', nickname: '萝卜护卫队长', skin: 'rich', stars: 68, goldenCarrots: 21, endlessBest: 32, score: 49000, updatedAt: Date.now() },
      seed_2: { openId: 'seed_2', nickname: '摸鱼达人阿波', skin: 'cool', stars: 54, goldenCarrots: 16, endlessBest: 24, score: 37800, updatedAt: Date.now() },
      seed_3: { openId: 'seed_3', nickname: '宇航小脆波', skin: 'astronaut', stars: 39, goldenCarrots: 11, endlessBest: 17, score: 26800, updatedAt: Date.now() },
      seed_4: { openId: 'seed_4', nickname: '太阳花拆迁办', skin: 'classic', stars: 21, goldenCarrots: 6, endlessBest: 12, score: 15900, updatedAt: Date.now() },
    },
    adEvents: [],
  };
}

let db = loadData();
let saveTimer = null;

function flushSaveSync() {
  try {
    const tmpFile = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
    fs.renameSync(tmpFile, DATA_FILE);
  } catch (e) {
    // ignore write error
  }
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushSaveSync();
  }, 400);
}

function clampInt(val, min, max) {
  const n = Math.floor(Number(val));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve) => {
    let settled = false;
    let raw = '';
    const done = (val) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 262144) {
        req.destroy();
        done({});
      }
    });
    req.on('error', () => done({}));
    req.on('close', () => done({}));
    req.on('end', () => {
      try {
        done(raw ? JSON.parse(raw) : {});
      } catch (e) {
        done({});
      }
    });
  });
}

function getTodayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }

  const urlObj = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = urlObj.pathname;

  if (req.method === 'GET' && pathname === '/api/config') {
    sendJson(res, 200, {
      ok: true,
      serverTime: Date.now(),
      seasonName: 'S2 深海摸鱼季',
      notice: '24关全4章已上线！周赛无尽冲榜火热开启~',
      weeklyBuff: { id: 'endless_overclock', title: '本周词缀: 全塔攻速+15% / 开局+80G', fireRateMult: 1.15, bonusGold: 80 },
      adPolicy: {
        interstitialCooldownSec: 120,
        minLevelForInterstitial: 2,
        rewardDoubleMultiplier: 2,
        dailyCheckinCoins: 100,
        dailyAdCheckinCoins: 300,
      },
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/login') {
    const body = await readBody(req);
    const openId = String(body.openId || body.deviceId || `guest_${Date.now()}`).trim().slice(0, 64);
    const nickname = String(body.nickname || '小萝卜玩家').trim().slice(0, 20) || '小萝卜玩家';
    if (!db.users[openId]) {
      db.users[openId] = {
        openId,
        nickname,
        skin: String(body.skin || 'classic').slice(0, 24),
        stars: 0,
        goldenCarrots: 0,
        endlessBest: 0,
        score: 0,
        lastCheckinDate: '',
        checkinStreak: 0,
        updatedAt: Date.now(),
      };
      scheduleSave();
    } else if (body.nickname) {
      db.users[openId].nickname = nickname;
      scheduleSave();
    }
    sendJson(res, 200, { ok: true, user: db.users[openId] });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/sync') {
    const body = await readBody(req);
    const openId = String(body.openId || '').trim().slice(0, 64);
    if (!openId) {
      sendJson(res, 400, { ok: false, error: 'missing openId' });
      return;
    }
    const prev = db.users[openId] || {
      openId,
      nickname: '小萝卜玩家',
      skin: 'classic',
      stars: 0,
      goldenCarrots: 0,
      endlessBest: 0,
      score: 0,
      lastCheckinDate: '',
      checkinStreak: 0,
    };
    const stars = Math.max(prev.stars || 0, clampInt(body.stars, 0, 72));
    const goldenCarrots = Math.max(prev.goldenCarrots || 0, clampInt(body.goldenCarrots, 0, 24));
    const endlessBest = Math.max(prev.endlessBest || 0, clampInt(body.endlessBest, 0, 500));
    const score = Math.max(
      prev.score || 0,
      stars * 300 + goldenCarrots * 600 + endlessBest * 500
    );
    const safeTech = Object.assign({}, prev.towerTech || {});
    if (body.towerTech && typeof body.towerTech === 'object') {
      const allowedT = ['bottle', 'sun', 'lemon', 'windmill', 'tesla', 'rocket'];
      for (let i = 0; i < allowedT.length; i++) {
        const k = allowedT[i];
        safeTech[k] = Math.max(safeTech[k] || 1, clampInt(body.towerTech[k], 1, 5));
      }
    }
    const allowedSkins = ['classic', 'cool', 'astronaut', 'rich'];
    const skinSet = new Set(Array.isArray(prev.unlockedSkins) ? prev.unlockedSkins : ['classic']);
    if (Array.isArray(body.unlockedSkins)) {
      for (let i = 0; i < body.unlockedSkins.length; i++) {
        if (allowedSkins.indexOf(body.unlockedSkins[i]) >= 0) skinSet.add(body.unlockedSkins[i]);
      }
    }
    const reqSkin = String(body.skin || '').slice(0, 24);
    const safeSkin = allowedSkins.indexOf(reqSkin) >= 0 ? reqSkin : (prev.skin || 'classic');
    db.users[openId] = {
      ...prev,
      nickname: body.nickname ? String(body.nickname).trim().slice(0, 20) : prev.nickname,
      skin: safeSkin,
      stars,
      goldenCarrots,
      endlessBest,
      towerTech: safeTech,
      unlockedSkins: Array.from(skinSet),
      coins: clampInt(body.coins !== undefined ? body.coins : (prev.coins || 0), 0, 999999),
      score,
      updatedAt: Date.now(),
    };
    scheduleSave();
    sendJson(res, 200, { ok: true, user: db.users[openId] });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/checkin') {
    const body = await readBody(req);
    const openId = String(body.openId || '').trim().slice(0, 64);
    if (!openId) {
      sendJson(res, 400, { ok: false, error: 'missing openId' });
      return;
    }
    const today = getTodayStr();
    const user = db.users[openId] || {
      openId,
      nickname: '小萝卜玩家',
      skin: 'classic',
      stars: 0,
      goldenCarrots: 0,
      endlessBest: 0,
      score: 0,
      lastCheckinDate: '',
      checkinStreak: 0,
    };
    if (user.lastCheckinDate === today) {
      sendJson(res, 200, { ok: false, alreadyClaimed: true, coins: 0, user });
      return;
    }
    const mult = body.withAd ? 3 : 1;
    const coins = 100 * mult;
    user.lastCheckinDate = today;
    user.checkinStreak = (user.checkinStreak || 0) + 1;
    user.updatedAt = Date.now();
    db.users[openId] = user;
    scheduleSave();
    sendJson(res, 200, { ok: true, coins, streak: user.checkinStreak, user });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/leaderboard') {
    const openId = urlObj.searchParams.get('openId') || '';
    const sorted = Object.values(db.users).sort((a, b) => (b.score || 0) - (a.score || 0));
    const list = sorted.slice(0, 20).map((u, idx) => ({
      rank: idx + 1,
      openId: u.openId,
      nickname: u.nickname,
      skin: u.skin || 'classic',
      stars: u.stars || 0,
      goldenCarrots: u.goldenCarrots || 0,
      endlessBest: u.endlessBest || 0,
      score: u.score || 0,
    }));
    const fullRank = sorted.findIndex((x) => x.openId === openId) + 1;
    sendJson(res, 200, { ok: true, list, myRank: fullRank || null });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/ad-event') {
    const body = await readBody(req);
    db.adEvents.push({
      openId: String(body.openId || '').slice(0, 64),
      placement: String(body.placement || '').slice(0, 48),
      outcome: String(body.outcome || '').slice(0, 24),
      ts: Date.now(),
    });
    if (db.adEvents.length > 500) {
      db.adEvents = db.adEvents.slice(-500);
    }
    scheduleSave();
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 404, { ok: false, error: 'not found' });
});

server.listen(PORT, () => {
  console.log(`Carrot TD Node server listening on http://127.0.0.1:${PORT}`);
});
