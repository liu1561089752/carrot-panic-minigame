const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function loadEnvFile() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim();
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch (e) {
    // ignore malformed .env
  }
}

loadEnvFile();

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const DATA_FILE = path.join(__dirname, 'data.json');
const WX_APP_ID = process.env.WX_APP_ID || '';
const WX_APP_SECRET = process.env.WX_APP_SECRET || '';
const ALLOW_DEV_GUEST = process.env.ALLOW_DEV_GUEST === 'true';
const TOKEN_SECRET = process.env.TOKEN_SECRET || crypto.randomBytes(24).toString('hex');
const MAX_USERS = 10000;
const RATE_LIMIT_WINDOW_MS = 60000;
const RATE_LIMIT_MAX_REQ = 90;

const ipBuckets = new Map();
const activeRunTokens = new Map();

function getWeekKey() {
  const d = new Date();
  const first = new Date(d.getFullYear(), 0, 1);
  const week = Math.ceil((((d - first) / 86400000) + first.getDay() + 1) / 7);
  return `${d.getFullYear()}-W${week}`;
}

function loadData() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    }
  } catch (e) {
    // fallback to default
  }
  const curWeek = getWeekKey();
  return {
    users: {
      seed_1: { openId: 'seed_1', nickname: '萝卜队长(示例)', skin: 'rich', stars: 68, goldenCarrots: 21, endlessBest: 32, weeklyEndlessBest: 32, weekKey: curWeek, score: 49000, isSeed: true, updatedAt: Date.now() },
      seed_2: { openId: 'seed_2', nickname: '摸鱼阿波(示例)', skin: 'cool', stars: 54, goldenCarrots: 16, endlessBest: 24, weeklyEndlessBest: 24, weekKey: curWeek, score: 37800, isSeed: true, updatedAt: Date.now() },
      seed_3: { openId: 'seed_3', nickname: '宇航脆波(示例)', skin: 'astronaut', stars: 39, goldenCarrots: 11, endlessBest: 17, weeklyEndlessBest: 17, weekKey: curWeek, score: 26800, isSeed: true, updatedAt: Date.now() },
      seed_4: { openId: 'seed_4', nickname: '拆迁办(示例)', skin: 'classic', stars: 21, goldenCarrots: 6, endlessBest: 12, weeklyEndlessBest: 12, weekKey: curWeek, score: 15900, isSeed: true, updatedAt: Date.now() },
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

function signToken(openId) {
  const exp = Date.now() + 7 * 86400 * 1000;
  const payload = `${openId}.${exp}`;
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('hex').slice(0, 24);
  return `${payload}.${sig}`;
}

function verifyToken(token, openId) {
  if (typeof token !== 'string' || !openId) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [tokId, expStr, sig] = parts;
  if (tokId !== openId) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(`${tokId}.${expStr}`).digest('hex').slice(0, 24);
  return sig === expected;
}

function checkRateLimit(ip) {
  const now = Date.now();
  const rec = ipBuckets.get(ip);
  if (!rec || now - rec.start > RATE_LIMIT_WINDOW_MS) {
    ipBuckets.set(ip, { start: now, count: 1 });
    return true;
  }
  rec.count += 1;
  return rec.count <= RATE_LIMIT_MAX_REQ;
}

function code2Session(code) {
  return new Promise((resolve) => {
    if (!WX_APP_ID || !WX_APP_SECRET || !code) {
      resolve({ ok: false, error: 'missing credentials or code' });
      return;
    }
    const url =
      `https://api.weixin.qq.com/sns/jscode2session?appid=${encodeURIComponent(WX_APP_ID)}` +
      `&secret=${encodeURIComponent(WX_APP_SECRET)}` +
      `&js_code=${encodeURIComponent(code)}` +
      '&grant_type=authorization_code';
    const req = https.get(url, { timeout: 3500 }, (resp) => {
      let body = '';
      resp.on('data', (chunk) => { body += chunk; });
      resp.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          if (parsed && parsed.openid) {
            resolve({ ok: true, openid: String(parsed.openid) });
          } else {
            resolve({ ok: false, errcode: parsed.errcode || -1, errmsg: parsed.errmsg || 'invalid code' });
          }
        } catch (e) {
          resolve({ ok: false, error: 'bad json from wechat' });
        }
      });
    });
    req.on('error', () => resolve({ ok: false, error: 'wechat network error' }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'wechat timeout' });
    });
  });
}

