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

const MAX_USERS = 10000;
const RATE_LIMIT_WINDOW_MS = 60000;
const RATE_LIMIT_MAX_REQ = 120;
const MAX_BODY_BYTES = 262144;
const TOKEN_TTL_MS = 7 * 86400 * 1000;
const RUN_TTL_MS = 6 * 3600 * 1000;
const MAX_TOWER_TECH = 8;
const TOWER_IDS = ['bottle', 'sun', 'lemon', 'windmill', 'tesla', 'rocket'];

const SKIN_COSTS = {
  classic: 0,
  cool: 220,
  astronaut: 420,
  rich: 680,
};

const ACHIEVEMENT_DEFS = {
  clear_6: { rewardCoins: 120, check: (u) => countClearedLevels(u) >= 6 },
  golden_8: { rewardCoins: 200, check: (u) => (u.goldenCarrots || 0) >= 8 },
  clear_24: { rewardCoins: 450, check: (u) => countClearedLevels(u) >= 24 },
  box_15: { rewardCoins: 160, check: (u) => ((u.stats && u.stats.mysteryBoxes) || 0) >= 15 },
  obs_60: { rewardCoins: 150, check: (u) => ((u.stats && u.stats.obstacles) || 0) >= 60 },
  endless_10: { rewardCoins: 260, check: (u) => (u.endlessBest || 0) >= 10 },
  tech_12: { rewardCoins: 220, check: (u) => sumTowerTech(u) >= 12 },
};

const ALLOWED_AD_PLACEMENTS = new Set([
  'skill_rescue_freeze',
  'skill_rescue_nuke',
  'relic_reroll',
  'relic_take_all',
  'win_double_coins',
  'battle_revive',
  'wave1_airdrop_lv3',
  'daily_checkin_3x',
  'prebattle_supply',
  'post_level_interstitial',
  'skin_trial_classic',
  'skin_trial_cool',
  'skin_trial_astronaut',
  'skin_trial_rich',
]);

const ALLOWED_AD_OUTCOMES = new Set([
  'rewarded',
  'skipped',
  'load_fail',
  'request_attempt',
  'load_success',
  'load_error',
  'show_call_success',
  'show_error',
  'close',
  'shown',
]);

function validateProdConfig(env) {
  const isProd = env.NODE_ENV === 'production';
  if (!isProd) return;
  if (!env.WX_APP_ID || !env.WX_APP_SECRET) {
    throw new Error('FATAL: production mode requires WX_APP_ID and WX_APP_SECRET');
  }
  if (!env.TOKEN_SECRET || String(env.TOKEN_SECRET).length < 16) {
    throw new Error('FATAL: production mode requires TOKEN_SECRET (>= 16 chars)');
  }
  if (env.ALLOW_DEV_GUEST === 'true') {
    throw new Error('FATAL: ALLOW_DEV_GUEST cannot be enabled in production mode');
  }
}

function getChinaDateParts(nowMs) {
  const d = new Date((nowMs || Date.now()) + 8 * 3600 * 1000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    dayOfWeek: d.getUTCDay(),
    utcMs: d.getTime(),
  };
}

function getTodayStr(nowMs) {
  const p = getChinaDateParts(nowMs);
  const mm = p.month < 10 ? `0${p.month}` : String(p.month);
  const dd = p.day < 10 ? `0${p.day}` : String(p.day);
  return `${p.year}-${mm}-${dd}`;
}

function getWeekKey(nowMs) {
  const p = getChinaDateParts(nowMs);
  const jan1Ms = Date.UTC(p.year, 0, 1);
  const jan1Day = new Date(jan1Ms).getUTCDay();
  const daysSince = Math.floor((Date.UTC(p.year, p.month - 1, p.day) - jan1Ms) / 86400000);
  const week = Math.ceil((daysSince + jan1Day + 1) / 7);
  return `${p.year}-W${week < 10 ? `0${week}` : week}`;
}

function clampInt(val, min, max) {
  const n = Math.floor(Number(val));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function sanitizeNickname(raw) {
  if (typeof raw !== 'string') return '小萝卜玩家';
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 20);
  return cleaned || '小萝卜玩家';
}

function countClearedLevels(user) {
  const st = (user && user.levelStats) || {};
  const keys = Object.keys(st);
  let c = 0;
  for (let i = 0; i < keys.length; i++) {
    if (st[keys[i]] && st[keys[i]].cleared) c += 1;
  }
  return c;
}

function sumTowerTech(user) {
  const tt = (user && user.towerTech) || {};
  let sum = 0;
  for (let i = 0; i < TOWER_IDS.length; i++) {
    sum += Number(tt[TOWER_IDS[i]]) || 1;
  }
  return sum;
}

