import { LEVEL_CONFIGS } from '../config/levels';

const SAVE_KEY = 'carrot_td_save_v1';
const SAVE_BACKUP_KEY = 'carrot_td_save_backup_v1';
const SAVE_VERSION = 3;
const MAX_TOWER_TECH = 8;
const TOWER_KEYS = ['bottle', 'sun', 'lemon', 'windmill', 'tesla', 'rocket'];
const ALLOWED_SKINS = ['classic', 'cool', 'astronaut', 'rich'];
const MAX_COINS = 9999999;

let instance = null;

function todayStr() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return `${d.getUTCFullYear()}-${m < 10 ? `0${m}` : m}-${day < 10 ? `0${day}` : day}`;
}

function normalizeDateStr(val) {
  if (typeof val !== 'string' || !val) return '';
  const m = val.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return '';
  const mm = Number(m[2]);
  const dd = Number(m[3]);
  return `${m[1]}-${mm < 10 ? `0${mm}` : mm}-${dd < 10 ? `0${dd}` : dd}`;
}

function clampNum(v, min, max, fallback) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function createDefaultSave() {
  const randId = `wx_local_${Math.random().toString(36).slice(2, 10)}`;
  return {
    version: SAVE_VERSION,
    openId: randId,
    nickname: '护苗小波波',
    // coins：服务端权威余额（仅由 applyServerProfile / 服务端确认结果写入）
    coins: 0,
    // offlineCoins：本地单机钱包（离线获得/消耗；不上传、不与服务端金币相加）
    offlineCoins: 320,
    offlineEarnedTotal: 0,
    createdAt: Date.now(),
    muted: false,
    equippedSkin: 'classic',
    unlockedSkins: ['classic'],
    endlessBest: 0,
    weeklyEndlessBest: 0,
    lastCheckinDate: '',
    checkinStreak: 0,
    totalAdsWatched: 0,
    claimedAchievements: [],
    adDaily: { date: '', rewarded: 0, interstitial: 0 },
    stats: { obstacles: 0, mysteryBoxes: 0, totalWins: 0 },
    towerTech: { bottle: 1, sun: 1, lemon: 1, windmill: 1, tesla: 1, rocket: 1 },
    levelStats: {},
    // 联网结算失败且尚未确认的结算请求（使用原 requestId 重试，服务端幂等）。
    pendingSettlements: [],
    // 已展示但尚未最终确认的 SSV 广告奖励，用于异步到账恢复。
    pendingAdIntents: [],
  };
}

function migrateAdDaily(raw) {
  const src = raw && raw.adDaily && typeof raw.adDaily === 'object' ? raw.adDaily : {};
  return {
    date: normalizeDateStr(src.date),
    rewarded: clampNum(src.rewarded, 0, 100000, 0),
    interstitial: clampNum(src.interstitial, 0, 100000, 0),
  };
}

function cleanPendingSettlement(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = raw.type === 'level' || raw.type === 'endless' ? raw.type : '';
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 80) : '';
  if (!type || !id) return null;
  const createdAt = clampNum(raw.createdAt, 0, Number.MAX_SAFE_INTEGER, 0);
  const expiresAt = clampNum(raw.expiresAt, 0, Number.MAX_SAFE_INTEGER, 0);
  if (type === 'level') {
    const levelId = clampNum(raw.levelId, 1, 24, 0);
    const levelToken = typeof raw.levelToken === 'string' ? raw.levelToken.trim().slice(0, 128) : '';
    if (!levelId || !levelToken) return null;
    return {
      type,
      id,
      levelId,
      levelToken,
      stars: clampNum(raw.stars, 1, 3, 1),
      goldenCarrot: Boolean(raw.goldenCarrot),
      allClear: Boolean(raw.allClear),
      obstaclesCleared: clampNum(raw.obstaclesCleared, 0, 30, 0),
      mysteryBoxesCleared: clampNum(raw.mysteryBoxesCleared, 0, 8, 0),
      createdAt,
      expiresAt,
    };
  }
  const runToken = typeof raw.runToken === 'string' ? raw.runToken.trim().slice(0, 128) : '';
  if (!runToken) return null;
  return {
    type,
    id,
    runToken,
    waves: clampNum(raw.waves, 0, 100000, 0),
    obstaclesCleared: clampNum(raw.obstaclesCleared, 0, 40, 0),
    mysteryBoxesCleared: clampNum(raw.mysteryBoxesCleared, 0, 12, 0),
    createdAt,
    expiresAt,
  };
}

