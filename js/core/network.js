import { SERVER_BASE_URL, DEFAULT_AD_POLICY } from '../config/ads';

let instance = null;

const LOCAL_SEED_LEADERBOARD = [
  { rank: 1, playerId: 'seed_1', isSeed: true, nickname: '萝卜队长(示例)', skin: 'rich', stars: 68, goldenCarrots: 21, endlessBest: 32, weeklyEndlessBest: 32, score: 16000 },
  { rank: 2, playerId: 'seed_2', isSeed: true, nickname: '摸鱼阿波(示例)', skin: 'cool', stars: 54, goldenCarrots: 16, endlessBest: 24, weeklyEndlessBest: 24, score: 12000 },
  { rank: 3, playerId: 'seed_3', isSeed: true, nickname: '宇航脆波(示例)', skin: 'astronaut', stars: 39, goldenCarrots: 11, endlessBest: 17, weeklyEndlessBest: 17, score: 8500 },
  { rank: 4, playerId: 'seed_4', isSeed: true, nickname: '拆迁办(示例)', skin: 'classic', stars: 21, goldenCarrots: 6, endlessBest: 12, weeklyEndlessBest: 12, score: 6000 },
];

export default class NetworkClient {
  constructor() {
    if (instance) return instance;
    instance = this;

    this.online = false;
    this.authState = 'initializing'; // initializing | authenticated | guest | offline | failed
    this.sessionToken = '';
    this.lastWinToken = '';
    this.leaderboardTab = 'weekly';
    this.remotePolicy = Object.assign({}, DEFAULT_AD_POLICY);
    this.notice = '24关全4章已上线！周赛无尽冲榜火热开启~';
    this.weeklyBuff = { id: 'endless_overclock', title: '本周词缀: 全塔攻速+15% / 开局+80G', fireRateMult: 1.15, bonusGold: 80 };
    this.leaderboard = LOCAL_SEED_LEADERBOARD.slice();
    this.myRank = null;
  }

