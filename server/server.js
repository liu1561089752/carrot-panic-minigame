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
const SSV_RATE_LIMIT_WINDOW_MS = 60000;
const SSV_RATE_LIMIT_MAX_REQ = 6000;
const MAX_BODY_BYTES = 262144;
const TOKEN_TTL_MS = 7 * 86400 * 1000;
const RUN_TTL_MS = 60 * 60 * 1000;
const WIN_TOKEN_TTL_MS = 10 * 60 * 1000;
const AD_INTENT_TTL_MS = 10 * 60 * 1000;
const LEVEL_SESSION_TTL_MS = 30 * 60 * 1000;
const LEVEL_MIN_CLEAR_MS = 10 * 1000;
const ENDLESS_MIN_WAVE_MS = 1500;
const AD_VERIFICATION_RETRY_MS = 700;
const MAX_ENDLESS_WAVES = 500;
const ENDLESS_DAILY_REWARD_CAP = 2000;
const MAX_RISK_EVENTS = 200;
const MAX_AD_INTENTS = 2000;
const MAX_AD_TRANSACTIONS = 5000;
const MAX_LEVEL_SESSIONS = 5000;
const MAX_RUNS = 2000;
const MAX_TOWER_TECH = 8;
const TOWER_IDS = ['bottle', 'sun', 'lemon', 'windmill', 'tesla', 'rocket'];
const SSV_PLACEMENTS = new Set(['daily_checkin_3x', 'win_double_coins']);
const AD_REWARD_DAILY_LIMITS = {
  // Real rewards are counted only after a verified SSV callback commits.
  daily_checkin_3x: 1,
  win_double_coins: 30,
};
const AD_INTENT_CREATE_RATE_LIMITS = {
  // Transient abuse guard for creating intents. Only successful creates are
  // counted (from the per-user create log), so expiry/cancel/supersede/eviction
  // never reset the hourly limit.
  daily_checkin_3x: { perMinute: 5, perHour: 20 },
  win_double_coins: { perMinute: 20, perHour: 80 },
};
const AD_INTENT_CANCEL_REASONS = new Set([
  'load_fail',
  'show_error',
  'user_cancel',
  'user_skipped',
  'timeout',
  'preflight_fail',
]);
const AD_INTENT_RATE_WINDOW_MS = {
  minute: 60 * 1000,
  hour: 60 * 60 * 1000,
};
// Per-placement cap for the internal intent-create timestamp log (1h window).
const AD_INTENT_CREATE_LOG_LIMIT = 200;
// Fields the SSV callback may mutate; snapshotted locally for rollback.
const SSV_USER_SNAPSHOT_FIELDS = [
  'coins',
  'checkinStreak',
  'lastCheckinDate',
  'lastAdCheckinDate',
  'ledger',
  'adRewardDate',
  'adRewardCounts',
  'updatedAt',
];
const SSV_INTENT_SNAPSHOT_FIELDS = [
  'rewardDay',
  'status',
  'completedAt',
  'transactionId',
  'grantedCoins',
  'totalCoins',
];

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
  if (!env.WX_AD_SSV_TOKEN) {
    throw new Error('FATAL: production mode requires WX_AD_SSV_TOKEN');
  }
  if (!env.WX_AD_SSV_ENCODING_AES_KEY) {
    throw new Error('FATAL: production mode requires WX_AD_SSV_ENCODING_AES_KEY');
  }
  const ssvKey = String(env.WX_AD_SSV_ENCODING_AES_KEY);
  if (ssvKey.length !== 43 || Buffer.from(`${ssvKey}=`, 'base64').length !== 32) {
    throw new Error('FATAL: WX_AD_SSV_ENCODING_AES_KEY must be a 43-char base64 key');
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

function parseStrictInt(val, min, max) {
  const n = Number(val);
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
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

function recomputeDerivedStats(user) {  const st = user.levelStats || {};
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
    lastAdCheckinDate: '',
    checkinStreak: 0,
    adRewardDate: '',
    adRewardCounts: {},
    firstSeenDate: getTodayStr(),
    seenDates: [getTodayStr()],
    endlessRewardDate: '',
    endlessRewardCoinsToday: 0,
    endlessRewardDebt: 0,
    towerTech: defaultTowerTech(),
    levelStats: {},
    claimedAchievements: [],
    stats: { obstacles: 0, mysteryBoxes: 0, totalWins: 0 },
    recentRequests: {},
    ledger: [],
    updatedAt: Date.now(),
  };
}

function normalizeRequestCache(user) {
  if (!user.recentRequests || typeof user.recentRequests !== 'object') {
    user.recentRequests = {};
    return false;
  }
  let changed = false;
  const keys = Object.keys(user.recentRequests);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const rec = user.recentRequests[key];
    if (!rec || typeof rec !== 'object') {
      delete user.recentRequests[key];
      changed = true;
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(rec, 'payload')) {
      if (rec.payload && typeof rec.payload === 'object') {
        if (Object.prototype.hasOwnProperty.call(rec.payload, 'user')) {
          if (rec.payload.user && typeof rec.payload.user === 'object') rec.hadUser = true;
          delete rec.payload.user;
          changed = true;
        }
      } else {
        rec.payload = {};
        changed = true;
      }
      if (typeof rec.hadUser !== 'boolean') {
        rec.hadUser = Boolean(rec.hadUser);
        changed = true;
      }
      if (!Number.isFinite(Number(rec.ts))) {
        rec.ts = 0;
        changed = true;
      }
      continue;
    }
    // v2 format stored the reply object at the top level. Move it into the
    // compact envelope without the full profile snapshot.
    const hadUser = Boolean(rec.user && typeof rec.user === 'object');
    const stored = Object.assign({}, rec);
    delete stored.user;
    user.recentRequests[key] = { status: 200, payload: stored, hadUser, ts: 0 };
    changed = true;
  }
  const allKeys = Object.keys(user.recentRequests);
  if (allKeys.length > 50) {
    allKeys.sort((a, b) => Number(user.recentRequests[a].ts || 0) - Number(user.recentRequests[b].ts || 0));
    for (let i = 0; i < allKeys.length - 50; i++) {
      delete user.recentRequests[allKeys[i]];
    }
    changed = true;
  }
  return changed;
}

function normalizeUserRecord(user, curWeek) {
  if (!user.towerTech) user.towerTech = defaultTowerTech();
  if (!Array.isArray(user.unlockedSkins)) user.unlockedSkins = ['classic'];
  if (!user.levelStats || typeof user.levelStats !== 'object') user.levelStats = {};
  if (!Array.isArray(user.claimedAchievements)) user.claimedAchievements = [];
  if (!user.stats || typeof user.stats !== 'object') user.stats = { obstacles: 0, mysteryBoxes: 0, totalWins: 0 };
  normalizeRequestCache(user);
  if (!Array.isArray(user.ledger)) user.ledger = [];
  if (typeof user.lastCheckinDate !== 'string') user.lastCheckinDate = '';
  if (typeof user.lastAdCheckinDate !== 'string') user.lastAdCheckinDate = '';
  if (typeof user.adRewardDate !== 'string') user.adRewardDate = '';
  if (!user.adRewardCounts || typeof user.adRewardCounts !== 'object' || Array.isArray(user.adRewardCounts)) {
    user.adRewardCounts = {};
  }
  // Internal sliding-window log of successful intent creations. Kept per user
  // (never exposed by sanitizeProfile) so pruning/cancelling intents cannot
  // reset the hourly create limit.
  const rawCreateLog = user.adIntentCreateLog;
  const createLogSource = rawCreateLog && typeof rawCreateLog === 'object' && !Array.isArray(rawCreateLog)
    ? rawCreateLog
    : null;
  const createLogCutoff = Date.now() - AD_INTENT_RATE_WINDOW_MS.hour;
  const createLog = {};
  for (const placement of SSV_PLACEMENTS) {
    const stamps = createLogSource && Array.isArray(createLogSource[placement]) ? createLogSource[placement] : [];
    createLog[placement] = stamps
      .filter((ts) => typeof ts === 'number' && Number.isFinite(ts) && ts >= createLogCutoff)
      .slice(-AD_INTENT_CREATE_LOG_LIMIT);
  }
  user.adIntentCreateLog = createLog;
  if (typeof user.firstSeenDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(user.firstSeenDate)) {
    user.firstSeenDate = getTodayStr();
  }
  if (typeof user.endlessRewardDate !== 'string') user.endlessRewardDate = '';
  if (!Number.isFinite(Number(user.endlessRewardCoinsToday))) user.endlessRewardCoinsToday = 0;
  if (!Number.isFinite(Number(user.endlessRewardDebt))) user.endlessRewardDebt = 0;
  user.endlessRewardDebt = Math.max(0, Math.floor(Number(user.endlessRewardDebt) || 0));
  if (!Array.isArray(user.seenDates)) user.seenDates = [];
  user.seenDates = user.seenDates
    .filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))
    .filter((d, idx, arr) => arr.indexOf(d) === idx)
    .sort()
    .slice(-32);
  if (typeof user.coins !== 'number') user.coins = 320;
  if (!user.weekKey) user.weekKey = curWeek;
  recomputeDerivedStats(user);
  return user;
}