function migratePendingSettlements(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const ids = new Set();
  for (let i = 0; i < raw.length; i++) {
    const item = cleanPendingSettlement(raw[i]);
    if (!item || ids.has(item.id)) continue;
    ids.add(item.id);
    out.push(item);
  }
  return out.slice(-20);
}

function cleanPendingAdIntent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const placement = raw.placement === 'daily_checkin_3x' || raw.placement === 'win_double_coins'
    ? raw.placement
    : '';
  const type = raw.type === 'checkin' || raw.type === 'double' ? raw.type : '';
  const intentId = typeof raw.intentId === 'string' ? raw.intentId.trim().slice(0, 80) : '';
  if (!placement || !type || !intentId) return null;
  if (placement === 'daily_checkin_3x' && type !== 'checkin') return null;
  if (placement === 'win_double_coins' && type !== 'double') return null;
  const winToken = typeof raw.winToken === 'string' ? raw.winToken.trim().slice(0, 128) : '';
  if (type === 'double' && !winToken) return null;
  return {
    type,
    placement,
    intentId,
    winToken,
    requestId: typeof raw.requestId === 'string' ? raw.requestId.trim().slice(0, 80) : '',
    createdAt: clampNum(raw.createdAt, 0, Number.MAX_SAFE_INTEGER, 0),
    expiresAt: clampNum(raw.expiresAt, 0, Number.MAX_SAFE_INTEGER, 0),
  };
}

function migratePendingAdIntents(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (let i = raw.length - 1; i >= 0; i--) {
    const item = cleanPendingAdIntent(raw[i]);
    if (!item || seen.has(item.intentId)) continue;
    seen.add(item.intentId);
    out.unshift(item);
  }
  return out.slice(-10);
}