function getTowerTechCost(lv) {
  if (lv >= MAX_TOWER_TECH) return 0;
  if (lv <= 4) return lv * 120;
  return 600 + (lv - 5) * 250;
}

function defaultTowerTech() {
  return { bottle: 1, sun: 1, lemon: 1, windmill: 1, tesla: 1, rocket: 1 };
}

function recomputeDerivedStats(user) {
  const st = user.levelStats || {};
  let stars = 0;
  let goldenCarrots = 0;
  const keys = Object.keys(st);
  for (let i = 0; i < keys.length; i++) {
    const rec = st[keys[i]];
    if (!rec) continue;
    stars += clampInt(rec.stars || 0, 0, 3);
    if (rec.goldenCarrot) goldenCarrots += 1;
  }
  user.stars = Math.max(user.stars || 0, stars);
  user.goldenCarrots = Math.max(user.goldenCarrots || 0, goldenCarrots);
  user.permanentScore = user.stars * 300 + user.goldenCarrots * 600;
  user.weeklyScore = (user.weeklyEndlessBest || 0) * 500;
  user.score = user.permanentScore + user.weeklyScore;
}

function createUserRecord(openId, nickname, curWeek) {
  return {
    openId,
    nickname: sanitizeNickname(nickname),
    skin: 'classic',
    unlockedSkins: ['classic'],
    coins: 320,
    stars: 0,
    goldenCarrots: 0,
    endlessBest: 0,
    weeklyEndlessBest: 0,
    weekKey: curWeek,
    weeklyScore: 0,
    permanentScore: 0,
    score: 0,
    lastCheckinDate: '',
    checkinStreak: 0,
    towerTech: defaultTowerTech(),
    levelStats: {},
    claimedAchievements: [],
    stats: { obstacles: 0, mysteryBoxes: 0, totalWins: 0 },
    recentRequests: {},
    ledger: [],
    updatedAt: Date.now(),
  };
}

function normalizeUserRecord(user, curWeek) {
  if (!user.towerTech) user.towerTech = defaultTowerTech();
  if (!Array.isArray(user.unlockedSkins)) user.unlockedSkins = ['classic'];
  if (!user.levelStats || typeof user.levelStats !== 'object') user.levelStats = {};
  if (!Array.isArray(user.claimedAchievements)) user.claimedAchievements = [];
  if (!user.stats || typeof user.stats !== 'object') user.stats = { obstacles: 0, mysteryBoxes: 0, totalWins: 0 };
  if (!user.recentRequests || typeof user.recentRequests !== 'object') user.recentRequests = {};
  if (!Array.isArray(user.ledger)) user.ledger = [];
  if (typeof user.coins !== 'number') user.coins = 320;
  if (!user.weekKey) user.weekKey = curWeek;
  recomputeDerivedStats(user);
  return user;
}

function sanitizeProfile(user) {
  return {
    openId: user.openId,
    nickname: user.nickname,
    skin: user.skin || 'classic',
    unlockedSkins: user.unlockedSkins || ['classic'],
    coins: user.coins || 0,
    stars: user.stars || 0,
    goldenCarrots: user.goldenCarrots || 0,
    endlessBest: user.endlessBest || 0,
    weeklyEndlessBest: user.weeklyEndlessBest || 0,
    weekKey: user.weekKey,
    weeklyScore: user.weeklyScore || 0,
    permanentScore: user.permanentScore || 0,
    score: user.score || 0,
    lastCheckinDate: user.lastCheckinDate || '',
    checkinStreak: user.checkinStreak || 0,
    towerTech: user.towerTech || defaultTowerTech(),
    levelStats: user.levelStats || {},
    claimedAchievements: user.claimedAchievements || [],
    stats: user.stats || { obstacles: 0, mysteryBoxes: 0, totalWins: 0 },
    updatedAt: user.updatedAt || Date.now(),
  };
}

function toPublicPlayerId(openId) {
  return `p_${crypto.createHash('sha256').update(String(openId)).digest('hex').slice(0, 12)}`;
}

function addLedger(user, type, deltaCoins, meta) {
  if (!Array.isArray(user.ledger)) user.ledger = [];
  user.ledger.push({
    type,
    deltaCoins,
    meta: meta || {},
    ts: Date.now(),
  });
  if (user.ledger.length > 50) {
    user.ledger = user.ledger.slice(-50);
  }
}

function getIdempotentReply(user, requestId) {
  if (!requestId || typeof requestId !== 'string') return null;
  const key = requestId.slice(0, 64);
  return (user.recentRequests && user.recentRequests[key]) || null;
}