function markUserSeen(user, day) {
  if (!user || !day) return false;
  if (!user.firstSeenDate) user.firstSeenDate = day;
  if (!Array.isArray(user.seenDates)) user.seenDates = [];
  if (user.seenDates[user.seenDates.length - 1] === day) return false;
  if (user.seenDates.indexOf(day) >= 0) return false;
  user.seenDates.push(day);
  user.seenDates.sort();
  if (user.seenDates.length > 32) user.seenDates = user.seenDates.slice(-32);
  return true;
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
    endlessRewardDebt: user.endlessRewardDebt || 0,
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

function normalizeRequestId(raw) {
  if (typeof raw !== 'string') return null;
  const id = raw.trim();
  if (!id || id.length > 64) return null;
  return id;
}

function idempotencyKey(endpoint, requestId) {
  return `${endpoint}|${requestId}`;
}

function getIdempotentReply(user, endpoint, requestId) {
  if (!user || !requestId || typeof requestId !== 'string') return null;
  const rec = user.recentRequests && user.recentRequests[idempotencyKey(endpoint, requestId)];
  if (!rec || typeof rec !== 'object') return null;
  if (rec.payload === undefined) {
    // Backward compatibility with the old requestId-only cache format.
    return { status: 200, payload: rec };
  }
  const payload = rec.payload && typeof rec.payload === 'object' ? Object.assign({}, rec.payload) : {};
  // Cached responses never persist the full profile; attach the current
  // authoritative profile on replay so coins/skins never roll back.
  if (rec.hadUser) payload.user = sanitizeProfile(user);
  return { status: Number(rec.status) || 200, payload };
}

function saveIdempotentReply(user, endpoint, requestId, status, payload) {
  if (!user || !requestId || typeof requestId !== 'string') return;
  const key = idempotencyKey(endpoint, requestId);
  if (!user.recentRequests) user.recentRequests = {};
  const source = payload && typeof payload === 'object' ? payload : {};
  const hasUser = Boolean(source.user && typeof source.user === 'object');
  const storedPayload = Object.assign({}, source);
  delete storedPayload.user;
  user.recentRequests[key] = { status, payload: storedPayload, hadUser: hasUser, ts: Date.now() };
  const keys = Object.keys(user.recentRequests);
  if (keys.length > 50) {
    keys.sort((a, b) => Number(user.recentRequests[a].ts || 0) - Number(user.recentRequests[b].ts || 0));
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

function computeWxAdSignature(input, timestampArg, nonceArg, encryptArg) {
  let token;
  let timestamp;
  let nonce;
  let encrypt;
  if (input && typeof input === 'object') {
    token = input.token !== undefined ? input.token : input.Token;
    timestamp = input.timestamp;
    nonce = input.nonce;
    encrypt = input.encrypt !== undefined ? input.encrypt : input.Encrypt;
  } else {
    token = input;
    timestamp = timestampArg;
    nonce = nonceArg;
    encrypt = encryptArg;
  }
  if (token === undefined || token === null || token === '') return '';
  if (timestamp === undefined || timestamp === null || timestamp === '') return '';
  if (nonce === undefined || nonce === null || nonce === '') return '';
  const parts = [String(token), String(timestamp), String(nonce)];
  if (encrypt !== undefined && encrypt !== null && encrypt !== '') {
    parts.push(String(encrypt));
  }
  parts.sort();
  return crypto.createHash('sha256').update(parts.join('')).digest('hex');
}

// Supports both object form ({token,timestamp,nonce,encrypt,signature}) and
// positional form (token, signature, timestamp, nonce, encrypt).
function verifyWxAdSignature(input, signatureArg, timestampArg, nonceArg, encryptArg) {
  let token;
  let signature;
  let timestamp;
  let nonce;
  let encrypt;
  if (input && typeof input === 'object') {
    token = input.token !== undefined ? input.token : input.Token;
    signature = input.signature !== undefined ? input.signature : input.signature_;
    timestamp = input.timestamp;
    nonce = input.nonce;
    encrypt = input.encrypt !== undefined ? input.encrypt : input.Encrypt;
  } else {
    token = input;
    const positional = [signatureArg, timestampArg, nonceArg, encryptArg];
    const sigIndex = positional.findIndex((v) => typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v));
    if (sigIndex >= 0) {
      signature = positional[sigIndex];
      const rest = positional.filter((_, idx) => idx !== sigIndex);
      timestamp = rest[0];
      nonce = rest[1];
      encrypt = rest[2];
    } else {
      signature = signatureArg;
      timestamp = timestampArg;
      nonce = nonceArg;
      encrypt = encryptArg;
    }
  }
  if (typeof signature !== 'string' || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = computeWxAdSignature({ token, timestamp, nonce, encrypt });
  if (!expected) return false;
  const expectedBuf = Buffer.from(expected, 'hex');
  const actualBuf = Buffer.from(signature.toLowerCase(), 'hex');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

function decryptWxAdCallback(input, encodingKeyArg) {
  let encrypt;
  let aesKey;
  if (input && typeof input === 'object') {
    encrypt = input.encrypt !== undefined ? input.encrypt : input.Encrypt;
    aesKey = input.encodingAESKey !== undefined ? input.encodingAESKey : input.aesKey;
  } else {
    encrypt = input;
    aesKey = encodingKeyArg;
  }
  if (typeof encrypt !== 'string' || !encrypt) throw new Error('missing encrypt');
  if (typeof aesKey !== 'string' || aesKey.length !== 43) throw new Error('invalid encodingAESKey');
  const keyBuf = Buffer.from(`${aesKey}=`, 'base64');
  if (keyBuf.length !== 32) throw new Error('invalid AES key length');
  // Defensive: a base64 "+" that was not percent-encoded in a query string may
  // arrive as a space. Valid WeChat callbacks URL-encode it, but accepting the
  // decoded form avoids a false decrypt failure without weakening signatures.
  const normalizedEncrypt = encrypt.replace(/ /g, '+');
  const encrypted = Buffer.from(normalizedEncrypt, 'base64');
  if (encrypted.length <= 16) throw new Error('invalid encrypted payload');
  const iv = encrypted.subarray(0, 16);
  const ciphertext = encrypted.subarray(16);
  const decipher = crypto.createDecipheriv('aes-256-cbc', keyBuf, iv);
  let plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  let parsed = null;
  try {
    parsed = JSON.parse(plain.toString('utf8'));
  } catch (e) {
    // Some WeChat message containers prefix 16 random bytes + a 4-byte length.
    if (plain.length > 20) {
      const msgLen = plain.readUInt32BE(16);
      if (msgLen > 0 && 20 + msgLen <= plain.length) {
        try {
          parsed = JSON.parse(plain.subarray(20, 20 + msgLen).toString('utf8'));
        } catch (innerErr) {
          parsed = null;
        }
      }
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('invalid decrypted JSON');
  }
  return parsed;
}

function defaultCode2Session(code, wxAppId, wxAppSecret, timeoutMs) {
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
    const timeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : 3500;
    const req = https.get(url, { timeout }, (resp) => {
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
        adIntents: parsed.adIntents && typeof parsed.adIntents === 'object' ? parsed.adIntents : {},
        adTransactions: parsed.adTransactions && typeof parsed.adTransactions === 'object' ? parsed.adTransactions : {},
        levelSessions: parsed.levelSessions && typeof parsed.levelSessions === 'object' ? parsed.levelSessions : {},
        riskEvents: Array.isArray(parsed.riskEvents) ? parsed.riskEvents : [],
        metrics: parsed.metrics && typeof parsed.metrics === 'object' ? parsed.metrics : { days: {} },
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
    adIntents: {},
    adTransactions: {},
    levelSessions: {},
    riskEvents: [],
    metrics: { days: {} },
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
  // Optional test/fault-injection hook, invoked after fsync and before the atomic rename.
  // Throwing here must leave the previous data file untouched; SSV rolls memory back.
  const beforeCommit = typeof opts.beforeCommit === 'function' ? opts.beforeCommit : null;
  const wxSessionFn = opts.code2Session || defaultCode2Session;
  const pickMs = (value, fallback) => (
    value !== undefined && Number.isFinite(Number(value)) && Number(value) >= 0
      ? Number(value)
      : fallback
  );
  const adIntentTtlMs = pickMs(opts.adIntentTtlMs, AD_INTENT_TTL_MS);
  const levelSessionTtlMs = pickMs(opts.levelSessionTtlMs, LEVEL_SESSION_TTL_MS);
  const levelMinClearMs = pickMs(opts.levelMinClearMs, LEVEL_MIN_CLEAR_MS);
  const endlessMinWaveMs = pickMs(opts.endlessMinWaveMs, ENDLESS_MIN_WAVE_MS);
  const endlessDailyRewardCap = pickMs(opts.endlessDailyRewardCap, ENDLESS_DAILY_REWARD_CAP);
  const runTtlMs = pickMs(opts.runTtlMs, RUN_TTL_MS);
  const wxLoginTimeoutMs = pickMs(env.WX_LOGIN_TIMEOUT_MS, 3500) || 3500;

  const ipBuckets = new Map();
  const ssvIpBuckets = new Map();
  let db = loadData(dataFile, isProd);
  let saveTimer = null;
  const AD_INTENT_RETENTION_MS = 24 * 3600 * 1000;
  const AD_TRANSACTION_TTL_MS = 7 * 24 * 3600 * 1000;

  function trimOldestMap(map, maxEntries, tsField) {
    if (!map || typeof map !== 'object') return;
    const keys = Object.keys(map);
    if (keys.length <= maxEntries) return;
    keys.sort((a, b) => {
      const av = Number((map[a] && map[a][tsField]) || 0);
      const bv = Number((map[b] && map[b][tsField]) || 0);
      return av - bv;
    });
    for (let i = 0; i < keys.length - maxEntries; i++) {
      delete map[keys[i]];
    }
  }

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
      if (!r || now > r.expiresAt || (r.status !== 'active' && now - (r.finishedAt || r.createdAt || now) > runTtlMs)) {
        delete db.runs[k];
      }
    }
    trimOldestMap(db.runs, MAX_RUNS, 'createdAt');
    const winKeys = Object.keys(db.winTokens || {});
    for (let i = 0; i < winKeys.length; i++) {
      const k = winKeys[i];
      const w = db.winTokens[k];
      if (!w || now > w.expiresAt) {
        delete db.winTokens[k];
      }
    }
    const adIntentKeys = Object.keys(db.adIntents || {});
    for (let i = 0; i < adIntentKeys.length; i++) {
      const k = adIntentKeys[i];
      const intent = db.adIntents[k];
      if (!intent) {
        delete db.adIntents[k];
        continue;
      }
      // Expired pending intents stay queryable (status: 'expired') until the
      // retention window passes, so clients can observe expiry instead of 404.
      if (intent.status === 'pending' && now > intent.expiresAt) {
        intent.status = 'expired';
        intent.expiredAt = now;
      }
      if (now > intent.expiresAt + AD_INTENT_RETENTION_MS) {
        delete db.adIntents[k];
      }
    }
    trimOldestMap(db.adIntents, MAX_AD_INTENTS, 'createdAt');
    const txnKeys = Object.keys(db.adTransactions || {});
    for (let i = 0; i < txnKeys.length; i++) {
      const k = txnKeys[i];
      const txn = db.adTransactions[k];
      if (!txn || now - (txn.ts || 0) > AD_TRANSACTION_TTL_MS) {
        delete db.adTransactions[k];
      }
    }
    trimOldestMap(db.adTransactions, MAX_AD_TRANSACTIONS, 'ts');
    const sessionKeys = Object.keys(db.levelSessions || {});
    for (let i = 0; i < sessionKeys.length; i++) {
      const k = sessionKeys[i];
      const session = db.levelSessions[k];
      if (!session || now > session.expiresAt) {
        delete db.levelSessions[k];
      }
    }
    trimOldestMap(db.levelSessions, MAX_LEVEL_SESSIONS, 'startedAt');
    if (Array.isArray(db.riskEvents) && db.riskEvents.length > MAX_RISK_EVENTS) {
      db.riskEvents = db.riskEvents.slice(-MAX_RISK_EVENTS);
    }
    if (Array.isArray(db.adEvents) && db.adEvents.length > 500) {
      db.adEvents = db.adEvents.slice(-500);
    }
    if (db.metrics && db.metrics.days && typeof db.metrics.days === 'object') {
      const cutoffDay = getTodayStr(now - 35 * 86400000);
      const metricDays = Object.keys(db.metrics.days);
      for (let i = 0; i < metricDays.length; i++) {
        if (metricDays[i] < cutoffDay) delete db.metrics.days[metricDays[i]];
      }
    }
  }

  function logRiskEvent(type, openId, meta, options) {
    if (!Array.isArray(db.riskEvents)) db.riskEvents = [];
    const safeMeta = {};
    if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
      const metaKeys = Object.keys(meta);
      for (let i = 0; i < metaKeys.length; i++) {
        const key = String(metaKeys[i]).slice(0, 32);
        const value = meta[metaKeys[i]];
        if (typeof value === 'number' && Number.isFinite(value)) safeMeta[key] = value;
        else if (typeof value === 'boolean') safeMeta[key] = value;
        else if (typeof value === 'string') safeMeta[key] = value.slice(0, 32);
      }
    }
    db.riskEvents.push({
      type: String(type || 'unknown').slice(0, 64),
      playerId: openId ? toPublicPlayerId(openId) : '',
      meta: safeMeta,
      ts: Date.now(),
    });
    if (db.riskEvents.length > MAX_RISK_EVENTS) {
      db.riskEvents = db.riskEvents.slice(-MAX_RISK_EVENTS);
    }
    // Public unauthenticated SSV noise must not trigger whole-database sync writes.
    // Those entries remain in memory (still visible to the next legitimate save).
    if (!options || options.persist !== false) scheduleSave();
  }

  function getMetricsDay(day) {
    if (!db.metrics || typeof db.metrics !== 'object') db.metrics = { days: {} };
    if (!db.metrics.days || typeof db.metrics.days !== 'object') db.metrics.days = {};
    let rec = db.metrics.days[day];
    if (!rec || typeof rec !== 'object') {
      rec = {
        adEvents: {},
        adIntents: {},
        ssvRewards: {},
        ssvCoins: {},
        levelStarts: {},
        levelClears: {},
        levelFirstClears: {},
        levelFails: {},
        levelPlayMs: {},
        endlessStarts: {},
        endlessFinishes: {},
        endlessRewardCoins: {},
      };
      db.metrics.days[day] = rec;
    }
    return rec;
  }

  function bumpMetric(day, bucket, key, amount) {
    const rec = getMetricsDay(day);
    if (!rec[bucket] || typeof rec[bucket] !== 'object') rec[bucket] = {};
    const k = String(key).slice(0, 64);
    const delta = Number.isFinite(Number(amount)) ? Number(amount) : 1;
    rec[bucket][k] = (Number(rec[bucket][k]) || 0) + delta;
  }

  function getAdRewardDailyCount(user, placement, day) {
    if (!user || user.adRewardDate !== day) return 0;
    const counts = user.adRewardCounts && typeof user.adRewardCounts === 'object' ? user.adRewardCounts : {};
    return Math.max(0, Math.floor(Number(counts[placement]) || 0));
  }

  function recordAdReward(user, placement, day) {
    if (!user) return 0;
    if (user.adRewardDate !== day) {
      user.adRewardDate = day;
      user.adRewardCounts = {};
    }
    if (!user.adRewardCounts || typeof user.adRewardCounts !== 'object') user.adRewardCounts = {};
    const current = Math.max(0, Math.floor(Number(user.adRewardCounts[placement]) || 0));
    user.adRewardCounts[placement] = current + 1;
    return user.adRewardCounts[placement];
  }

  function recordAdIntentCreate(user, placement, now) {
    if (!user || typeof placement !== 'string') return;
    if (!user.adIntentCreateLog || typeof user.adIntentCreateLog !== 'object' || Array.isArray(user.adIntentCreateLog)) {
      user.adIntentCreateLog = {};
    }
    if (!Array.isArray(user.adIntentCreateLog[placement])) user.adIntentCreateLog[placement] = [];
    const stamps = user.adIntentCreateLog[placement];
    stamps.push(now);
    if (stamps.length > AD_INTENT_CREATE_LOG_LIMIT) {
      user.adIntentCreateLog[placement] = stamps.slice(-AD_INTENT_CREATE_LOG_LIMIT);
    }
  }

  function getAdIntentCreateRate(user, placement, now) {
    const limits = AD_INTENT_CREATE_RATE_LIMITS[placement] || { perMinute: 1, perHour: 1 };
    let perMinute = 0;
    let perHour = 0;
    const log = user && user.adIntentCreateLog && typeof user.adIntentCreateLog === 'object'
      ? user.adIntentCreateLog
      : null;
    const stamps = log && Array.isArray(log[placement]) ? log[placement] : [];
    for (let i = 0; i < stamps.length; i++) {
      const ts = stamps[i];
      if (typeof ts !== 'number' || !Number.isFinite(ts)) continue;
      const age = now - ts;
      if (age >= 0 && age <= AD_INTENT_RATE_WINDOW_MS.minute) perMinute += 1;
      if (age >= 0 && age <= AD_INTENT_RATE_WINDOW_MS.hour) perHour += 1;
    }
    if (perMinute >= limits.perMinute) {
      return { limited: true, layer: 'minute', retryAfterMs: AD_INTENT_RATE_WINDOW_MS.minute, perMinute, perHour, limits };
    }
    if (perHour >= limits.perHour) {
      return { limited: true, layer: 'hour', retryAfterMs: AD_INTENT_RATE_WINDOW_MS.hour, perMinute, perHour, limits };
    }
    return { limited: false, perMinute, perHour, limits };
  }

  /**
   * Pay down confirmed-but-unpaid endless rewards (from daily-cap overflow) on
   * later launches/profile reads, up to each day's cap. No replay required.
   */
  function settleEndlessDebt(user, now) {
    if (!user) return 0;
    const day = getTodayStr(now);
    if (user.endlessRewardDate !== day) {
      user.endlessRewardDate = day;
      user.endlessRewardCoinsToday = 0;
    }
    const debt = Math.max(0, Math.floor(Number(user.endlessRewardDebt) || 0));
    if (debt <= 0) return 0;
    const used = Math.max(0, Math.floor(Number(user.endlessRewardCoinsToday) || 0));
    const pay = Math.min(debt, Math.max(0, endlessDailyRewardCap - used));
    if (pay <= 0) return 0;
    user.endlessRewardDebt = debt - pay;
    user.endlessRewardCoinsToday = used + pay;
    user.coins = (Number(user.coins) || 0) + pay;
    user.updatedAt = now;
    addLedger(user, 'endless_debt_payout', pay, {});
    return pay;
  }

  function flushSaveSync() {
    const tmpFile = `${dataFile}.tmp`;
    try {
      const dir = path.dirname(dataFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      // Serialize first so a serialization failure never truncates the existing file.
      const serialized = JSON.stringify(db);
      const fd = fs.openSync(tmpFile, 'w');
      try {
        fs.writeFileSync(fd, serialized, 'utf8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      if (beforeCommit) beforeCommit({ dataFile, tmpFile });
      // Rename is the atomic commit point. Nothing that can throw runs after it.
      fs.renameSync(tmpFile, dataFile);
      // Only drop a queued save once the rename actually succeeded; a failed
      // flush must leave the pending timer alive so the state is retried.
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      return true;
    } catch (e) {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch (cleanupErr) {
        // Preserve the original persistence error below.
      }
      throw e;
    }
  }

  function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        flushSaveSync();
      } catch (e) {
        console.error('[CarrotTD] scheduled save error:', e && e.message ? e.message : e);
      }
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

  function checkSsvRateLimit(ip) {
    const now = Date.now();
    const rec = ssvIpBuckets.get(ip);
    if (!rec || now - rec.start > SSV_RATE_LIMIT_WINDOW_MS) {
      if (ssvIpBuckets.size > 1000) {
        for (const [key, value] of ssvIpBuckets.entries()) {
          if (now - value.start > SSV_RATE_LIMIT_WINDOW_MS) ssvIpBuckets.delete(key);
        }
      }
      ssvIpBuckets.set(ip, { start: now, count: 1 });
      return true;
    }
    rec.count += 1;
    return rec.count <= SSV_RATE_LIMIT_MAX_REQ;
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

  function handleWxAdSsv(res, urlObj) {
    const now = Date.now();
    const token = String(env.WX_AD_SSV_TOKEN || '');
    const aesKey = String(env.WX_AD_SSV_ENCODING_AES_KEY || '');
    const signature = urlObj.searchParams.get('signature') || '';
    const timestamp = urlObj.searchParams.get('timestamp') || '';
    const nonce = urlObj.searchParams.get('nonce') || '';
    const echostr = urlObj.searchParams.get('echostr');
    let encrypt = urlObj.searchParams.get('encrypt');
    if (encrypt) encrypt = encrypt.replace(/ /g, '+');

    if (echostr !== null) {
      if (!token) {
        sendJson(res, 503, { ok: false, code: 'SSV_NOT_CONFIGURED', error: 'ad SSV is not configured' });
        return;
      }
      if (!verifyWxAdSignature({ token, timestamp, nonce, signature })) {
        bumpMetric(getTodayStr(now), 'ssvRejects', 'invalid_signature_echostr', 1);
        sendJson(res, 403, { ok: false, code: 'INVALID_SIGNATURE', error: 'invalid signature' });
        return;
      }
      sendJson(res, 200, { echostr });
      return;
    }

    if (!encrypt) {
      sendJson(res, 400, { ok: false, code: 'INVALID_SSV_REQUEST', error: 'missing echostr or encrypt' });
      return;
    }
    if (!token || !aesKey) {
      bumpMetric(getTodayStr(now), 'ssvRejects', 'not_configured', 1);
      sendJson(res, 403, { ok: false, code: 'INVALID_SIGNATURE', error: 'invalid signature' });
      return;
    }
    if (!verifyWxAdSignature({ token, timestamp, nonce, encrypt, signature })) {
      bumpMetric(getTodayStr(now), 'ssvRejects', 'invalid_signature', 1);
      sendJson(res, 403, { ok: false, code: 'INVALID_SIGNATURE', error: 'invalid signature' });
      return;
    }

    let payload;
    try {
      payload = decryptWxAdCallback(encrypt, aesKey);
    } catch (e) {
      bumpMetric(getTodayStr(now), 'ssvRejects', 'decrypt_failed', 1);
      sendJson(res, 200, { is_valid: false });
      return;
    }

    // Only authenticated callbacks pay the cost of full stale-state pruning.
    pruneStaleState(now);

    const transactionId = String(payload.transaction_id || '').trim().slice(0, 128);
    const callbackOpenId = String(payload.user_id || '').trim();
    const placement = String(payload.reward_item || '').trim();
    const intentId = String(payload.custom_data || '').trim();
    const rewardAmountRaw = payload.reward_amount;
    const rewardAmount = Number(rewardAmountRaw);
    if (
      !transactionId ||
      !placement ||
      !intentId ||
      (rewardAmountRaw !== undefined && (!Number.isFinite(rewardAmount) || rewardAmount <= 0))
    ) {
      bumpMetric(getTodayStr(now), 'ssvRejects', 'invalid_payload', 1);
      sendJson(res, 200, { is_valid: false });
      return;
    }
    if (!db.adTransactions || typeof db.adTransactions !== 'object') db.adTransactions = {};
    const priorTransaction = db.adTransactions[transactionId];
    if (priorTransaction) {
      // A retry of an already-processed callback must be acknowledged as valid
      // (idempotent success) so WeChat stops retrying, but it must never pay
      // again. Reusing a transaction id against a different intent is rejected.
      const sameIntent = priorTransaction.intentId === intentId;
      bumpMetric(getTodayStr(now), 'ssvRejects', sameIntent ? 'duplicate_same' : 'duplicate_other', 1);
      sendJson(res, 200, { is_valid: sameIntent });
      return;
    }

    // Official docs do not guarantee that callback user_id maps cleanly onto the
    // mini-game openid. The server-issued, user-bound intent is the source of truth.
    const intent = db.adIntents && db.adIntents[intentId];
    if (
      !intent ||
      intent.placement !== placement ||
      intent.status !== 'pending' ||
      now > intent.expiresAt
    ) {
      bumpMetric(getTodayStr(now), 'ssvRejects', 'intent_invalid', 1);
      sendJson(res, 200, { is_valid: false });
      return;
    }
    const ownerOpenId = intent.openId;
    if (callbackOpenId && callbackOpenId !== ownerOpenId) {
      logRiskEvent('ssv_callback_user_mismatch', ownerOpenId, { placement });
      // Keep processing: attribution is anchored by custom_data=intentId.
    }
    const user = ownerOpenId ? db.users[ownerOpenId] : null;
    if (!user) {
      logRiskEvent('ssv_user_missing', ownerOpenId || '', { placement }, { persist: false });
      sendJson(res, 200, { is_valid: false });
      return;
    }
    normalizeUserRecord(user, getWeekKey(now));

    let plan;
    if (placement === 'daily_checkin_3x') {
      const today = getTodayStr(now);
      if (user.lastAdCheckinDate === today) {
        bumpMetric(getTodayStr(now), 'ssvRejects', 'daily_ad_checkin_duplicate', 1);
        sendJson(res, 200, { is_valid: false });
        return;
      }
      plan = {
        kind: 'checkin',
        today,
        // Normal 100-coin checkin was already claimed; the ad reward only tops it up to 300.
        topUp: user.lastCheckinDate === today,
      };
    } else if (placement === 'win_double_coins') {
      const wt = intent.winToken && db.winTokens ? db.winTokens[intent.winToken] : null;
      if (!wt || wt.openId !== ownerOpenId || wt.claimed || now > wt.expiresAt) {
        bumpMetric(getTodayStr(now), 'ssvRejects', 'win_token_invalid', 1);
        sendJson(res, 200, { is_valid: false });
        return;
      }
      const coins = Number(wt.rewardCoins) || 0;
      if (coins <= 0) {
        sendJson(res, 200, { is_valid: false });
        return;
      }
      plan = { kind: 'double', wt, coins };
    } else {
      sendJson(res, 200, { is_valid: false });
      return;
    }

    // Snapshot only the state this callback can mutate (never the whole
    // database) before the first reward mutation. On a disk/rename failure we
    // restore it in place and let WeChat retry (HTTP 500); coins, intent state
    // and transaction dedupe must commit together or not at all.
    const rewardDay = getTodayStr(now);
    const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
    const userSnapshot = {};
    for (let i = 0; i < SSV_USER_SNAPSHOT_FIELDS.length; i++) {
      const field = SSV_USER_SNAPSHOT_FIELDS[i];
      if (!hasOwn(user, field)) {
        userSnapshot[field] = { present: false, value: undefined };
        continue;
      }
      const value = user[field];
      userSnapshot[field] = {
        present: true,
        value: (field === 'ledger' || field === 'adRewardCounts')
          ? (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
          : value,
      };
    }
    const intentSnapshot = {};
    for (let i = 0; i < SSV_INTENT_SNAPSHOT_FIELDS.length; i++) {
      const field = SSV_INTENT_SNAPSHOT_FIELDS[i];
      intentSnapshot[field] = hasOwn(intent, field)
        ? { present: true, value: intent[field] }
        : { present: false, value: undefined };
    }
    // Whole shallow copy of the winToken record for the double-reward plan.
    const wtSnapshot = plan.kind === 'double' ? Object.assign({}, plan.wt) : null;
    // getMetricsDay() may create metrics / days / the day bucket; remember
    // which containers existed before the mutation so rollback can delete them.
    const metricsBefore = db.metrics;
    const hadMetrics = hasOwn(db, 'metrics');
    const metricsObjBefore = metricsBefore && typeof metricsBefore === 'object' ? metricsBefore : null;
    const hadDays = Boolean(metricsObjBefore && hasOwn(metricsObjBefore, 'days'));
    const daysRawBefore = hadDays ? metricsObjBefore.days : undefined;
    const daysObjBefore = hadDays && daysRawBefore && typeof daysRawBefore === 'object' ? daysRawBefore : null;
    const hadDay = Boolean(daysObjBefore && hasOwn(daysObjBefore, rewardDay));
    const dayRawBefore = hadDay ? daysObjBefore[rewardDay] : undefined;
    const dayBefore = hadDay && dayRawBefore !== undefined
      ? JSON.parse(JSON.stringify(dayRawBefore))
      : dayRawBefore;
    const hadTransaction = hasOwn(db.adTransactions, transactionId);
    const transactionBefore = hadTransaction ? db.adTransactions[transactionId] : undefined;
    const restoreSnapshot = () => {
      for (let i = 0; i < SSV_USER_SNAPSHOT_FIELDS.length; i++) {
        const field = SSV_USER_SNAPSHOT_FIELDS[i];
        const saved = userSnapshot[field];
        if (saved.present) user[field] = saved.value;
        else delete user[field];
      }
      for (let i = 0; i < SSV_INTENT_SNAPSHOT_FIELDS.length; i++) {
        const field = SSV_INTENT_SNAPSHOT_FIELDS[i];
        const saved = intentSnapshot[field];
        if (saved.present) intent[field] = saved.value;
        else delete intent[field];
      }
      if (wtSnapshot && plan.kind === 'double') {
        const wt = plan.wt;
        const wtKeys = Object.keys(wt);
        for (let i = 0; i < wtKeys.length; i++) delete wt[wtKeys[i]];
        Object.assign(wt, wtSnapshot);
      }
      if (!hadMetrics) {
        delete db.metrics;
      } else if (!metricsObjBefore) {
        db.metrics = metricsBefore;
      } else if (hadDays) {
        if (daysObjBefore) {
          if (hadDay) daysObjBefore[rewardDay] = dayBefore;
          else delete daysObjBefore[rewardDay];
        } else {
          metricsObjBefore.days = daysRawBefore;
        }
      } else {
        delete metricsObjBefore.days;
      }
      if (hadTransaction) db.adTransactions[transactionId] = transactionBefore;
      else delete db.adTransactions[transactionId];
    };
    let grantedCoins = 0;
    let totalCoins = 0;
    try {
      if (plan.kind === 'checkin') {
        grantedCoins = plan.topUp ? 200 : 300;
        if (!plan.topUp) {
          user.lastCheckinDate = plan.today;
          user.checkinStreak = (user.checkinStreak || 0) + 1;
        }
        totalCoins = 300;
        user.lastAdCheckinDate = plan.today;
        user.coins += grantedCoins;
        intent.rewardDay = plan.today;
        addLedger(user, 'daily_checkin', grantedCoins, { withAd: true, today: plan.today });
      } else {
        grantedCoins = plan.coins;
        totalCoins = grantedCoins;
        plan.wt.claimed = true;
        plan.wt.claimedAt = now;
        plan.wt.adIntentId = intentId;
        user.coins += grantedCoins;
        addLedger(user, 'win_double_coins', grantedCoins, { levelId: plan.wt.levelId || 0 });
      }

      bumpMetric(rewardDay, 'ssvRewards', placement, 1);
      bumpMetric(rewardDay, 'ssvCoins', placement, grantedCoins);
      recordAdReward(user, placement, rewardDay);

      intent.status = 'completed';
      intent.completedAt = now;
      intent.transactionId = transactionId;
      intent.grantedCoins = grantedCoins;
      intent.totalCoins = totalCoins;
      db.adTransactions[transactionId] = {
        transactionId,
        intentId,
        openId: ownerOpenId,
        callbackUserIdPresent: Boolean(callbackOpenId),
        placement,
        ts: now,
        createdAt: now,
      };
      user.updatedAt = now;
      flushSaveSync();
    } catch (persistErr) {
      restoreSnapshot();
      // Best effort: the rollback itself may have reverted uncommitted changes
      // (or a timer may still be pending); make sure they are flushed again.
      scheduleSave();
      console.error('[CarrotTD] SSV persistence failed, rolled back:', persistErr && persistErr.message ? persistErr.message : persistErr);
      // Temporary storage failure: 5xx makes WeChat retry with the same transaction_id.
      sendJson(res, 500, {
        ok: false,
        code: 'SSV_PERSIST_FAILED',
        error: 'temporary storage failure, retry later',
      });
      return;
    }
    sendJson(res, 200, { is_valid: true });
  }

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      sendJson(res, 204, {});
      return;
    }

    const urlObj = new URL(req.url, `http://127.0.0.1:${port}`);
    const pathname = urlObj.pathname;

    // WeChat reward-callback verification must be reachable without auth and must not
    // consume the global IP rate-limit bucket.
    if (req.method === 'GET' && pathname === '/api/ad/ssv') {
      const ssvIp = (req.socket && req.socket.remoteAddress) || 'unknown';
      if (!checkSsvRateLimit(ssvIp)) {
        sendJson(res, 429, { ok: false, error: 'rate limit exceeded' });
        return;
      }
      try {
        // This path is deliberately fully synchronous so WeChat's ~1s timeout is respected.
        handleWxAdSsv(res, urlObj);
      } catch (e) {
        console.error('[CarrotTD] SSV callback internal error:', e && e.message ? e.message : e);
        if (!res.headersSent) {
          sendJson(res, 500, { ok: false, code: 'SSV_INTERNAL_ERROR', error: 'internal error, retry later' });
        } else if (!res.writableEnded) {
          res.end();
        }
      }
      return;
    }

    const clientIp = (req.socket && req.socket.remoteAddress) || 'unknown';
    if (!checkRateLimit(clientIp)) {
      sendJson(res, 429, { ok: false, error: 'rate limit exceeded' });
      return;
    }

    const curWeek = getWeekKey();
    ensureWeeklyRolloverAll(curWeek);
    pruneStaleState(Date.now());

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
          interstitialCooldownSec: 90,
          minLevelForInterstitial: 3,
          rewardDoubleMultiplier: 2,
          dailyCheckinCoins: 100,
          dailyAdCheckinCoins: 300,
          dailyRewardedLimit: 20,
          dailyInterstitialLimit: 6,
          interstitialRewardedSuppressSec: 90,
          newUserProtectHours: 0,
          ssvRequired: true,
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
      if (markUserSeen(auth.user, getTodayStr())) scheduleSave();
      if (settleEndlessDebt(auth.user, Date.now()) > 0) scheduleSave();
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

    if (req.method === 'GET' && pathname === '/api/ad/intent/status') {
      const auth = authenticateRequest(req, null, urlObj);
      if (!auth) {
        sendJson(res, 401, { ok: false, error: 'unauthorized' });
        return;
      }
      const statusUser = normalizeUserRecord(auth.user, curWeek);
      if (markUserSeen(statusUser, getTodayStr())) scheduleSave();
      const intentId = (urlObj.searchParams.get('intentId') || '').trim();
      if (!intentId) {
        sendJson(res, 400, { ok: false, code: 'AD_INTENT_REQUIRED', error: 'intentId is required' });
        return;
      }
      const intent = db.adIntents ? db.adIntents[intentId] : null;
      if (!intent) {
        sendJson(res, 404, { ok: false, code: 'AD_INTENT_INVALID', error: 'ad intent not found' });
        return;
      }
      if (intent.openId !== auth.openId) {
        logRiskEvent('ad_intent_status_cross_user', auth.openId, {});
        sendJson(res, 403, { ok: false, code: 'AD_INTENT_FORBIDDEN', error: 'ad intent belongs to another user' });
        return;
      }
      const completed = intent.status === 'completed';
      const reply = {
        ok: true,
        intentId,
        placement: intent.placement,
        status: intent.status,
        completed,
        createdAt: intent.createdAt || 0,
        completedAt: intent.completedAt || 0,
        expiresAt: intent.expiresAt || 0,
      };
      if (completed) {
        reply.grantedCoins = Number(intent.grantedCoins) || 0;
        reply.totalCoins = Number(intent.totalCoins) || 0;
        reply.user = sanitizeProfile(statusUser);
      }
      sendJson(res, 200, reply);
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
          const wxRes = await wxSessionFn(String(body.code).trim(), wxAppId, wxAppSecret, wxLoginTimeoutMs);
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
      markUserSeen(db.users[openId], getTodayStr());
      settleEndlessDebt(db.users[openId], Date.now());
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
    if (markUserSeen(user, getTodayStr())) scheduleSave();

    if (pathname === '/api/ad/intent') {
      const requestId = normalizeRequestId(body.requestId);
      if (!requestId) {
        sendJson(res, 400, { ok: false, code: 'REQUEST_ID_REQUIRED', error: 'requestId is required' });
        return;
      }
      const cached = getIdempotentReply(user, pathname, requestId);
      if (cached) {
        sendJson(res, cached.status, cached.payload);
        return;
      }
      const placement = String(body.placement || '').trim();
      if (!SSV_PLACEMENTS.has(placement)) {
        sendJson(res, 400, { ok: false, code: 'INVALID_AD_PLACEMENT', error: 'placement is not eligible for server-side reward verification' });
        return;
      }
      const now = Date.now();
      const today = getTodayStr(now);
      if (placement === 'daily_checkin_3x' && user.lastAdCheckinDate === today) {
        sendJson(res, 429, { ok: false, code: 'AD_REWARD_ALREADY_GRANTED', error: 'daily ad check-in reward already granted' });
        return;
      }

      const rewardLimit = AD_REWARD_DAILY_LIMITS[placement] || 1;
      const rewardedToday = getAdRewardDailyCount(user, placement, today);
      if (rewardedToday >= rewardLimit) {
        sendJson(res, 429, {
          ok: false,
          code: 'AD_REWARD_DAILY_LIMIT',
          error: 'daily ad reward limit reached',
          rewardedToday,
          rewardLimit,
        });
        return;
      }
      const createRate = getAdIntentCreateRate(user, placement, now);
      if (createRate.limited) {
        logRiskEvent('ad_intent_rate_limit', auth.openId, {
          placement,
          layer: createRate.layer,
          perMinute: createRate.perMinute,
          perHour: createRate.perHour,
        });
        sendJson(res, 429, {
          ok: false,
          code: 'AD_INTENT_RATE_LIMIT',
          error: 'too many ad intents, please retry later',
          layer: createRate.layer,
          retryAfterMs: createRate.retryAfterMs,
        });
        return;
      }

      if (!db.adIntents || typeof db.adIntents !== 'object') db.adIntents = {};
      const existingKeys = Object.keys(db.adIntents);
      const activeIntents = [];
      for (let i = 0; i < existingKeys.length; i++) {
        const it = db.adIntents[existingKeys[i]];
        if (!it || it.openId !== auth.openId || it.placement !== placement) continue;
        if (it.status === 'pending') activeIntents.push(it);
      }

      let winToken = '';
      if (placement === 'win_double_coins') {
        winToken = typeof body.winToken === 'string' ? body.winToken.trim() : '';
        if (!winToken) {
          sendJson(res, 400, { ok: false, code: 'WIN_TOKEN_REQUIRED', error: 'winToken is required for win_double_coins' });
          return;
        }
        const wt = db.winTokens ? db.winTokens[winToken] : null;
        if (!wt) {
          sendJson(res, 400, { ok: false, code: 'INVALID_WIN_TOKEN', error: 'invalid winToken' });
          return;
        }
        if (wt.openId !== auth.openId) {
          logRiskEvent('ad_intent_cross_user', auth.openId, { placement });
          sendJson(res, 403, { ok: false, code: 'WIN_TOKEN_FORBIDDEN', error: 'winToken belongs to another user' });
          return;
        }
        if (wt.claimed || now > wt.expiresAt) {
          sendJson(res, 400, { ok: false, code: 'WIN_TOKEN_UNAVAILABLE', error: 'winToken is already used or expired' });
          return;
        }
      }

      // A new intent for the same user+placement supersedes any still-pending one.
      for (let i = 0; i < activeIntents.length; i++) {
        activeIntents[i].status = 'superseded';
        activeIntents[i].supersededAt = now;
      }

      const intentId = crypto.randomBytes(16).toString('hex');
      const expiresAt = now + adIntentTtlMs;
      db.adIntents[intentId] = {
        intentId,
        openId: auth.openId,
        placement,
        winToken,
        createdDay: today,
        createdAt: now,
        expiresAt,
        status: 'pending',
        transactionId: '',
        grantedCoins: 0,
      };
      recordAdIntentCreate(user, placement, now);
      const reply = {
        ok: true,
        intentId,
        placement,
        expiresAt,
        ssvRequired: true,
      };
      saveIdempotentReply(user, pathname, requestId, 200, reply);
      bumpMetric(today, 'adIntents', placement, 1);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/ad/intent/cancel') {
      const intentId = typeof body.intentId === 'string' ? body.intentId.trim() : '';
      if (!intentId) {
        sendJson(res, 400, { ok: false, code: 'AD_INTENT_REQUIRED', error: 'intentId is required' });
        return;
      }
      const intent = db.adIntents ? db.adIntents[intentId] : null;
      if (!intent) {
        sendJson(res, 400, { ok: false, code: 'AD_INTENT_INVALID', error: 'invalid ad intent' });
        return;
      }
      if (intent.openId !== auth.openId) {
        logRiskEvent('ad_intent_cancel_cross_user', auth.openId, {});
        sendJson(res, 403, { ok: false, code: 'AD_INTENT_FORBIDDEN', error: 'ad intent belongs to another user' });
        return;
      }
      if (intent.status === 'completed') {
        sendJson(res, 409, { ok: false, code: 'AD_INTENT_ALREADY_COMPLETED', error: 'ad intent already completed' });
        return;
      }
      const now = Date.now();
      let changed = false;
      if (intent.status === 'pending') {
        if (now > intent.expiresAt) {
          intent.status = 'expired';
          intent.expiredAt = now;
        } else {
          const rawReason = String(body.reason || '').trim();
          intent.status = 'cancelled';
          intent.cancelReason = AD_INTENT_CANCEL_REASONS.has(rawReason) ? rawReason : 'user_cancel';
          intent.cancelledAt = now;
          intent.cancelRequestId = normalizeRequestId(body.requestId) || '';
        }
        changed = true;
      }
      if (changed) scheduleSave();
      sendJson(res, 200, {
        ok: true,
        intentId,
        status: intent.status,
        cancelled: changed && intent.status === 'cancelled',
      });
      return;
    }

    if (pathname === '/api/level/start') {
      let requestId = '';
      if (body.requestId !== undefined) {
        requestId = normalizeRequestId(body.requestId);
        if (!requestId) {
          sendJson(res, 400, { ok: false, code: 'REQUEST_ID_INVALID', error: 'invalid requestId' });
          return;
        }
      }
      if (requestId) {
        const cached = getIdempotentReply(user, pathname, requestId);
        if (cached) {
          sendJson(res, cached.status, cached.payload);
          return;
        }
      }
      const levelId = parseStrictInt(body.levelId, 1, 24);
      if (levelId === null) {
        sendJson(res, 400, { ok: false, code: 'INVALID_LEVEL_ID', error: 'levelId must be an integer from 1 to 24' });
        return;
      }
      if (levelId > 1) {
        const prevLevel = user.levelStats[String(levelId - 1)];
        if (!prevLevel || !prevLevel.cleared) {
          sendJson(res, 403, { ok: false, code: 'PREVIOUS_LEVEL_NOT_CLEARED', error: 'previous level not cleared' });
          return;
        }
      }
      const now = Date.now();
      if (!db.levelSessions || typeof db.levelSessions !== 'object') db.levelSessions = {};
      const sessionKeys = Object.keys(db.levelSessions);
      for (let i = 0; i < sessionKeys.length; i++) {
        const s = db.levelSessions[sessionKeys[i]];
        if (s && s.openId === auth.openId && s.levelId === levelId && s.status === 'active') {
          s.status = 'superseded';
          s.supersededAt = now;
        }
      }
      const levelToken = crypto.randomBytes(24).toString('hex');
      const startedAt = now;
      const expiresAt = now + levelSessionTtlMs;
      db.levelSessions[levelToken] = {
        levelToken,
        openId: auth.openId,
        levelId,
        status: 'active',
        startedAt,
        expiresAt,
        requestId: requestId || '',
      };
      const reply = {
        ok: true,
        levelId,
        levelToken,
        startedAt,
        expiresAt,
      };
      if (requestId) saveIdempotentReply(user, pathname, requestId, 200, reply);
      bumpMetric(getTodayStr(now), 'levelStarts', levelId, 1);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/level/complete') {
      const requestId = normalizeRequestId(body.requestId);
      if (!requestId) {
        sendJson(res, 400, { ok: false, code: 'REQUEST_ID_REQUIRED', error: 'requestId is required' });
        return;
      }
      const cached = getIdempotentReply(user, pathname, requestId);
      if (cached) {
        sendJson(res, cached.status, cached.payload);
        return;
      }

      const now = Date.now();
      const levelToken = typeof body.levelToken === 'string' ? body.levelToken.trim() : '';
      if (!levelToken) {
        logRiskEvent('level_without_session', auth.openId, {});
        sendJson(res, 400, { ok: false, code: 'LEVEL_SESSION_REQUIRED', error: 'levelToken is required' });
        return;
      }
      const session = db.levelSessions ? db.levelSessions[levelToken] : null;
      if (!session) {
        logRiskEvent('level_session_invalid', auth.openId, {});
        sendJson(res, 400, { ok: false, code: 'LEVEL_SESSION_INVALID', error: 'invalid or expired level session' });
        return;
      }
      if (session.openId !== auth.openId) {
        logRiskEvent('level_session_cross_user', auth.openId, {});
        sendJson(res, 403, { ok: false, code: 'LEVEL_SESSION_FORBIDDEN', error: 'level session belongs to another user' });
        return;
      }
      if (session.status === 'completed') {
        if (session.requestId === requestId && session.result) {
          sendJson(res, 200, Object.assign({}, session.result, { user: sanitizeProfile(user) }));
          return;
        }
        logRiskEvent('level_session_replay', auth.openId, { levelId: session.levelId });
        sendJson(res, 400, { ok: false, code: 'LEVEL_SESSION_USED', error: 'level session already consumed' });
        return;
      }
      if (session.status !== 'active') {
        logRiskEvent('level_session_inactive', auth.openId, { levelId: session.levelId });
        sendJson(res, 400, { ok: false, code: 'LEVEL_SESSION_INVALID', error: 'level session is no longer active' });
        return;
      }
      if (now > session.expiresAt) {
        logRiskEvent('level_session_expired', auth.openId, { levelId: session.levelId });
        sendJson(res, 400, { ok: false, code: 'LEVEL_SESSION_EXPIRED', error: 'level session expired' });
        return;
      }
      if (now - session.startedAt < levelMinClearMs) {
        const retryAfterMs = Math.max(1, levelMinClearMs - (now - session.startedAt));
        logRiskEvent('level_too_fast', auth.openId, { levelId: session.levelId, elapsedMs: now - session.startedAt });
        sendJson(res, 425, {
          ok: false,
          code: 'LEVEL_TOO_FAST',
          error: 'level completion submitted too quickly',
          retryAfterMs,
        });
        return;
      }

      const levelId = parseStrictInt(body.levelId, 1, 24);
      if (levelId === null) {
        sendJson(res, 400, { ok: false, code: 'INVALID_LEVEL_ID', error: 'levelId must be an integer from 1 to 24' });
        return;
      }
      if (session.levelId !== levelId) {
        logRiskEvent('level_session_level_mismatch', auth.openId, { levelId, sessionLevelId: session.levelId });
        sendJson(res, 400, { ok: false, code: 'LEVEL_MISMATCH', error: 'levelId does not match the issued session' });
        return;
      }
      if (levelId > 1) {
        const prevLevel = user.levelStats[String(levelId - 1)];
        if (!prevLevel || !prevLevel.cleared) {
          sendJson(res, 403, { ok: false, code: 'PREVIOUS_LEVEL_NOT_CLEARED', error: 'previous level not cleared' });
          return;
        }
      }

      const stars = parseStrictInt(body.stars, 1, 3);
      if (stars === null) {
        sendJson(res, 400, { ok: false, code: 'INVALID_STARS', error: 'stars must be an integer from 1 to 3' });
        return;
      }
      const goldenCarrot = body.goldenCarrot === true;
      if (goldenCarrot !== (stars === 3)) {
        logRiskEvent('level_invalid_result_combination', auth.openId, { levelId, stars, goldenCarrot });
        sendJson(res, 400, {
          ok: false,
          code: 'INVALID_STAR_GOLDEN_COMBINATION',
          error: 'goldenCarrot must be true exactly when stars is 3',
        });
        return;
      }
      const allClear = body.allClear === true;
      if (allClear && stars < 3) {
        // The server cannot reconstruct real gameplay; keep a risk signal for review.
        logRiskEvent('level_allclear_low_stars', auth.openId, { levelId, stars });
      }

      const key = String(levelId);
      const prevStat = user.levelStats[key];
      const alreadyCleared = Boolean(prevStat && prevStat.cleared);
      const rewardCoins = alreadyCleared ? 0 : 120 + stars * 40 + (allClear ? 60 : 0);
      user.levelStats[key] = {
        cleared: true,
        stars: Math.max((prevStat && prevStat.stars) || 0, stars),
        goldenCarrot: Boolean((prevStat && prevStat.goldenCarrot) || goldenCarrot),
        allClear: Boolean((prevStat && prevStat.allClear) || allClear),
      };

      let winToken = null;
      if (!alreadyCleared) {
        user.stats.totalWins = (user.stats.totalWins || 0) + 1;
        user.stats.obstacles = (user.stats.obstacles || 0) + clampInt(body.obstaclesCleared || 0, 0, 30);
        user.stats.mysteryBoxes = (user.stats.mysteryBoxes || 0) + clampInt(body.mysteryBoxesCleared || 0, 0, 8);
        user.coins += rewardCoins;
        addLedger(user, 'level_complete', rewardCoins, { levelId, stars, goldenCarrot, allClear });
        winToken = crypto.randomBytes(16).toString('hex');
        if (!db.winTokens || typeof db.winTokens !== 'object') db.winTokens = {};
        db.winTokens[winToken] = {
          openId: auth.openId,
          levelId,
          rewardCoins,
          claimed: false,
          createdAt: now,
          expiresAt: now + WIN_TOKEN_TTL_MS,
        };
      }
      user.updatedAt = now;
      recomputeDerivedStats(user);
      const reply = {
        ok: true,
        firstClear: !alreadyCleared,
        rewardCoins,
        winToken,
        levelId,
        stars,
        goldenCarrot,
        allClear,
        user: sanitizeProfile(user),
      };
      session.status = 'completed';
      session.completedAt = now;
      session.requestId = requestId;
      session.result = Object.assign({}, reply);
      delete session.result.user;
      const clearDay = getTodayStr(now);
      bumpMetric(clearDay, 'levelClears', levelId, 1);
      if (!alreadyCleared) bumpMetric(clearDay, 'levelFirstClears', levelId, 1);
      bumpMetric(clearDay, 'levelPlayMs', levelId, Math.max(0, now - session.startedAt));
      saveIdempotentReply(user, pathname, requestId, 200, reply);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/level/fail') {
      const requestId = normalizeRequestId(body.requestId);
      if (!requestId) {
        sendJson(res, 400, { ok: false, code: 'REQUEST_ID_REQUIRED', error: 'requestId is required' });
        return;
      }
      const cached = getIdempotentReply(user, pathname, requestId);
      if (cached) {
        sendJson(res, cached.status, cached.payload);
        return;
      }
      const levelToken = typeof body.levelToken === 'string' ? body.levelToken.trim() : '';
      const session = levelToken && db.levelSessions ? db.levelSessions[levelToken] : null;
      if (!session) {
        sendJson(res, 400, { ok: false, code: 'LEVEL_SESSION_INVALID', error: 'invalid level session' });
        return;
      }
      if (session.openId !== auth.openId) {
        logRiskEvent('level_fail_cross_user', auth.openId, {});
        sendJson(res, 403, { ok: false, code: 'LEVEL_SESSION_FORBIDDEN', error: 'level session belongs to another user' });
        return;
      }
      if (session.status === 'failed' && session.requestId === requestId && session.result) {
        sendJson(res, 200, session.result);
        return;
      }
      if (session.status === 'failed' || session.status === 'completed' || session.status === 'superseded') {
        sendJson(res, 400, { ok: false, code: 'LEVEL_SESSION_INACTIVE', error: 'level session already settled' });
        return;
      }
      const now = Date.now();
      session.status = 'failed';
      session.failedAt = now;
      session.requestId = requestId;
      const day = getTodayStr(now);
      bumpMetric(day, 'levelFails', session.levelId, 1);
      bumpMetric(day, 'levelPlayMs', session.levelId, Math.max(0, now - session.startedAt));
      const reply = { ok: true, levelId: session.levelId };
      session.result = reply;
      saveIdempotentReply(user, pathname, requestId, 200, reply);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/level/double') {
      const requestId = normalizeRequestId(body.requestId);
      if (!requestId) {
        sendJson(res, 400, { ok: false, code: 'REQUEST_ID_REQUIRED', error: 'requestId is required' });
        return;
      }
      const cached = getIdempotentReply(user, pathname, requestId);
      if (cached) {
        sendJson(res, cached.status, cached.payload);
        return;
      }
      const winTokenStr = typeof body.winToken === 'string' ? body.winToken.trim() : '';
      const adIntentId = typeof body.adIntentId === 'string' ? body.adIntentId.trim() : '';
      if (!adIntentId) {
        sendJson(res, 400, { ok: false, code: 'AD_PROOF_REQUIRED', error: 'verified ad proof is required' });
        return;
      }
      if (!winTokenStr) {
        sendJson(res, 400, { ok: false, code: 'WIN_TOKEN_REQUIRED', error: 'winToken is required' });
        return;
      }
      const wt = db.winTokens ? db.winTokens[winTokenStr] : null;
      if (!wt) {
        sendJson(res, 400, { ok: false, code: 'INVALID_WIN_TOKEN', error: 'invalid winToken' });
        return;
      }
      if (wt.openId !== auth.openId) {
        logRiskEvent('level_double_cross_user', auth.openId, {});
        sendJson(res, 403, { ok: false, code: 'WIN_TOKEN_FORBIDDEN', error: 'winToken belongs to another user' });
        return;
      }
      const intent = db.adIntents ? db.adIntents[adIntentId] : null;
      if (!intent) {
        sendJson(res, 400, { ok: false, code: 'AD_INTENT_INVALID', error: 'invalid ad intent' });
        return;
      }
      if (intent.openId !== auth.openId) {
        logRiskEvent('level_double_intent_cross_user', auth.openId, {});
        sendJson(res, 403, { ok: false, code: 'AD_INTENT_FORBIDDEN', error: 'ad intent belongs to another user' });
        return;
      }
      if (intent.placement !== 'win_double_coins' || intent.winToken !== winTokenStr) {
        logRiskEvent('level_double_intent_mismatch', auth.openId, { placement: intent.placement });
        sendJson(res, 400, { ok: false, code: 'AD_INTENT_MISMATCH', error: 'ad intent is not bound to this winToken' });
        return;
      }
      const now = Date.now();
      if (intent.status === 'pending') {
        if (now > intent.expiresAt) {
          sendJson(res, 400, { ok: false, code: 'AD_INTENT_EXPIRED', error: 'ad intent expired' });
          return;
        }
        if (wt.claimed || now > wt.expiresAt) {
          sendJson(res, 400, { ok: false, code: 'WIN_TOKEN_UNAVAILABLE', error: 'winToken is already used or expired' });
          return;
        }
        sendJson(res, 202, {
          ok: false,
          pending: true,
          code: 'AD_VERIFICATION_PENDING',
          error: 'ad reward verification is pending',
          retryAfterMs: AD_VERIFICATION_RETRY_MS,
        });
        return;
      }
      if (
        intent.status !== 'completed' ||
        !wt.claimed ||
        wt.adIntentId !== adIntentId
      ) {
        sendJson(res, 400, { ok: false, code: 'AD_INTENT_INVALID', error: 'ad intent was not completed for this winToken' });
        return;
      }
      const reply = {
        ok: true,
        bonusCoins: intent.grantedCoins || 0,
        alreadyGranted: true,
        user: sanitizeProfile(user),
      };
      saveIdempotentReply(user, pathname, requestId, 200, reply);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/tower/upgrade') {
      const requestId = normalizeRequestId(body.requestId);
      const cached = getIdempotentReply(user, pathname, requestId);
      if (cached) {
        sendJson(res, cached.status, cached.payload);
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
      saveIdempotentReply(user, pathname, requestId, 200, reply);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/skin/unlock') {
      const requestId = normalizeRequestId(body.requestId);
      const cached = getIdempotentReply(user, pathname, requestId);
      if (cached) {
        sendJson(res, cached.status, cached.payload);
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
      saveIdempotentReply(user, pathname, requestId, 200, reply);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/achievement/claim') {
      const requestId = normalizeRequestId(body.requestId);
      const cached = getIdempotentReply(user, pathname, requestId);
      if (cached) {
        sendJson(res, cached.status, cached.payload);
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
      saveIdempotentReply(user, pathname, requestId, 200, reply);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/checkin') {
      const requestId = normalizeRequestId(body.requestId);
      if (!requestId) {
        sendJson(res, 400, { ok: false, code: 'REQUEST_ID_REQUIRED', error: 'requestId is required' });
        return;
      }
      const cached = getIdempotentReply(user, pathname, requestId);
      if (cached) {
        sendJson(res, cached.status, cached.payload);
        return;
      }
      const today = getTodayStr();
      const withAd = Boolean(body.withAd);
      if (withAd) {
        const adIntentId = typeof body.adIntentId === 'string' ? body.adIntentId.trim() : '';
        if (!adIntentId) {
          sendJson(res, 400, { ok: false, code: 'AD_PROOF_REQUIRED', error: 'adIntentId from a verified ad callback is required' });
          return;
        }
        const intent = db.adIntents ? db.adIntents[adIntentId] : null;
        if (!intent || intent.openId !== auth.openId || intent.placement !== 'daily_checkin_3x') {
          logRiskEvent('checkin_ad_intent_invalid', auth.openId, {});
          sendJson(res, 400, { ok: false, code: 'AD_INTENT_INVALID', error: 'invalid ad intent' });
          return;
        }
        const now = Date.now();
        if (intent.status === 'pending') {
          if (now > intent.expiresAt) {
            sendJson(res, 400, { ok: false, code: 'AD_INTENT_EXPIRED', error: 'ad intent expired' });
            return;
          }
          sendJson(res, 202, {
            ok: false,
            pending: true,
            code: 'AD_VERIFICATION_PENDING',
            error: 'ad reward verification is pending',
            retryAfterMs: AD_VERIFICATION_RETRY_MS,
          });
          return;
        }
        if (
          intent.status !== 'completed' ||
          intent.rewardDay !== today ||
          user.lastAdCheckinDate !== today
        ) {
          sendJson(res, 400, { ok: false, code: 'AD_INTENT_INVALID', error: 'ad intent was not completed for today' });
          return;
        }
        // The SSV callback already credited the ad check-in (300 total, or a 200
        // top-up if the normal 100-coin check-in had been claimed first).
        const reply = {
          ok: true,
          coins: intent.totalCoins || 300,
          verifiedBySSV: true,
          streak: user.checkinStreak || 0,
          today,
          user: sanitizeProfile(user),
        };
        saveIdempotentReply(user, pathname, requestId, 200, reply);
        scheduleSave();
        sendJson(res, 200, reply);
        return;
      }

      if (user.lastCheckinDate === today) {
        const reply = { ok: false, alreadyClaimed: true, coins: 0, user: sanitizeProfile(user) };
        saveIdempotentReply(user, pathname, requestId, 200, reply);
        scheduleSave();
        sendJson(res, 200, reply);
        return;
      }
      const coins = 100;
      user.lastCheckinDate = today;
      user.checkinStreak = (user.checkinStreak || 0) + 1;
      user.coins += coins;
      user.updatedAt = Date.now();
      addLedger(user, 'daily_checkin', coins, { withAd: false, today });
      const reply = { ok: true, coins, streak: user.checkinStreak, today, user: sanitizeProfile(user) };
      saveIdempotentReply(user, pathname, requestId, 200, reply);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/endless/start') {
      const now = Date.now();
      pruneStaleState(now);
      if (!db.runs || typeof db.runs !== 'object') db.runs = {};
      const runKeys = Object.keys(db.runs);
      for (let i = 0; i < runKeys.length; i++) {
        const oldRun = db.runs[runKeys[i]];
        if (oldRun && oldRun.openId === auth.openId && oldRun.status === 'active') {
          oldRun.status = 'superseded';
          oldRun.supersededAt = now;
          oldRun.finishedAt = now;
        }
      }
      const runToken = crypto.randomBytes(16).toString('hex');
      const expiresAt = now + runTtlMs;
      db.runs[runToken] = {
        runToken,
        openId: auth.openId,
        status: 'active',
        createdAt: now,
        startedAt: now,
        expiresAt,
        lastWave: 0,
        lastWaveAt: now,
      };
      bumpMetric(getTodayStr(now), 'endlessStarts', 'all', 1);
      scheduleSave();
      sendJson(res, 200, { ok: true, runToken, startedAt: now, expiresAt });
      return;
    }

    if (pathname === '/api/endless/progress') {
      let requestId = '';
      if (body.requestId !== undefined) {
        requestId = normalizeRequestId(body.requestId);
        if (!requestId) {
          sendJson(res, 400, { ok: false, code: 'REQUEST_ID_INVALID', error: 'invalid requestId' });
          return;
        }
      }
      if (requestId) {
        const cached = getIdempotentReply(user, pathname, requestId);
        if (cached) {
          sendJson(res, cached.status, cached.payload);
          return;
        }
      }
      const now = Date.now();
      const runToken = typeof body.runToken === 'string' ? body.runToken.trim() : '';
      const run = runToken && db.runs ? db.runs[runToken] : null;
      if (!run) {
        sendJson(res, 400, { ok: false, code: 'ENDLESS_RUN_INVALID', error: 'invalid or expired runToken' });
        return;
      }
      if (run.openId !== auth.openId) {
        logRiskEvent('endless_progress_cross_user', auth.openId, {});
        sendJson(res, 403, { ok: false, code: 'ENDLESS_RUN_FORBIDDEN', error: 'runToken belongs to another user' });
        return;
      }
      if (run.status !== 'active' || now > run.expiresAt) {
        logRiskEvent('endless_progress_inactive', auth.openId, { status: run.status });
        sendJson(res, 400, { ok: false, code: 'ENDLESS_RUN_INVALID', error: 'run is no longer active' });
        return;
      }
      const wave = parseStrictInt(body.wave, 1, MAX_ENDLESS_WAVES);
      if (wave === null) {
        sendJson(res, 400, { ok: false, code: 'INVALID_WAVE', error: `wave must be a positive integer up to ${MAX_ENDLESS_WAVES}` });
        return;
      }
      const expectedWave = (run.lastWave || 0) + 1;
      if (wave !== expectedWave) {
        logRiskEvent('endless_wave_sequence', auth.openId, { expectedWave, wave });
        sendJson(res, 400, {
          ok: false,
          code: 'INVALID_WAVE_SEQUENCE',
          error: `wave must be ${expectedWave}`,
          expectedWave,
        });
        return;
      }
      const elapsed = now - (run.lastWaveAt || run.startedAt || run.createdAt || now);
      if (elapsed < endlessMinWaveMs) {
        const retryAfterMs = Math.max(1, Math.ceil(endlessMinWaveMs - elapsed));
        logRiskEvent('endless_too_fast', auth.openId, { wave, elapsedMs: elapsed });
        sendJson(res, 425, {
          ok: false,
          code: 'ENDLESS_TOO_FAST',
          error: 'wave submitted too quickly',
          retryAfterMs,
        });
        return;
      }
      run.lastWave = wave;
      run.lastWaveAt = now;
      const reply = { ok: true, wave, nextWaveAt: now + endlessMinWaveMs };
      if (requestId) saveIdempotentReply(user, pathname, requestId, 200, reply);
      scheduleSave();
      sendJson(res, 200, reply);
      return;
    }

    if (pathname === '/api/endless/finish') {
      const requestId = normalizeRequestId(body.requestId);
      if (!requestId) {
        sendJson(res, 400, { ok: false, code: 'REQUEST_ID_REQUIRED', error: 'requestId is required' });
        return;
      }
      const cached = getIdempotentReply(user, pathname, requestId);
      if (cached) {
        sendJson(res, cached.status, cached.payload);
        return;
      }
      const now = Date.now();
      const runToken = typeof body.runToken === 'string' ? body.runToken.trim() : '';
      const run = runToken && db.runs ? db.runs[runToken] : null;
      if (!run) {
        sendJson(res, 400, { ok: false, code: 'ENDLESS_RUN_INVALID', error: 'invalid or expired runToken' });
        return;
      }
      if (run.openId !== auth.openId) {
        logRiskEvent('endless_finish_cross_user', auth.openId, {});
        sendJson(res, 403, { ok: false, code: 'ENDLESS_RUN_FORBIDDEN', error: 'runToken belongs to another user' });
        return;
      }
      if (run.status === 'finished' && run.requestId === requestId && run.result) {
        sendJson(res, 200, Object.assign({}, run.result, { user: sanitizeProfile(user) }));
        return;
      }
      if (run.status !== 'active' || now > run.expiresAt) {
        logRiskEvent('endless_finish_replay', auth.openId, { status: run.status });
        sendJson(res, 400, { ok: false, code: 'ENDLESS_RUN_USED', error: 'run is already finished, superseded or expired' });
        return;
      }
      const waves = parseStrictInt(body.waves, 0, MAX_ENDLESS_WAVES);
      if (waves === null) {
        sendJson(res, 400, { ok: false, code: 'INVALID_WAVES', error: `waves must be an integer from 0 to ${MAX_ENDLESS_WAVES}` });
        return;
      }
      if (waves !== (run.lastWave || 0)) {
        logRiskEvent('endless_waves_mismatch', auth.openId, { reportedWaves: waves, serverWave: run.lastWave || 0 });
        sendJson(res, 400, {
          ok: false,
          code: 'ENDLESS_WAVES_MISMATCH',
          error: 'waves must match the last server-verified wave',
          serverWave: run.lastWave || 0,
        });
        return;
      }

      const oldWeeklyBest = user.weeklyEndlessBest || 0;
      const newWeeklyBest = Math.max(oldWeeklyBest, waves);
      const rawRewardCoins = Math.max(0, newWeeklyBest - oldWeeklyBest) * 25;
      const endlessDay = getTodayStr(now);
      const usedToday = user.endlessRewardDate === endlessDay
        ? Math.max(0, Number(user.endlessRewardCoinsToday) || 0)
        : 0;
      const rewardCoins = Math.min(rawRewardCoins, Math.max(0, endlessDailyRewardCap - usedToday));
      const deferredCoins = Math.max(0, rawRewardCoins - rewardCoins);
      user.endlessRewardDebt = Math.max(0, Math.floor(Number(user.endlessRewardDebt) || 0)) + deferredCoins;
      user.endlessRewardDate = endlessDay;
      user.endlessRewardCoinsToday = usedToday + rewardCoins;
      run.status = 'finished';
      run.finishedAt = now;
      run.waves = waves;
      run.requestId = requestId;
      run.result = { ok: true, waves, rewardCoins };
      user.weeklyEndlessBest = newWeeklyBest;
      user.endlessBest = Math.max(user.endlessBest || 0, waves);
      if (rewardCoins > 0) {
        // Only a new weekly height can contribute gameplay stats, preventing zero-reward replay farming.
        user.stats.obstacles = (user.stats.obstacles || 0) + clampInt(body.obstaclesCleared || 0, 0, 40);
        user.stats.mysteryBoxes = (user.stats.mysteryBoxes || 0) + clampInt(body.mysteryBoxesCleared || 0, 0, 12);
      }
      user.coins += rewardCoins;
      user.updatedAt = now;
      recomputeDerivedStats(user);
      addLedger(user, 'endless_finish', rewardCoins, { waves, rawRewardCoins });
      bumpMetric(endlessDay, 'endlessFinishes', 'all', 1);
      bumpMetric(endlessDay, 'endlessRewardCoins', 'all', rewardCoins);

      const reply = { ok: true, waves, rewardCoins, deferredCoins, user: sanitizeProfile(user) };
      saveIdempotentReply(user, pathname, requestId, 200, reply);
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
      const adEventDay = getTodayStr();
      bumpMetric(adEventDay, 'adEvents', `${placement}|${outcome}`, 1);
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
    try {
      flushSaveSync();
    } catch (e) {
      console.error('[CarrotTD] close flush error:', e && e.message ? e.message : e);
    }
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
  computeWxAdSignature,
  verifyWxAdSignature,
  decryptWxAdCallback,
  computeSsvSignature: computeWxAdSignature,
  verifySsvSignature: verifyWxAdSignature,
  decryptWxAdPayload: decryptWxAdCallback,
};