export function migrateSave(raw) {
  const def = createDefaultSave();
  if (!raw || typeof raw !== 'object') return def;

  const tech = {};
  const rawTech = raw.towerTech && typeof raw.towerTech === 'object' ? raw.towerTech : {};
  for (let i = 0; i < TOWER_KEYS.length; i++) {
    const k = TOWER_KEYS[i];
    tech[k] = clampNum(rawTech[k], 1, MAX_TOWER_TECH, 1);
  }

  const rawSkins = Array.isArray(raw.unlockedSkins) ? raw.unlockedSkins : ['classic'];
  const unlockedSkins = ['classic'];
  for (let i = 0; i < rawSkins.length; i++) {
    const sk = rawSkins[i];
    if (ALLOWED_SKINS.indexOf(sk) >= 0 && unlockedSkins.indexOf(sk) < 0) {
      unlockedSkins.push(sk);
    }
  }
  const equippedSkin = unlockedSkins.indexOf(raw.equippedSkin) >= 0 ? raw.equippedSkin : 'classic';

  const cleanLevelStats = {};
  const rawLevels = raw.levelStats && typeof raw.levelStats === 'object' ? raw.levelStats : {};
  const lvKeys = Object.keys(rawLevels);
  for (let i = 0; i < lvKeys.length; i++) {
    const k = lvKeys[i];
    const idNum = Number(k);
    if (!Number.isFinite(idNum) || idNum < 1 || idNum > LEVEL_CONFIGS.length) continue;
    const item = rawLevels[k];
    if (!item || typeof item !== 'object') continue;
    cleanLevelStats[String(Math.floor(idNum))] = {
      cleared: Boolean(item.cleared),
      stars: clampNum(item.stars, 0, 3, 0),
      goldenCarrot: Boolean(item.goldenCarrot),
      allClear: Boolean(item.allClear),
    };
  }

  const rawStats = raw.stats && typeof raw.stats === 'object' ? raw.stats : {};
  const rawClaims = Array.isArray(raw.claimedAchievements) ? raw.claimedAchievements : [];
  const claimedAchievements = [];
  for (let i = 0; i < rawClaims.length; i++) {
    if (typeof rawClaims[i] === 'string' && claimedAchievements.indexOf(rawClaims[i]) < 0) {
      claimedAchievements.push(rawClaims[i]);
    }
  }

  // 金币迁移：
  // - 旧存档没有 offlineCoins 字段：历史本地金币整体迁入离线钱包，服务端余额 coins 归零，
  //   下一次联机登录由服务端 profile 重新填充（离线钱包不会被覆盖、也不会上传）。
  // - 新存档：coins 与 offlineCoins 各自独立保留。
  const hasOfflineWallet = typeof raw.offlineCoins === 'number' && Number.isFinite(raw.offlineCoins);
  const legacyCoins = clampNum(raw.coins, 0, MAX_COINS, hasOfflineWallet ? 0 : def.offlineCoins);
  const offlineCoins = hasOfflineWallet ? clampNum(raw.offlineCoins, 0, MAX_COINS, 0) : legacyCoins;
  const coins = hasOfflineWallet ? legacyCoins : 0;
  const offlineEarnedTotal = clampNum(
    raw.offlineEarnedTotal,
    0,
    MAX_COINS,
    hasOfflineWallet ? 0 : offlineCoins
  );

  return {
    version: SAVE_VERSION,
    openId: typeof raw.openId === 'string' && raw.openId ? raw.openId.slice(0, 64) : def.openId,
    nickname: typeof raw.nickname === 'string' && raw.nickname ? raw.nickname.slice(0, 20) : def.nickname,
    coins,
    offlineCoins,
    offlineEarnedTotal,
    // 老存档没有该字段时记 0（视为老玩家），仅新建存档进入新用户保护期。
    createdAt: clampNum(raw.createdAt, 0, Number.MAX_SAFE_INTEGER, 0),
    muted: Boolean(raw.muted),
    equippedSkin,
    unlockedSkins,
    endlessBest: clampNum(raw.endlessBest, 0, 500, 0),
    weeklyEndlessBest: clampNum(raw.weeklyEndlessBest, 0, 500, clampNum(raw.endlessBest, 0, 500, 0)),
    lastCheckinDate: normalizeDateStr(raw.lastCheckinDate),
    checkinStreak: clampNum(raw.checkinStreak, 0, 9999, 0),
    totalAdsWatched: clampNum(raw.totalAdsWatched, 0, 999999, 0),
    claimedAchievements,
    adDaily: migrateAdDaily(raw),
    stats: {
      obstacles: clampNum(rawStats.obstacles, 0, 9999999, 0),
      mysteryBoxes: clampNum(rawStats.mysteryBoxes, 0, 9999999, 0),
      totalWins: clampNum(rawStats.totalWins, 0, 9999999, 0),
    },
    towerTech: tech,
    levelStats: cleanLevelStats,
    pendingSettlements: migratePendingSettlements(raw.pendingSettlements),
    pendingAdIntents: migratePendingAdIntents(raw.pendingAdIntents),
  };
}

export default class DataBus {
  constructor() {
    if (instance) return instance;
    instance = this;

    this.save = this.loadSave();
    this.selectedLevelId = this.getHighestUnlockedLevel();
    this.trialSkinId = null;
    this.pendingStartSupply = false;
  }

  getDefaultSave() {
    return createDefaultSave();
  }

  loadSave() {
    try {
      const raw = wx.getStorageSync(SAVE_KEY);
      if (raw && typeof raw === 'object') {
        const migrated = migrateSave(raw);
        if (raw.version !== SAVE_VERSION) {
          try {
            wx.setStorageSync(SAVE_BACKUP_KEY, raw);
            wx.setStorageSync(SAVE_KEY, migrated);
          } catch (e) {
            // ignore backup write failures
          }
        }
        return migrated;
      }
    } catch (e) {
      // ignore storage errors
    }
    const created = createDefaultSave();
    try {
      wx.setStorageSync(SAVE_KEY, created);
    } catch (e) {
      // ignore
    }
    return created;
  }

  persist() {
    try {
      wx.setStorageSync(SAVE_KEY, this.save);
    } catch (e) {
      // ignore storage errors
    }
  }

