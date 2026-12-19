import { LEVEL_CONFIGS } from '../config/levels';

const SAVE_KEY = 'carrot_td_save_v1';
const SAVE_VERSION = 2;
const MAX_TOWER_TECH = 8;

let instance = null;

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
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
      lastCheckinDate: '',
      checkinStreak: 0,
      totalAdsWatched: 0,
      claimedAchievements: [],
      stats: { obstacles: 0, mysteryBoxes: 0, totalWins: 0 },
      towerTech: { bottle: 1, sun: 1, lemon: 1, windmill: 1, tesla: 1, rocket: 1 },
      levelStats: {},
    };
  }

  loadSave() {
    try {
      const raw = wx.getStorageSync(SAVE_KEY);
      if (raw && typeof raw === 'object') {
        const def = this.getDefaultSave();
        const migrated = {
          version: SAVE_VERSION,
          openId: raw.openId || def.openId,
          nickname: raw.nickname || def.nickname,
          coins: typeof raw.coins === 'number' ? raw.coins : def.coins,
          muted: Boolean(raw.muted),
          equippedSkin: raw.equippedSkin || 'classic',
          unlockedSkins: Array.isArray(raw.unlockedSkins) ? raw.unlockedSkins : ['classic'],
          endlessBest: typeof raw.endlessBest === 'number' ? raw.endlessBest : 0,
          lastCheckinDate: raw.lastCheckinDate || '',
          checkinStreak: typeof raw.checkinStreak === 'number' ? raw.checkinStreak : 0,
          totalAdsWatched: typeof raw.totalAdsWatched === 'number' ? raw.totalAdsWatched : 0,
          claimedAchievements: Array.isArray(raw.claimedAchievements) ? raw.claimedAchievements : [],
          stats: Object.assign({ obstacles: 0, mysteryBoxes: 0, totalWins: 0 }, raw.stats || {}),
          towerTech: Object.assign(
            { bottle: 1, sun: 1, lemon: 1, windmill: 1, tesla: 1, rocket: 1 },
            raw.towerTech || {}
          ),
          levelStats: raw.levelStats || {},
        };
        return migrated;
      }
    } catch (e) {
      // ignore storage errors
    }
    const created = this.getDefaultSave();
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

  mergeServerUser(user) {
    if (!user) return;
    if (user.openId && user.openId !== this.save.openId) {
      this.save.openId = user.openId;
    }
    if (typeof user.endlessBest === 'number') {
      this.save.endlessBest = Math.max(this.save.endlessBest || 0, user.endlessBest);
    }
    if (user.lastCheckinDate && user.lastCheckinDate === todayStr()) {
      this.save.lastCheckinDate = user.lastCheckinDate;
    }
    if (typeof user.checkinStreak === 'number') {
      this.save.checkinStreak = Math.max(this.save.checkinStreak || 0, user.checkinStreak);
    }
    if (user.towerTech && typeof user.towerTech === 'object') {
      if (!this.save.towerTech) {
        this.save.towerTech = { bottle: 1, sun: 1, lemon: 1, windmill: 1, tesla: 1, rocket: 1 };
      }
      const keys = Object.keys(this.save.towerTech);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const sv = Number(user.towerTech[k]) || 1;
        this.save.towerTech[k] = Math.max(this.save.towerTech[k] || 1, Math.min(MAX_TOWER_TECH, sv));
      }
    }
    if (Array.isArray(user.unlockedSkins)) {
      for (let i = 0; i < user.unlockedSkins.length; i++) {
        const sk = user.unlockedSkins[i];
        if (this.save.unlockedSkins.indexOf(sk) < 0) {
          this.save.unlockedSkins.push(sk);
        }
      }
    }
    this.persist();
  }

  canCheckinToday() {
    return this.save.lastCheckinDate !== todayStr();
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

  computeLeaderboardScore() {
    return this.getTotalStars() * 300 + this.getTotalGoldenCarrots() * 600 + (this.save.endlessBest || 0) * 500;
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
      this.persist();
    }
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