function ensureWeeklyRollover(user, curWeek) {
  if (!user || user.isSeed) return;
  if (user.weekKey !== curWeek) {
    user.weekKey = curWeek;
    user.weeklyEndlessBest = 0;
    user.score = (user.stars || 0) * 300 + (user.goldenCarrots || 0) * 600;
  }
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

  const clientIp = (req.socket && req.socket.remoteAddress) || 'unknown';
  if (!checkRateLimit(clientIp)) {
    sendJson(res, 429, { ok: false, error: 'rate limit exceeded' });
    return;
  }

  const urlObj = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = urlObj.pathname;
  const curWeek = getWeekKey();

  if (req.method === 'GET' && pathname === '/api/config') {
    sendJson(res, 200, {
      ok: true,
      serverTime: Date.now(),
      wechatAuthEnabled: Boolean(WX_APP_ID && WX_APP_SECRET),
      seasonName: `${curWeek} 摸鱼周赛`,
      notice: '24关全4章已上线！周赛无尽冲榜每周刷新~',
      weeklyBuff: { id: `week_${curWeek}`, title: '本周词缀: 全塔攻速+15% / 开局+80G', fireRateMult: 1.15, bonusGold: 80 },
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
    const hasWxSecret = Boolean(WX_APP_ID && WX_APP_SECRET);
    let openId = '';

    if (hasWxSecret) {
      if (body.code) {
        const wxRes = await code2Session(String(body.code).trim());
        if (!wxRes.ok || !wxRes.openid) {
          sendJson(res, 401, { ok: false, error: 'wechat code2Session failed', errcode: wxRes.errcode });
          return;
        }
        openId = wxRes.openid;
      } else if (ALLOW_DEV_GUEST && body.openId) {
        openId = String(body.openId).trim().slice(0, 64);
      } else {
        sendJson(res, 401, { ok: false, error: 'missing wx.login code' });
        return;
      }
    } else {
      openId = String(body.openId || body.deviceId || `guest_${Date.now()}`).trim().slice(0, 64);
    }

    const nickname = String(body.nickname || '小萝卜玩家').trim().slice(0, 20) || '小萝卜玩家';
    if (!db.users[openId]) {
      if (Object.keys(db.users).length >= MAX_USERS) {
        sendJson(res, 429, { ok: false, error: 'user capacity reached' });
        return;
      }
      db.users[openId] = {
        openId,
        nickname,
        skin: 'classic',
        stars: 0,
        goldenCarrots: 0,
        endlessBest: 0,
        weeklyEndlessBest: 0,
        weekKey: curWeek,
        score: 0,
        lastCheckinDate: '',
        checkinStreak: 0,
        updatedAt: Date.now(),
      };
      scheduleSave();
    } else {
      ensureWeeklyRollover(db.users[openId], curWeek);
      if (body.nickname) {
        db.users[openId].nickname = nickname;
      }
      scheduleSave();
    }
    const token = signToken(openId);
    sendJson(res, 200, { ok: true, token, verified: hasWxSecret && Boolean(body.code), user: db.users[openId] });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/endless/start') {
    const body = await readBody(req);
    const openId = String(body.openId || '').trim().slice(0, 64);
    if (!verifyToken(body.token, openId)) {
      sendJson(res, 401, { ok: false, error: 'invalid session token' });
      return;
    }
    const runToken = crypto.randomBytes(16).toString('hex');
    activeRunTokens.set(runToken, { openId, createdAt: Date.now() });
    if (activeRunTokens.size > 5000) {
      const oldest = activeRunTokens.keys().next().value;
      activeRunTokens.delete(oldest);
    }
    sendJson(res, 200, { ok: true, runToken });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/sync') {
    const body = await readBody(req);
    const openId = String(body.openId || '').trim().slice(0, 64);
    if (!openId || !db.users[openId] || !verifyToken(body.token, openId)) {
      sendJson(res, 401, { ok: false, error: 'unauthorized sync' });
      return;
    }
    const prev = db.users[openId];
    ensureWeeklyRollover(prev, curWeek);

    const reqStars = clampInt(body.stars, 0, 72);
    const maxStepStars = Math.min(72, (prev.stars || 0) + 18);
    const stars = Math.max(prev.stars || 0, Math.min(reqStars, maxStepStars));
    const reqGolden = clampInt(body.goldenCarrots, 0, 24);
    const goldenCarrots = Math.max(prev.goldenCarrots || 0, Math.min(reqGolden, Math.floor(stars / 3)));

    let endlessBest = prev.endlessBest || 0;
    let weeklyEndlessBest = prev.weeklyEndlessBest || 0;
    const reqEndless = clampInt(body.endlessBest, 0, 500);
    if (reqEndless > weeklyEndlessBest || reqEndless > endlessBest) {
      const runInfo = body.endlessRunToken ? activeRunTokens.get(body.endlessRunToken) : null;
      if (runInfo && runInfo.openId === openId) {
        const cappedWeekly = Math.min(reqEndless, weeklyEndlessBest + 60);
        weeklyEndlessBest = Math.max(weeklyEndlessBest, cappedWeekly);
        endlessBest = Math.max(endlessBest, weeklyEndlessBest);
        activeRunTokens.delete(body.endlessRunToken);
      }
    }

    const score = stars * 300 + goldenCarrots * 600 + weeklyEndlessBest * 500;
    const safeTech = Object.assign({}, prev.towerTech || {});
    if (body.towerTech && typeof body.towerTech === 'object') {
      const allowedT = ['bottle', 'sun', 'lemon', 'windmill', 'tesla', 'rocket'];
      for (let i = 0; i < allowedT.length; i++) {
        const k = allowedT[i];
        safeTech[k] = Math.max(safeTech[k] || 1, clampInt(body.towerTech[k], 1, 8));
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
      weeklyEndlessBest,
      weekKey: curWeek,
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
    if (!openId || !db.users[openId] || !verifyToken(body.token, openId)) {
      sendJson(res, 401, { ok: false, error: 'unauthorized checkin' });
      return;
    }
    const today = getTodayStr();
    const user = db.users[openId];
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
    const allUsers = Object.values(db.users);
    for (let i = 0; i < allUsers.length; i++) {
      ensureWeeklyRollover(allUsers[i], curWeek);
    }
    const sorted = allUsers.sort((a, b) => (b.score || 0) - (a.score || 0));
    const list = sorted.slice(0, 20).map((u, idx) => ({
      rank: idx + 1,
      openId: u.openId,
      nickname: u.nickname,
      skin: u.skin || 'classic',
      stars: u.stars || 0,
      goldenCarrots: u.goldenCarrots || 0,
      endlessBest: u.weeklyEndlessBest !== undefined ? u.weeklyEndlessBest : (u.endlessBest || 0),
      score: u.score || 0,
    }));
    const fullRank = sorted.findIndex((x) => x.openId === openId) + 1;
    sendJson(res, 200, { ok: true, weekKey: curWeek, list, myRank: fullRank || null });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/ad-event') {
    const body = await readBody(req);
    const openId = String(body.openId || '').slice(0, 64);
    if (!openId || !db.users[openId]) {
      sendJson(res, 400, { ok: false, error: 'unknown user' });
      return;
    }
    db.adEvents.push({
      openId,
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
  console.log(`Carrot TD Node server listening on http://127.0.0.1:${PORT} (wxAuth=${Boolean(WX_APP_ID && WX_APP_SECRET)})`);
});