  /** 服务端 profile 是联机余额的权威来源；离线钱包 offlineCoins 永不在这里被覆盖/合并。 */
  applyServerProfile(user) {
    if (!user || typeof user !== 'object') return;
    if (user.openId && user.openId !== this.save.openId) {
      this.save.openId = user.openId;
    }
    if (typeof user.nickname === 'string' && user.nickname) {
      this.save.nickname = user.nickname;
    }
    if (typeof user.coins === 'number') {
      this.save.coins = clampNum(user.coins, 0, MAX_COINS, this.save.coins);
    }
    if (typeof user.endlessBest === 'number') {
      this.save.endlessBest = Math.max(this.save.endlessBest || 0, clampNum(user.endlessBest, 0, 500, 0));
    }
    if (typeof user.weeklyEndlessBest === 'number') {
      this.save.weeklyEndlessBest = clampNum(user.weeklyEndlessBest, 0, 500, this.save.weeklyEndlessBest || 0);
    }
    if (Object.prototype.hasOwnProperty.call(user, 'lastCheckinDate')) {
      // 服务端字段（包括空字符串）是联机签到权威值；避免把离线签到日期误当成今日已领。
      this.save.lastCheckinDate = normalizeDateStr(user.lastCheckinDate) || '';
    }
    if (typeof user.checkinStreak === 'number') {
      this.save.checkinStreak = clampNum(user.checkinStreak, 0, 9999, this.save.checkinStreak);
    }
    if (user.towerTech && typeof user.towerTech === 'object') {
      if (!this.save.towerTech) {
        this.save.towerTech = { bottle: 1, sun: 1, lemon: 1, windmill: 1, tesla: 1, rocket: 1 };
      }
      for (let i = 0; i < TOWER_KEYS.length; i++) {
        const k = TOWER_KEYS[i];
        this.save.towerTech[k] = clampNum(user.towerTech[k], 1, MAX_TOWER_TECH, this.save.towerTech[k] || 1);
      }
    }
    if (Array.isArray(user.unlockedSkins)) {
      const nextSkins = ['classic'];
      for (let i = 0; i < user.unlockedSkins.length; i++) {
        const sk = user.unlockedSkins[i];
        if (ALLOWED_SKINS.indexOf(sk) >= 0 && nextSkins.indexOf(sk) < 0) {
          nextSkins.push(sk);
        }
      }
      this.save.unlockedSkins = nextSkins;
    }
    if (user.skin && this.save.unlockedSkins.indexOf(user.skin) >= 0) {
      this.save.equippedSkin = user.skin;
    }
    if (user.levelStats && typeof user.levelStats === 'object') {
      const srvKeys = Object.keys(user.levelStats);
      for (let i = 0; i < srvKeys.length; i++) {
        const k = srvKeys[i];
        const sRec = user.levelStats[k];
        if (!sRec) continue;
        const lRec = this.save.levelStats[k] || { cleared: false, stars: 0, goldenCarrot: false, allClear: false };
        this.save.levelStats[k] = {
          cleared: Boolean(lRec.cleared || sRec.cleared),
          stars: Math.max(lRec.stars || 0, clampNum(sRec.stars, 0, 3, 0)),
          goldenCarrot: Boolean(lRec.goldenCarrot || sRec.goldenCarrot),
          allClear: Boolean(lRec.allClear || sRec.allClear),
        };
      }
    }
    if (Array.isArray(user.claimedAchievements)) {
      this.save.claimedAchievements = user.claimedAchievements.slice();
    }
    if (user.stats && typeof user.stats === 'object') {
      this.save.stats = {
        obstacles: Math.max((this.save.stats && this.save.stats.obstacles) || 0, clampNum(user.stats.obstacles, 0, 9999999, 0)),
        mysteryBoxes: Math.max((this.save.stats && this.save.stats.mysteryBoxes) || 0, clampNum(user.stats.mysteryBoxes, 0, 9999999, 0)),
        totalWins: Math.max((this.save.stats && this.save.stats.totalWins) || 0, clampNum(user.stats.totalWins, 0, 9999999, 0)),
      };
    }
    // 防御：任何情况下 offlineCoins 都保持独立数值，不被服务端金币覆盖或清零
    if (typeof this.save.offlineCoins !== 'number' || !Number.isFinite(this.save.offlineCoins)) {
      this.save.offlineCoins = 0;
    }
    this.selectedLevelId = Math.max(this.selectedLevelId || 1, this.getHighestUnlockedLevel());
    this.persist();
  }

  mergeServerUser(user) {
    this.applyServerProfile(user);
  }

  // ---------------------------------------------------------------------------
  // 钱包：coins = 服务端权威余额；offlineCoins = 离线单机钱包（不上传、不合并）
  // ---------------------------------------------------------------------------

  getServerCoins() {
    return clampNum(this.save.coins, 0, MAX_COINS, 0);
  }

  getOfflineCoins() {
    return clampNum(this.save.offlineCoins, 0, MAX_COINS, 0);
  }

