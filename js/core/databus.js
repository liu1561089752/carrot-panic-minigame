import { LEVEL_CONFIGS } from '../config/levels';

const SAVE_KEY = 'carrot_td_save_v1';
const SAVE_BACKUP_KEY = 'carrot_td_save_backup_v1';
const SAVE_VERSION = 2;
const MAX_TOWER_TECH = 8;
const TOWER_KEYS = ['bottle', 'sun', 'lemon', 'windmill', 'tesla', 'rocket'];
const ALLOWED_SKINS = ['classic', 'cool', 'astronaut', 'rich'];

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
    coins: 320,
    muted: false,
    equippedSkin: 'classic',
    unlockedSkins: ['classic'],
    endlessBest: 0,
    weeklyEndlessBest: 0,
    lastCheckinDate: '',
    checkinStreak: 0,
    totalAdsWatched: 0,
    claimedAchievements: [],
    stats: { obstacles: 0, mysteryBoxes: 0, totalWins: 0 },
    towerTech: { bottle: 1, sun: 1, lemon: 1, windmill: 1, tesla: 1, rocket: 1 },
    levelStats: {},
  };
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

  return {
    version: SAVE_VERSION,
    openId: typeof raw.openId === 'string' && raw.openId ? raw.openId.slice(0, 64) : def.openId,
    nickname: typeof raw.nickname === 'string' && raw.nickname ? raw.nickname.slice(0, 20) : def.nickname,
    coins: clampNum(raw.coins, 0, 9999999, def.coins),
    muted: Boolean(raw.muted),
    equippedSkin,
    unlockedSkins,
    endlessBest: clampNum(raw.endlessBest, 0, 500, 0),
    weeklyEndlessBest: clampNum(raw.weeklyEndlessBest, 0, 500, clampNum(raw.endlessBest, 0, 500, 0)),
    lastCheckinDate: normalizeDateStr(raw.lastCheckinDate),
    checkinStreak: clampNum(raw.checkinStreak, 0, 9999, 0),
    totalAdsWatched: clampNum(raw.totalAdsWatched, 0, 999999, 0),
    claimedAchievements,
    stats: {
      obstacles: clampNum(rawStats.obstacles, 0, 9999999, 0),
      mysteryBoxes: clampNum(rawStats.mysteryBoxes, 0, 9999999, 0),
      totalWins: clampNum(rawStats.totalWins, 0, 9999999, 0),
    },
    towerTech: tech,
    levelStats: cleanLevelStats,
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

  applyServerProfile(user) {
    if (!user || typeof user !== 'object') return;
    if (user.openId && user.openId !== this.save.openId) {
      this.save.openId = user.openId;
    }
    if (typeof user.nickname === 'string' && user.nickname) {
      this.save.nickname = user.nickname;
    }
    if (typeof user.coins === 'number') {
      this.save.coins = clampNum(user.coins, 0, 9999999, this.save.coins);
    }
    if (typeof user.endlessBest === 'number') {
      this.save.endlessBest = Math.max(this.save.endlessBest || 0, clampNum(user.endlessBest, 0, 500, 0));
    }
    if (typeof user.weeklyEndlessBest === 'number') {
      this.save.weeklyEndlessBest = clampNum(user.weeklyEndlessBest, 0, 500, this.save.weeklyEndlessBest || 0);
    }
    if (user.lastCheckinDate) {
      this.save.lastCheckinDate = normalizeDateStr(user.lastCheckinDate);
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
    this.selectedLevelId = Math.max(this.selectedLevelId || 1, this.getHighestUnlockedLevel());
    this.persist();
  }

  mergeServerUser(user) {
    this.applyServerProfile(user);
  }

  canCheckinToday() {
    return normalizeDateStr(this.save.lastCheckinDate) !== todayStr();
  }

  recordCheckin(coins, streak) {
    if (!this.canCheckinToday()) return false;
    this.save.lastCheckinDate = todayStr();
    this.save.checkinStreak = streak || ((this.save.checkinStreak || 0) + 1);
    this.save.coins += coins;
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

  recordLevelWin(levelId, stars, goldenCarrot, allClear, rewardCoins) {
    const key = String(levelId);
    const prev = this.save.levelStats[key] || {
      cleared: false,
      stars: 0,
      goldenCarrot: false,
      allClear: false,
    };
    this.save.levelStats[key] = {
      cleared: true,
      stars: Math.max(prev.stars || 0, stars),
      goldenCarrot: Boolean(prev.goldenCarrot || goldenCarrot),
      allClear: Boolean(prev.allClear || allClear),
    };
    if (!this.save.stats) this.save.stats = { obstacles: 0, mysteryBoxes: 0, totalWins: 0 };
    this.save.stats.totalWins = (this.save.stats.totalWins || 0) + 1;
    this.save.coins += rewardCoins;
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

  claimAchievement(id, rewardCoins) {
    if (!this.save.claimedAchievements) this.save.claimedAchievements = [];
    if (this.save.claimedAchievements.indexOf(id) >= 0) return false;
    this.save.claimedAchievements.push(id);
    this.save.coins += rewardCoins;
    this.persist();
    return true;
  }

  getActiveBattleSkinId() {
    return this.trialSkinId || this.save.equippedSkin;
  }

  recordEndlessWave(waveNum) {
    if (waveNum > (this.save.endlessBest || 0)) {
      this.save.endlessBest = waveNum;
    }
    if (waveNum > (this.save.weeklyEndlessBest || 0)) {
      this.save.weeklyEndlessBest = waveNum;
    }
    this.persist();
  }

  addCoins(amount) {
    this.save.coins = Math.max(0, this.save.coins + amount);
    this.persist();
  }

  toggleMute() {
    this.save.muted = !this.save.muted;
    this.persist();
    return this.save.muted;
  }

  unlockOrEquipSkin(skinId, cost) {
    if (this.save.unlockedSkins.indexOf(skinId) >= 0) {
      this.save.equippedSkin = skinId;
      this.trialSkinId = null;
      this.persist();
      return true;
    }
    if (this.save.coins >= cost) {
      this.save.coins -= cost;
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

  upgradeTowerTech(towerId) {
    const lv = this.getTowerTechLevel(towerId);
    if (lv >= MAX_TOWER_TECH) return false;
    const cost = this.getTowerTechCost(towerId);
    if (this.save.coins < cost) return false;
    this.save.coins -= cost;
    if (!this.save.towerTech) {
      this.save.towerTech = { bottle: 1, sun: 1, lemon: 1, windmill: 1, tesla: 1, rocket: 1 };
    }
    this.save.towerTech[towerId] = lv + 1;
    this.persist();
    return true;
  }
}