function saveIdempotentReply(user, requestId, payload) {
  if (!requestId || typeof requestId !== 'string') return;
  const key = requestId.slice(0, 64);
  if (!user.recentRequests) user.recentRequests = {};
  user.recentRequests[key] = payload;
  const keys = Object.keys(user.recentRequests);
  if (keys.length > 50) {
    for (let i = 0; i < keys.length - 50; i++) {
      delete user.recentRequests[keys[i]];
    }
  }
}

function createSeedUsers(curWeek) {
  return {
    seed_1: { openId: 'seed_1', nickname: '萝卜队长(示例)', skin: 'rich', stars: 68, goldenCarrots: 21, endlessBest: 32, weeklyEndlessBest: 32, weekKey: curWeek, permanentScore: 33000, weeklyScore: 16000, score: 49000, isSeed: true, updatedAt: Date.now() },
    seed_2: { openId: 'seed_2', nickname: '摸鱼阿波(示例)', skin: 'cool', stars: 54, goldenCarrots: 16, endlessBest: 24, weeklyEndlessBest: 24, weekKey: curWeek, permanentScore: 25800, weeklyScore: 12000, score: 37800, isSeed: true, updatedAt: Date.now() },
    seed_3: { openId: 'seed_3', nickname: '宇航脆波(示例)', skin: 'astronaut', stars: 39, goldenCarrots: 11, endlessBest: 17, weeklyEndlessBest: 17, weekKey: curWeek, permanentScore: 18300, weeklyScore: 8500, score: 26800, isSeed: true, updatedAt: Date.now() },
    seed_4: { openId: 'seed_4', nickname: '拆迁办(示例)', skin: 'classic', stars: 21, goldenCarrots: 6, endlessBest: 12, weeklyEndlessBest: 12, weekKey: curWeek, permanentScore: 9900, weeklyScore: 6000, score: 15900, isSeed: true, updatedAt: Date.now() },
  };
}

function signToken(openId, secret) {
  const iat = Date.now();
  const exp = iat + TOKEN_TTL_MS;
  const payload = `v2.${openId}.${iat}.${exp}`;
  const sig = crypto.createHmac('sha256', secret).update(`${openId}.${iat}.${exp}`).digest('hex');
  return `${payload}.${sig}`;
}

function verifyToken(token, secret) {
  if (typeof token !== 'string' || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 5 || parts[0] !== 'v2') return null;
  const [, openId, iatStr, expStr, sig] = parts;
  if (!openId || !/^[0-9a-f]{64}$/i.test(sig)) return null;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return null;
  const expectedHex = crypto.createHmac('sha256', secret).update(`${openId}.${iatStr}.${expStr}`).digest('hex');
  const sigBuf = Buffer.from(sig.toLowerCase(), 'hex');
  const expBuf = Buffer.from(expectedHex.toLowerCase(), 'hex');
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  return { openId, iat: Number(iatStr), exp };
}

function defaultCode2Session(code, wxAppId, wxAppSecret) {
  return new Promise((resolve) => {
    if (!wxAppId || !wxAppSecret || !code) {
      resolve({ ok: false, error: 'missing credentials or code' });
      return;
    }
    const url =
      `https://api.weixin.qq.com/sns/jscode2session?appid=${encodeURIComponent(wxAppId)}` +
      `&secret=${encodeURIComponent(wxAppSecret)}` +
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

function loadData(dataFile, isProd) {
  const curWeek = getWeekKey();
  if (fs.existsSync(dataFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      const db = {
        currentWeekKey: parsed.currentWeekKey || curWeek,
        users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
        runs: parsed.runs && typeof parsed.runs === 'object' ? parsed.runs : {},
        winTokens: parsed.winTokens && typeof parsed.winTokens === 'object' ? parsed.winTokens : {},
        adEvents: Array.isArray(parsed.adEvents) ? parsed.adEvents : [],
        weeklyHistory: parsed.weeklyHistory && typeof parsed.weeklyHistory === 'object' ? parsed.weeklyHistory : {},
      };
      const userIds = Object.keys(db.users);
      for (let i = 0; i < userIds.length; i++) {
        const u = db.users[userIds[i]];
        if (u && !u.isSeed) normalizeUserRecord(u, curWeek);
      }
      return db;
    } catch (err) {
      const backupFile = `${dataFile}.corrupt.${Date.now()}.bak`;
      try {
        fs.renameSync(dataFile, backupFile);
        console.error(`[CarrotTD] Corrupted data file quarantined to ${backupFile}:`, err.message);
      } catch (renameErr) {
        console.error('[CarrotTD] Failed to quarantine corrupted data file:', renameErr.message);
      }
    }
  }
  return {
    currentWeekKey: curWeek,
    users: isProd ? {} : createSeedUsers(curWeek),
    runs: {},
    winTokens: {},
    adEvents: [],
    weeklyHistory: {},
  };
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  });
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve) => {
    let settled = false;
    let totalBytes = 0;
    const chunks = [];
    const done = (val) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        req.destroy();
        done({ ok: false, status: 413, error: 'payload too large' });
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', () => done({ ok: false, status: 400, error: 'request error' }));
    req.on('aborted', () => done({ ok: false, status: 400, error: 'request aborted' }));
    req.on('end', () => {
      if (settled) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        done({ ok: true, data: {} });
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          done({ ok: false, status: 400, error: 'json body must be an object' });
          return;
        }
        done({ ok: true, data: parsed });
      } catch (e) {
        done({ ok: false, status: 400, error: 'invalid json' });
      }
    });
  });
}