  /** 当前可花费余额：在线会话用服务端余额；离线/未登录用离线钱包。 */
  getCoins(onlineMode) {
    return onlineMode ? this.getServerCoins() : this.getOfflineCoins();
  }

  /** 离线钱包加币（只影响本地单机钱包，永不上传服务端）。 */
  addOfflineCoins(amount, reason) {
    const delta = Math.max(0, Math.floor(Number(amount) || 0));
    if (delta <= 0) return 0;
    const cur = this.getOfflineCoins();
    const next = Math.min(MAX_COINS, cur + delta);
    const applied = next - cur;
    this.save.offlineCoins = next;
    this.save.offlineEarnedTotal = Math.min(MAX_COINS, (this.save.offlineEarnedTotal || 0) + applied);
    if (reason) this.save.lastOfflineEarnReason = String(reason).slice(0, 32);
    this.persist();
    return applied;
  }

  spendOfflineCoins(amount) {
    const cost = Math.max(0, Math.floor(Number(amount) || 0));
    if (this.getOfflineCoins() < cost) return false;
    this.save.offlineCoins = this.getOfflineCoins() - cost;
    this.persist();
    return true;
  }

  /** 兼容旧调用：本地加币一律进离线钱包，绝不改动服务端权威余额 coins。 */
  addCoins(amount) {
    return this.addOfflineCoins(amount, 'local_add');
  }

  // ---------------------------------------------------------------------------
  // 每日广告计数（客户端频控，按本地日期滚动）
  // ---------------------------------------------------------------------------

  ensureAdDaily() {
    const today = todayStr();
    const cur = this.save.adDaily;
    if (!cur || typeof cur !== 'object' || cur.date !== today) {
      this.save.adDaily = { date: today, rewarded: 0, interstitial: 0 };
    }
    return this.save.adDaily;
  }

  getAdDailyCount(kind) {
    const day = this.ensureAdDaily();
    const key = kind === 'interstitial' ? 'interstitial' : 'rewarded';
    return clampNum(day[key], 0, 100000, 0);
  }

  bumpAdDailyCount(kind) {
    const day = this.ensureAdDaily();
    const key = kind === 'interstitial' ? 'interstitial' : 'rewarded';
    day[key] = clampNum(day[key], 0, 100000, 0) + 1;
    this.persist();
    return day[key];
  }

  // ---------------------------------------------------------------------------
  // 签到 / 关卡 / 成就 / 商店
  // ---------------------------------------------------------------------------

  canCheckinToday() {
    return normalizeDateStr(this.save.lastCheckinDate) !== todayStr();
  }

  /** 离线单机签到：签到奖励进入离线钱包（在线签到结果由服务端 profile 写入）。 */
  recordCheckin(coins, streak) {
    if (!this.canCheckinToday()) return false;
    const reward = Math.max(0, Math.floor(Number(coins) || 0));
    this.save.lastCheckinDate = todayStr();
    this.save.checkinStreak = streak || ((this.save.checkinStreak || 0) + 1);
    this.addOfflineCoins(reward, 'offline_checkin');
    this.persist();
    return true;
  }

  getTotalStars() {
    let total = 0;
    const keys = Object.keys(this.save.levelStats);
    for (let i = 0; i < keys.length; i++) {
      total += (this.save.levelStats[keys[i]].stars || 0);
    }
    return total;
  }

  getTotalGoldenCarrots() {
    let total = 0;
    const keys = Object.keys(this.save.levelStats);
    for (let i = 0; i < keys.length; i++) {
      if (this.save.levelStats[keys[i]].goldenCarrot) {
        total += 1;
      }
    }
    return total;
  }

  computeLeaderboardScore(tab) {
    if (tab === 'weekly') {
      return (this.save.weeklyEndlessBest || 0) * 500;
    }
    if (tab === 'permanent') {
      return this.getTotalStars() * 300 + this.getTotalGoldenCarrots() * 600;
    }
    return this.getTotalStars() * 300 + this.getTotalGoldenCarrots() * 600 + (this.save.weeklyEndlessBest || this.save.endlessBest || 0) * 500;
  }

  isLevelUnlocked(levelId) {
    if (levelId <= 1) return true;
    const prev = this.save.levelStats[String(levelId - 1)];
    return Boolean(prev && prev.cleared);
  }