  makeRequestId(prefix) {
    return `${prefix || 'req'}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  request(method, path, data) {
    return new Promise((resolve) => {
      if (typeof wx === 'undefined' || !wx.request) {
        this.online = false;
        resolve({ ok: false, offline: true });
        return;
      }
      const headers = { 'Content-Type': 'application/json' };
      if (this.sessionToken) {
        headers.Authorization = `Bearer ${this.sessionToken}`;
      }
      wx.request({
        url: `${SERVER_BASE_URL}${path}`,
        method,
        data: data || undefined,
        timeout: 2400,
        header: headers,
        success: (res) => {
          if (res && res.statusCode >= 200 && res.statusCode < 300 && res.data) {
            this.online = true;
            resolve(res.data);
          } else {
            resolve({
              ok: false,
              statusCode: res ? res.statusCode : 0,
              error: res && res.data ? res.data.error : 'request failed',
            });
          }
        },
        fail: () => {
          this.online = false;
          resolve({ ok: false, offline: true });
        },
      });
    });
  }

  getWxLoginCode() {
    return new Promise((resolve) => {
      if (typeof wx === 'undefined' || !wx.login) {
        resolve('');
        return;
      }
      wx.login({
        success: (res) => resolve((res && res.code) ? res.code : ''),
        fail: () => resolve(''),
      });
    });
  }

  initSession(databus) {
    this.authState = 'initializing';
    return this.request('GET', '/api/config').then((cfgRes) => {
      if (cfgRes && cfgRes.ok) {
        if (cfgRes.adPolicy) {
          this.remotePolicy = Object.assign({}, DEFAULT_AD_POLICY, cfgRes.adPolicy);
        }
        if (cfgRes.notice) this.notice = cfgRes.notice;
        if (cfgRes.weeklyBuff) this.weeklyBuff = cfgRes.weeklyBuff;
      }
      return this.getWxLoginCode();
    }).then((code) => this.request('POST', '/api/login', {
      code,
      openId: databus.save.openId,
      nickname: databus.save.nickname,
    })).then((loginRes) => {
      if (loginRes && loginRes.ok && loginRes.user) {
        if (loginRes.token) this.sessionToken = loginRes.token;
        this.authState = loginRes.verified ? 'authenticated' : 'guest';
        databus.applyServerProfile(loginRes.user);
        return true;
      }
      this.authState = (loginRes && loginRes.offline) ? 'offline' : 'failed';
      return false;
    }).catch(() => {
      this.authState = 'offline';
      return false;
    });
  }

  refreshProfile(databus) {
    if (!this.sessionToken) return Promise.resolve({ ok: false, offline: true });
    return this.request('GET', '/api/profile').then((res) => {
      if (res && res.ok && res.user) {
        databus.applyServerProfile(res.user);
      }
      return res;
    });
  }

  startEndlessRun(databus) {
    if (!this.online || !this.sessionToken) return Promise.resolve('');
    return this.request('POST', '/api/endless/start', {
      openId: databus.save.openId,
    }).then((res) => (res && res.ok && res.runToken ? res.runToken : '')).catch(() => '');
  }

  completeLevel(databus, payload) {
    this.lastWinToken = '';
    if (!this.online || !this.sessionToken) return Promise.resolve({ ok: false, offline: true });
    return this.request('POST', '/api/level/complete', {
      levelId: payload.levelId,
      stars: payload.stars,
      goldenCarrot: Boolean(payload.goldenCarrot),
      allClear: Boolean(payload.allClear),
      obstaclesCleared: payload.obstaclesCleared || 0,
      mysteryBoxesCleared: payload.mysteryBoxesCleared || 0,
      requestId: payload.requestId || this.makeRequestId('lvl'),
    }).then((res) => {
      if (res && res.ok && res.user) {
        if (res.winToken) this.lastWinToken = res.winToken;
        databus.applyServerProfile(res.user);
      }
      return res;
    }).catch(() => ({ ok: false }));
  }

  claimDoubleWinReward(databus) {
    const wt = this.lastWinToken;
    this.lastWinToken = '';
    if (!wt || !this.online || !this.sessionToken) return Promise.resolve({ ok: false, offline: true });
    return this.request('POST', '/api/level/double', {
      winToken: wt,
      requestId: this.makeRequestId('dbl'),
    }).then((res) => {
      if (res && res.ok && res.user) {
        databus.applyServerProfile(res.user);
      }
      return res;
    }).catch(() => ({ ok: false }));
  }

  upgradeTowerTech(databus, towerId) {
    if (!this.online || !this.sessionToken) return Promise.resolve({ ok: false, offline: true });
    return this.request('POST', '/api/tower/upgrade', {
      towerId,
      requestId: this.makeRequestId('upg'),
    }).then((res) => {
      if (res && res.ok && res.user) {
        databus.applyServerProfile(res.user);
      } else if (res && res.statusCode === 400) {
        this.refreshProfile(databus);
      }
      return res;
    }).catch(() => ({ ok: false }));
  }

  unlockOrEquipSkin(databus, skinId) {
    if (!this.online || !this.sessionToken) return Promise.resolve({ ok: false, offline: true });
    return this.request('POST', '/api/skin/unlock', {
      skinId,
      requestId: this.makeRequestId('skin'),
    }).then((res) => {
      if (res && res.ok && res.user) {
        databus.applyServerProfile(res.user);
      } else if (res && res.statusCode === 400) {
        this.refreshProfile(databus);
      }
      return res;
    }).catch(() => ({ ok: false }));
  }

  claimAchievement(databus, achievementId) {
    if (!this.online || !this.sessionToken) return Promise.resolve({ ok: false, offline: true });
    return this.request('POST', '/api/achievement/claim', {
      achievementId,
      requestId: this.makeRequestId('ach'),
    }).then((res) => {
      if (res && res.ok && res.user) {
        databus.applyServerProfile(res.user);
      } else if (res && res.statusCode === 400) {
        this.refreshProfile(databus);
      }
      return res;
    }).catch(() => ({ ok: false }));
  }

  finishEndlessRun(databus, waves, runToken, statsDelta) {
    if (!this.online || !this.sessionToken || !runToken) {
      return Promise.resolve({ ok: false, offline: true });
    }
    const ext = statsDelta || {};
    return this.request('POST', '/api/endless/finish', {
      runToken,
      waves,
      obstaclesCleared: ext.obstaclesCleared || 0,
      mysteryBoxesCleared: ext.mysteryBoxesCleared || 0,
      requestId: this.makeRequestId('end'),
    }).then((res) => {
      if (res && res.ok && res.user) {
        databus.applyServerProfile(res.user);
      }
      return res;
    }).catch(() => ({ ok: false }));
  }

  syncProgress(databus) {
    if (!this.online || !this.sessionToken) return Promise.resolve({ ok: false, offline: true });
    return this.request('POST', '/api/sync', {
      nickname: databus.save.nickname,
      skin: databus.save.equippedSkin,
    }).then((res) => {
      if (res && res.ok && res.user) {
        databus.applyServerProfile(res.user);
      }
      return res;
    }).catch(() => ({ ok: false }));
  }

  claimCheckin(databus, withAd) {
    if (!this.online || !this.sessionToken) {
      return Promise.resolve({
        ok: true,
        offline: true,
        coins: withAd ? this.remotePolicy.dailyAdCheckinCoins : this.remotePolicy.dailyCheckinCoins,
        streak: (databus.save.checkinStreak || 0) + 1,
      });
    }
    return this.request('POST', '/api/checkin', {
      withAd: Boolean(withAd),
    }).then((res) => {
      if (res && res.ok && res.user) {
        databus.applyServerProfile(res.user);
        return res;
      }
      if (res && res.offline) {
        return {
          ok: true,
          offline: true,
          coins: withAd ? this.remotePolicy.dailyAdCheckinCoins : this.remotePolicy.dailyCheckinCoins,
          streak: (databus.save.checkinStreak || 0) + 1,
        };
      }
      return res || { ok: false };
    });
  }

  fetchLeaderboard(databus, tab) {
    const targetTab = tab ? (tab === 'permanent' ? 'permanent' : 'weekly') : (this.leaderboardTab || 'weekly');
    this.leaderboardTab = targetTab;
    return this.request('GET', `/api/leaderboard?tab=${encodeURIComponent(targetTab)}`).then((res) => {
      if (res && res.ok && Array.isArray(res.list)) {
        this.leaderboard = res.list;
        this.myRank = res.myRank;
        return res;
      }
      const myScore = databus.computeLeaderboardScore(targetTab);
      const offlineRows = LOCAL_SEED_LEADERBOARD.map((item) => {
        const s = targetTab === 'permanent'
          ? (item.stars * 300 + item.goldenCarrots * 600)
          : ((item.weeklyEndlessBest || item.endlessBest || 0) * 500);
        return Object.assign({}, item, { score: s });
      });
      offlineRows.push({
        playerId: 'local_me',
        isMe: true,
        nickname: `${databus.save.nickname} (我)`,
        skin: databus.save.equippedSkin,
        stars: databus.getTotalStars(),
        goldenCarrots: databus.getTotalGoldenCarrots(),
        endlessBest: targetTab === 'weekly' ? (databus.save.weeklyEndlessBest || databus.save.endlessBest || 0) : (databus.save.endlessBest || 0),
        weeklyEndlessBest: databus.save.weeklyEndlessBest || databus.save.endlessBest || 0,
        score: myScore,
      });
      const merged = offlineRows
        .sort((a, b) => b.score - a.score)
        .map((item, i) => Object.assign({}, item, { rank: i + 1 }));
      this.leaderboard = merged;
      this.myRank = merged.findIndex((x) => x.isMe) + 1;
      return { ok: true, offline: true, tab: targetTab, list: this.leaderboard, myRank: this.myRank };
    });
  }

  reportAdEvent(openId, placement, outcome) {
    if (!this.online || !this.sessionToken) return;
    this.request('POST', '/api/ad-event', { placement, outcome });
  }
}