function extractBearerToken(req, body, urlObj) {
  const auth = req.headers.authorization || '';
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  if (body && typeof body.token === 'string' && body.token) {
    return body.token.trim();
  }
  if (urlObj && urlObj.searchParams.get('token')) {
    return urlObj.searchParams.get('token').trim();
  }
  return '';
}

function createAppServer(options) {
  const opts = options || {};
  const env = opts.env || process.env;
  validateProdConfig(env);

  const isProd = env.NODE_ENV === 'production';
  const port = opts.port !== undefined ? Number(opts.port) : (env.PORT ? Number(env.PORT) : 3000);
  const host = opts.host || env.HOST || '127.0.0.1';
  const wxAppId = env.WX_APP_ID || '';
  const wxAppSecret = env.WX_APP_SECRET || '';
  const allowDevGuest = !isProd && env.ALLOW_DEV_GUEST === 'true';
  const tokenSecret = env.TOKEN_SECRET || crypto.randomBytes(32).toString('hex');
  const dataFile = opts.dataFile || path.join(__dirname, 'data.json');
  const wxSessionFn = opts.code2Session || defaultCode2Session;

  const ipBuckets = new Map();
  let db = loadData(dataFile, isProd);
  let saveTimer = null;

  function pruneStaleState(nowMs) {
    const now = nowMs || Date.now();
    for (const [ip, rec] of ipBuckets.entries()) {
      if (now - rec.start > RATE_LIMIT_WINDOW_MS) {
        ipBuckets.delete(ip);
      }
    }
    const runKeys = Object.keys(db.runs || {});
    for (let i = 0; i < runKeys.length; i++) {
      const k = runKeys[i];
      const r = db.runs[k];
      if (!r || now > r.expiresAt || (r.status === 'finished' && now - (r.finishedAt || now) > RUN_TTL_MS)) {
        delete db.runs[k];
      }
    }
    const winKeys = Object.keys(db.winTokens || {});
    for (let i = 0; i < winKeys.length; i++) {
      const k = winKeys[i];
      const w = db.winTokens[k];
      if (!w || now > w.expiresAt) {
        delete db.winTokens[k];
      }
    }
  }

  function flushSaveSync() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    try {
      const dir = path.dirname(dataFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const tmpFile = `${dataFile}.tmp`;
      fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
      fs.renameSync(tmpFile, dataFile);
    } catch (e) {
      console.error('[CarrotTD] save error:', e.message);
    }
  }

  function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      flushSaveSync();
    }, 300);
    if (saveTimer.unref) saveTimer.unref();
  }

  function checkRateLimit(ip) {
    const now = Date.now();
    if (ipBuckets.size > 1000) pruneStaleState(now);
    const rec = ipBuckets.get(ip);
    if (!rec || now - rec.start > RATE_LIMIT_WINDOW_MS) {
      ipBuckets.set(ip, { start: now, count: 1 });
      return true;
    }
    rec.count += 1;
    return rec.count <= RATE_LIMIT_MAX_REQ;
  }

  function ensureWeeklyRolloverAll(curWeek) {
    if (db.currentWeekKey && db.currentWeekKey !== curWeek) {
      const prevWeek = db.currentWeekKey;
      const topWeekly = Object.values(db.users)
        .filter((u) => u && (!isProd || !u.isSeed) && (u.weeklyEndlessBest || 0) > 0)
        .sort((a, b) => (b.weeklyEndlessBest || 0) - (a.weeklyEndlessBest || 0))
        .slice(0, 20)
        .map((u, idx) => ({
          rank: idx + 1,
          playerId: toPublicPlayerId(u.openId),
          nickname: u.nickname,
          weeklyEndlessBest: u.weeklyEndlessBest || 0,
          score: (u.weeklyEndlessBest || 0) * 500,
        }));
      if (topWeekly.length > 0) {
        db.weeklyHistory[prevWeek] = topWeekly;
        const histKeys = Object.keys(db.weeklyHistory);
        if (histKeys.length > 12) {
          histKeys.sort();
          for (let i = 0; i < histKeys.length - 12; i++) {
            delete db.weeklyHistory[histKeys[i]];
          }
        }
      }
      db.currentWeekKey = curWeek;
    } else if (!db.currentWeekKey) {
      db.currentWeekKey = curWeek;
    }

    const users = Object.values(db.users);
    let changed = false;
    for (let i = 0; i < users.length; i++) {
      const u = users[i];
      if (!u || u.isSeed) continue;
      if (u.weekKey !== curWeek) {
        u.weekKey = curWeek;
        u.weeklyEndlessBest = 0;
        recomputeDerivedStats(u);
        changed = true;
      }
    }
    if (changed) scheduleSave();
  }

  function authenticateRequest(req, body, urlObj) {
    const tok = extractBearerToken(req, body, urlObj);
    const verified = verifyToken(tok, tokenSecret);
    if (!verified || !verified.openId) return null;
    if (body && body.openId && String(body.openId).trim() !== verified.openId) {
      return null;
    }
    const user = db.users[verified.openId];
    if (!user) return null;
    return { openId: verified.openId, user, tokenClaims: verified };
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

    const urlObj = new URL(req.url, `http://127.0.0.1:${port}`);
    const pathname = urlObj.pathname;
    const curWeek = getWeekKey();
    ensureWeeklyRolloverAll(curWeek);

    if (req.method === 'GET' && pathname === '/api/config') {
      sendJson(res, 200, {
        ok: true,
        serverTime: Date.now(),
        today: getTodayStr(),
        weekKey: curWeek,
        wechatAuthEnabled: Boolean(wxAppId && wxAppSecret),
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

    if (req.method === 'GET' && pathname === '/api/profile') {
      const auth = authenticateRequest(req, null, urlObj);
      if (!auth) {
        sendJson(res, 401, { ok: false, error: 'unauthorized' });
        return;
      }
      sendJson(res, 200, { ok: true, user: sanitizeProfile(auth.user), today: getTodayStr(), weekKey: curWeek });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/leaderboard') {
      const tab = urlObj.searchParams.get('tab') === 'permanent' ? 'permanent' : 'weekly';
      const tok = extractBearerToken(req, null, urlObj);
      const claims = tok ? verifyToken(tok, tokenSecret) : null;
      const callerOpenId = claims ? claims.openId : '';

      const pool = Object.values(db.users).filter((u) => {
        if (!u) return false;
        if (isProd && u.isSeed) return false;
        return true;
      });

      const scoreOf = (u) => {
        if (tab === 'permanent') {
          const pScore = u.permanentScore !== undefined ? u.permanentScore : ((u.stars || 0) * 300 + (u.goldenCarrots || 0) * 600);
          return pScore;
        }
        return (u.weeklyEndlessBest || 0) * 500;
      };

      const sorted = pool.slice().sort((a, b) => {
        const diff = scoreOf(b) - scoreOf(a);
        if (diff !== 0) return diff;
        if (tab === 'weekly') return (b.endlessBest || 0) - (a.endlessBest || 0);
        return (b.goldenCarrots || 0) - (a.goldenCarrots || 0);
      });

      const list = sorted.slice(0, 20).map((u, idx) => ({
        rank: idx + 1,
        playerId: toPublicPlayerId(u.openId),
        isMe: Boolean(callerOpenId && callerOpenId === u.openId),
        isSeed: Boolean(u.isSeed),
        nickname: sanitizeNickname(u.nickname),
        skin: u.skin || 'classic',
        stars: u.stars || 0,
        goldenCarrots: u.goldenCarrots || 0,
        endlessBest: tab === 'weekly' ? (u.weeklyEndlessBest || 0) : (u.endlessBest || 0),
        weeklyEndlessBest: u.weeklyEndlessBest || 0,
        score: scoreOf(u),
      }));

      const fullIdx = callerOpenId ? sorted.findIndex((x) => x.openId === callerOpenId) : -1;
      sendJson(res, 200, {
        ok: true,
        tab,
        weekKey: curWeek,
        list,
        myRank: fullIdx >= 0 ? fullIdx + 1 : null,
      });
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 404, { ok: false, error: 'not found' });
      return;
    }

    const bodyRes = await readBody(req);
    if (!bodyRes.ok) {
      sendJson(res, bodyRes.status || 400, { ok: false, error: bodyRes.error });
      return;
    }
    const body = bodyRes.data;

    if (pathname === '/api/login') {
      const hasWxSecret = Boolean(wxAppId && wxAppSecret);
      let openId = '';
      let verified = false;

      if (hasWxSecret) {
        if (body.code) {
          const wxRes = await wxSessionFn(String(body.code).trim(), wxAppId, wxAppSecret);
          if (!wxRes.ok || !wxRes.openid) {
            sendJson(res, 401, { ok: false, error: 'wechat code2Session failed', errcode: wxRes.errcode });
            return;
          }
          openId = wxRes.openid;
          verified = true;
        } else if (allowDevGuest && body.openId) {
          openId = String(body.openId).trim().slice(0, 64);
        } else {
          sendJson(res, 401, { ok: false, error: 'missing wx.login code' });
          return;
        }
      } else if (!isProd) {
        openId = String(body.openId || body.deviceId || `guest_${Date.now()}`).trim().slice(0, 64);
      } else {
        sendJson(res, 503, { ok: false, error: 'wechat auth unavailable' });
        return;
      }

      const nickname = sanitizeNickname(body.nickname);
      if (!db.users[openId]) {
        if (Object.keys(db.users).length >= MAX_USERS) {
          sendJson(res, 429, { ok: false, error: 'user capacity reached' });
          return;
        }
        db.users[openId] = createUserRecord(openId, nickname, curWeek);
      } else {
        const u = normalizeUserRecord(db.users[openId], curWeek);
        if (body.nickname) u.nickname = nickname;
        u.updatedAt = Date.now();
      }
      scheduleSave();
      const token = signToken(openId, tokenSecret);
      sendJson(res, 200, {
        ok: true,
        token,
        verified,
        today: getTodayStr(),
        weekKey: curWeek,
        user: sanitizeProfile(db.users[openId]),
      });
      return;
    }

    if (pathname === '/api/auth/refresh') {
      const auth = authenticateRequest(req, body, urlObj);
      if (!auth) {
        sendJson(res, 401, { ok: false, error: 'invalid or expired token' });
        return;
      }
      const token = signToken(auth.openId, tokenSecret);
      sendJson(res, 200, { ok: true, token, user: sanitizeProfile(auth.user) });
      return;
    }

    const auth = authenticateRequest(req, body, urlObj);
    if (!auth) {
      sendJson(res, 401, { ok: false, error: 'unauthorized' });
      return;
    }
    const user = normalizeUserRecord(auth.user, curWeek);

    if (pathname === '/api/level/complete') {
      const cached = getIdempotentReply(user, body.requestId);
      if (cached) {
        sendJson(res, 200, cached);
        return;
      }

      const levelId = clampInt(body.levelId, 0, 24);
      if (levelId < 1 || levelId > 24) {
        sendJson(res, 400, { ok: false, error: 'invalid levelId' });
        return;
      }
      if (levelId > 1) {
        const prevLevel = user.levelStats[String(levelId - 1)];
        if (!prevLevel || !prevLevel.cleared) {
          sendJson(res, 403, { ok: false, error: 'previous level not cleared' });
          return;
        }
      }

      const goldenCarrot = Boolean(body.goldenCarrot);
      const allClear = Boolean(body.allClear);
      const stars = goldenCarrot ? 3 : clampInt(body.stars, 1, 3);
      const key = String(levelId);
      const prevStat = user.levelStats[key];
      const alreadyCleared = Boolean(prevStat && prevStat.cleared);
      const baseCoins = 120 + stars * 40 + (allClear ? 60 : 0);
      const rewardCoins = alreadyCleared ? Math.round(baseCoins * 0.5) : baseCoins;

      user.levelStats[key] = {
        cleared: true,
        stars: Math.max((prevStat && prevStat.stars) || 0, stars),
        goldenCarrot: Boolean((prevStat && prevStat.goldenCarrot) || goldenCarrot),
        allClear: Boolean((prevStat && prevStat.allClear) || allClear),
      };
      user.stats.totalWins = (user.stats.totalWins || 0) + 1;
      user.stats.obstacles = (user.stats.obstacles || 0) + clampInt(body.obstaclesCleared || 0, 0, 30);
      user.stats.mysteryBoxes = (user.stats.mysteryBoxes || 0) + clampInt(body.mysteryBoxesCleared || 0, 0, 8);
      user.coins += rewardCoins;
      user.updatedAt = Date.now();
      recomputeDerivedStats(user);
      addLedger(user, 'level_complete', rewardCoins, { levelId, stars, goldenCarrot, allClear });

      const winToken = crypto.randomBytes(12).toString('hex');
      db.winTokens[winToken] = {
        openId: auth.openId,
        rewardCoins,
        claimed: false,
        expiresAt: Date.now() + 10 * 60 * 1000,
      };

      const reply = { ok: true, rewardCoins, winToken, user: sanitizeProfile(user) };
      saveIdempotentReply(user, body.requestId, reply);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/level/double') {
      const cached = getIdempotentReply(user, body.requestId);
      if (cached) {
        sendJson(res, 200, cached);
        return;
      }
      const wt = typeof body.winToken === 'string' ? db.winTokens[body.winToken] : null;
      if (!wt || wt.openId !== auth.openId || wt.claimed || Date.now() > wt.expiresAt) {
        sendJson(res, 400, { ok: false, error: 'invalid or used winToken' });
        return;
      }
      wt.claimed = true;
      user.coins += wt.rewardCoins;
      user.updatedAt = Date.now();
      addLedger(user, 'win_double_coins', wt.rewardCoins, { winToken: body.winToken });
      const reply = { ok: true, bonusCoins: wt.rewardCoins, user: sanitizeProfile(user) };
      saveIdempotentReply(user, body.requestId, reply);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/tower/upgrade') {
      const cached = getIdempotentReply(user, body.requestId);
      if (cached) {
        sendJson(res, 200, cached);
        return;
      }
      const towerId = String(body.towerId || '');
      if (TOWER_IDS.indexOf(towerId) < 0) {
        sendJson(res, 400, { ok: false, error: 'invalid towerId' });
        return;
      }
      const curLv = clampInt(user.towerTech[towerId] || 1, 1, MAX_TOWER_TECH);
      if (curLv >= MAX_TOWER_TECH) {
        sendJson(res, 400, { ok: false, error: 'tower already max level' });
        return;
      }
      const cost = getTowerTechCost(curLv);
      if (user.coins < cost) {
        sendJson(res, 400, { ok: false, error: 'insufficient coins', need: cost, coins: user.coins });
        return;
      }
      user.coins -= cost;
      user.towerTech[towerId] = curLv + 1;
      user.updatedAt = Date.now();
      addLedger(user, 'tower_upgrade', -cost, { towerId, level: curLv + 1 });
      const reply = { ok: true, towerId, level: curLv + 1, cost, user: sanitizeProfile(user) };
      saveIdempotentReply(user, body.requestId, reply);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/skin/unlock') {
      const cached = getIdempotentReply(user, body.requestId);
      if (cached) {
        sendJson(res, 200, cached);
        return;
      }
      const skinId = String(body.skinId || '');
      if (!Object.prototype.hasOwnProperty.call(SKIN_COSTS, skinId)) {
        sendJson(res, 400, { ok: false, error: 'invalid skinId' });
        return;
      }
      let cost = 0;
      if (user.unlockedSkins.indexOf(skinId) < 0) {
        cost = SKIN_COSTS[skinId];
        if (user.coins < cost) {
          sendJson(res, 400, { ok: false, error: 'insufficient coins', need: cost, coins: user.coins });
          return;
        }
        user.coins -= cost;
        user.unlockedSkins.push(skinId);
        addLedger(user, 'skin_unlock', -cost, { skinId });
      }
      user.skin = skinId;
      user.updatedAt = Date.now();
      const reply = { ok: true, skinId, cost, user: sanitizeProfile(user) };
      saveIdempotentReply(user, body.requestId, reply);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/achievement/claim') {
      const cached = getIdempotentReply(user, body.requestId);
      if (cached) {
        sendJson(res, 200, cached);
        return;
      }
      const achId = String(body.achievementId || '');
      const def = ACHIEVEMENT_DEFS[achId];
      if (!def) {
        sendJson(res, 400, { ok: false, error: 'invalid achievementId' });
        return;
      }
      if (user.claimedAchievements.indexOf(achId) >= 0) {
        sendJson(res, 400, { ok: false, error: 'achievement already claimed' });
        return;
      }
      if (!def.check(user)) {
        sendJson(res, 400, { ok: false, error: 'achievement requirements not met' });
        return;
      }
      user.claimedAchievements.push(achId);
      user.coins += def.rewardCoins;
      user.updatedAt = Date.now();
      addLedger(user, 'achievement_claim', def.rewardCoins, { achievementId: achId });
      const reply = { ok: true, achievementId: achId, rewardCoins: def.rewardCoins, user: sanitizeProfile(user) };
      saveIdempotentReply(user, body.requestId, reply);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/checkin') {
      const today = getTodayStr();
      if (user.lastCheckinDate === today) {
        sendJson(res, 200, { ok: false, alreadyClaimed: true, coins: 0, user: sanitizeProfile(user) });
        return;
      }
      const mult = body.withAd ? 3 : 1;
      const coins = 100 * mult;
      user.lastCheckinDate = today;
      user.checkinStreak = (user.checkinStreak || 0) + 1;
      user.coins += coins;
      user.updatedAt = Date.now();
      addLedger(user, 'daily_checkin', coins, { withAd: Boolean(body.withAd), today });
      scheduleSave();
      sendJson(res, 200, { ok: true, coins, streak: user.checkinStreak, today, user: sanitizeProfile(user) });
      return;
    }

    if (pathname === '/api/endless/start') {
      pruneStaleState(Date.now());
      const runToken = crypto.randomBytes(16).toString('hex');
      const now = Date.now();
      db.runs[runToken] = {
        runToken,
        openId: auth.openId,
        status: 'active',
        createdAt: now,
        expiresAt: now + RUN_TTL_MS,
      };
      scheduleSave();
      sendJson(res, 200, { ok: true, runToken });
      return;
    }

    if (pathname === '/api/endless/finish') {
      const cached = getIdempotentReply(user, body.requestId);
      if (cached) {
        sendJson(res, 200, cached);
        return;
      }
      const runToken = String(body.runToken || '').trim();
      const run = db.runs[runToken];
      if (!run || run.openId !== auth.openId || run.status !== 'active' || Date.now() > run.expiresAt) {
        sendJson(res, 400, { ok: false, error: 'invalid or consumed runToken' });
        return;
      }
      const reqWaves = clampInt(body.waves, 0, 500);
      const maxJump = Math.max(60, (user.weeklyEndlessBest || 0) + 60);
      const waves = Math.min(reqWaves, maxJump);

      run.status = 'finished';
      run.finishedAt = Date.now();
      run.waves = waves;

      const rewardCoins = waves * 25;
      user.weeklyEndlessBest = Math.max(user.weeklyEndlessBest || 0, waves);
      user.endlessBest = Math.max(user.endlessBest || 0, waves);
      user.stats.obstacles = (user.stats.obstacles || 0) + clampInt(body.obstaclesCleared || 0, 0, 40);
      user.stats.mysteryBoxes = (user.stats.mysteryBoxes || 0) + clampInt(body.mysteryBoxesCleared || 0, 0, 12);
      user.coins += rewardCoins;
      user.updatedAt = Date.now();
      recomputeDerivedStats(user);
      addLedger(user, 'endless_finish', rewardCoins, { runToken, waves });

      const reply = { ok: true, waves, rewardCoins, user: sanitizeProfile(user) };
      saveIdempotentReply(user, body.requestId, reply);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/sync') {
      if (body.nickname !== undefined) {
        user.nickname = sanitizeNickname(body.nickname);
      }
      if (body.skin !== undefined) {
        const reqSkin = String(body.skin || '');
        if (user.unlockedSkins.indexOf(reqSkin) >= 0) {
          user.skin = reqSkin;
        }
      }
      user.updatedAt = Date.now();
      scheduleSave();
      sendJson(res, 200, { ok: true, user: sanitizeProfile(user) });
      return;
    }

    if (pathname === '/api/ad-event') {
      const placement = String(body.placement || '').trim();
      const outcome = String(body.outcome || '').trim();
      if (!ALLOWED_AD_PLACEMENTS.has(placement) || !ALLOWED_AD_OUTCOMES.has(outcome)) {
        sendJson(res, 400, { ok: false, error: 'invalid placement or outcome' });
        return;
      }
      db.adEvents.push({
        openId: auth.openId,
        placement,
        outcome,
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

  server.flushSaveSync = flushSaveSync;
  server.closeApp = () => new Promise((resolve) => {
    flushSaveSync();
    server.close(() => resolve());
  });

  return server;
}

if (require.main === module) {
  loadEnvFile();
  try {
    validateProdConfig(process.env);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  const port = process.env.PORT ? Number(process.env.PORT) : 3000;
  const host = process.env.HOST || '127.0.0.1';
  const server = createAppServer({ env: process.env, port, host });
  server.listen(port, host, () => {
    console.log(`Carrot TD Node server listening on http://${host}:${port} (wxAuth=${Boolean(process.env.WX_APP_ID && process.env.WX_APP_SECRET)})`);
  });
}

module.exports = {
  createAppServer,
  validateProdConfig,
  signToken,
  verifyToken,
  getTodayStr,
  getWeekKey,
  sanitizeNickname,
  loadData,
};