  getHighestUnlockedLevel() {
    let highest = 1;
    const total = LEVEL_CONFIGS.length;
    for (let id = 2; id <= total; id++) {
      if (this.isLevelUnlocked(id)) highest = id;
    }
    return highest;
  }

  /**
   * 记录关卡胜利。
   * options.source:
   * - 'offline'（默认）：单机结算，rewardCoins 进入离线钱包；
   * - 'server'：服务端已确认结算，只记录进度/统计，余额由服务端 profile 权威更新；
   * - 'server-failed'：联机结算未成功，只记录本地进度，不发任何金币。
   */
  recordLevelWin(levelId, stars, goldenCarrot, allClear, rewardCoins, options) {
    const source = (options && options.source) || 'offline';
    const key = String(levelId);
    const prev = this.save.levelStats[key] || {
      cleared: false,
      stars: 0,
      goldenCarrot: false,
      allClear: false,
    };
    this.save.levelStats[key] = {
      cleared: true,
      stars: Math.max(prev.stars || 0, clampNum(stars, 0, 3, 0)),
      goldenCarrot: Boolean(prev.goldenCarrot || goldenCarrot),
      allClear: Boolean(prev.allClear || allClear),
    };
    if (!this.save.stats) this.save.stats = { obstacles: 0, mysteryBoxes: 0, totalWins: 0 };
    this.save.stats.totalWins = (this.save.stats.totalWins || 0) + 1;
    if (source === 'offline') {
      this.addOfflineCoins(rewardCoins, 'offline_level');
    }
    this.persist();
  }

  recordObstacleCleared(isMysteryBox) {
    if (!this.save.stats) this.save.stats = { obstacles: 0, mysteryBoxes: 0, totalWins: 0 };
    this.save.stats.obstacles = (this.save.stats.obstacles || 0) + 1;
    if (isMysteryBox) {
      this.save.stats.mysteryBoxes = (this.save.stats.mysteryBoxes || 0) + 1;
    }
    this.persist();
  }

  /** 离线单机领取成就：奖励进入离线钱包；在线领取由服务端 claim 后 applyServerProfile 写入。 */
  claimAchievement(id, rewardCoins) {
    if (!this.save.claimedAchievements) this.save.claimedAchievements = [];
    if (this.save.claimedAchievements.indexOf(id) >= 0) return false;
    this.save.claimedAchievements.push(id);
    this.addOfflineCoins(rewardCoins, 'offline_achievement');
    this.persist();
    return true;
  }

  getActiveBattleSkinId() {
    return this.trialSkinId || this.save.equippedSkin;
  }

  recordEndlessWave(waveNum) {
    const w = clampNum(waveNum, 0, 999999, 0);
    if (w > (this.save.endlessBest || 0)) {
      this.save.endlessBest = w;
    }
    if (w > (this.save.weeklyEndlessBest || 0)) {
      this.save.weeklyEndlessBest = w;
    }
    this.persist();
  }

  /** 离线/弱网期间未能确认的结算：保存原始 requestId，联网后由网络层幂等重试。 */
  addPendingSettlement(op) {
    const item = cleanPendingSettlement(op);
    if (!item) return false;
    if (!Array.isArray(this.save.pendingSettlements)) this.save.pendingSettlements = [];
    let replaced = false;
    for (let i = 0; i < this.save.pendingSettlements.length; i++) {
      if (this.save.pendingSettlements[i] && this.save.pendingSettlements[i].id === item.id) {
        this.save.pendingSettlements[i] = item;
        replaced = true;
        break;
      }
    }
    if (!replaced) this.save.pendingSettlements.push(item);
    if (this.save.pendingSettlements.length > 20) {
      this.save.pendingSettlements = this.save.pendingSettlements.slice(-20);
    }
    this.persist();
    return true;
  }

  removePendingSettlement(id) {
    if (!id || !Array.isArray(this.save.pendingSettlements)) return false;
    const next = this.save.pendingSettlements.filter((item) => item && item.id !== id);
    if (next.length === this.save.pendingSettlements.length) return false;
    this.save.pendingSettlements = next;
    this.persist();
    return true;
  }

  getPendingSettlements() {
    return Array.isArray(this.save.pendingSettlements) ? this.save.pendingSettlements.slice() : [];
  }

  /** 记录已展示但尚未确认到账的 SSV 广告 intent，供冷启动/回前台/网络恢复时对账。 */
  addPendingAdIntent(op) {
    const item = cleanPendingAdIntent(op);
    if (!item) return false;
    if (!Array.isArray(this.save.pendingAdIntents)) this.save.pendingAdIntents = [];
    let replaced = false;
    for (let i = 0; i < this.save.pendingAdIntents.length; i++) {
      if (this.save.pendingAdIntents[i] && this.save.pendingAdIntents[i].intentId === item.intentId) {
        this.save.pendingAdIntents[i] = item;
        replaced = true;
        break;
      }
    }
    if (!replaced) this.save.pendingAdIntents.push(item);
    if (this.save.pendingAdIntents.length > 10) {
      this.save.pendingAdIntents = this.save.pendingAdIntents.slice(-10);
    }
    this.persist();
    return true;
  }

  updatePendingAdIntent(intentId, patch) {
    if (!intentId || !patch || typeof patch !== 'object') return false;
    if (!Array.isArray(this.save.pendingAdIntents)) return false;
    for (let i = 0; i < this.save.pendingAdIntents.length; i++) {
      const cur = this.save.pendingAdIntents[i];
      if (!cur || cur.intentId !== intentId) continue;
      const next = cleanPendingAdIntent(Object.assign({}, cur, patch, { intentId }));
      if (!next) return false;
      this.save.pendingAdIntents[i] = next;
      this.persist();
      return true;
    }
    return false;
  }

  removePendingAdIntent(intentId) {
    if (!intentId || !Array.isArray(this.save.pendingAdIntents)) return false;
    const next = this.save.pendingAdIntents.filter((item) => item && item.intentId !== intentId);
    if (next.length === this.save.pendingAdIntents.length) return false;
    this.save.pendingAdIntents = next;
    this.persist();
    return true;
  }

  getPendingAdIntents() {
    return Array.isArray(this.save.pendingAdIntents) ? this.save.pendingAdIntents.slice() : [];
  }

  getPendingAdIntent(placement) {
    if (!Array.isArray(this.save.pendingAdIntents)) return null;
    for (let i = this.save.pendingAdIntents.length - 1; i >= 0; i--) {
      const item = this.save.pendingAdIntents[i];
      if (item && (!placement || item.placement === placement)) return item;
    }
    return null;
  }

  toggleMute() {
    this.save.muted = !this.save.muted;
    this.persist();
    return this.save.muted;
  }

  /** 离线钱包购买/穿戴皮肤（在线购买走 network.unlockOrEquipSkin 并由服务端扣费）。 */
  unlockOrEquipSkin(skinId, cost) {
    if (this.save.unlockedSkins.indexOf(skinId) >= 0) {
      this.save.equippedSkin = skinId;
      this.trialSkinId = null;
      this.persist();
      return true;
    }
    const price = Math.max(0, Math.floor(Number(cost) || 0));
    if (this.getOfflineCoins() >= price) {
      this.save.offlineCoins = this.getOfflineCoins() - price;
      this.save.unlockedSkins.push(skinId);
      this.save.equippedSkin = skinId;
      this.trialSkinId = null;
      this.persist();
      return true;
    }
    return false;
  }

  getTowerTechLevel(towerId) {
    return (this.save.towerTech && this.save.towerTech[towerId]) || 1;
  }

  getMaxTowerTechLevel() {
    return MAX_TOWER_TECH;
  }

  getTowerTechCost(towerId) {
    const lv = this.getTowerTechLevel(towerId);
    if (lv >= MAX_TOWER_TECH) return 0;
    if (lv <= 4) return lv * 120;
    return 600 + (lv - 5) * 250;
  }

  /** 离线钱包升级炮塔科研（在线升级走 network.upgradeTowerTech 并由服务端扣费）。 */
  upgradeTowerTech(towerId) {
    const lv = this.getTowerTechLevel(towerId);
    if (lv >= MAX_TOWER_TECH) return false;
    const cost = this.getTowerTechCost(towerId);
    if (this.getOfflineCoins() < cost) return false;
    this.save.offlineCoins = this.getOfflineCoins() - cost;
    if (!this.save.towerTech) {
      this.save.towerTech = { bottle: 1, sun: 1, lemon: 1, windmill: 1, tesla: 1, rocket: 1 };
    }
    this.save.towerTech[towerId] = lv + 1;
    this.persist();
    return true;
  }
}
