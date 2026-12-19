import { SERVER_BASE_URL, DEFAULT_AD_POLICY } from '../config/ads';

let instance = null;

const LOCAL_SEED_LEADERBOARD = [
  { rank: 1, openId: 'seed_1', nickname: '萝卜队长(示例)', skin: 'rich', stars: 68, goldenCarrots: 21, endlessBest: 32, score: 49000 },
  { rank: 2, openId: 'seed_2', nickname: '摸鱼阿波(示例)', skin: 'cool', stars: 54, goldenCarrots: 16, endlessBest: 24, score: 37800 },
  { rank: 3, openId: 'seed_3', nickname: '宇航脆波(示例)', skin: 'astronaut', stars: 39, goldenCarrots: 11, endlessBest: 17, score: 26800 },
  { rank: 4, openId: 'seed_4', nickname: '拆迁办(示例)', skin: 'classic', stars: 21, goldenCarrots: 6, endlessBest: 12, score: 15900 },
];

export default class NetworkClient {
  constructor() {
    if (instance) return instance;
    instance = this;

    this.online = false;
    this.sessionToken = '';
    this.remotePolicy = Object.assign({}, DEFAULT_AD_POLICY);
    this.notice = '24关全4章已上线！周赛无尽冲榜火热开启~';
    this.weeklyBuff = { id: 'endless_overclock', title: '本周词缀: 全塔攻速+15% / 开局+80G', fireRateMult: 1.15, bonusGold: 80 };
    this.leaderboard = LOCAL_SEED_LEADERBOARD.slice();
    this.myRank = null;
  }

  request(method, path, data) {
    return new Promise((resolve) => {
      if (typeof wx === 'undefined' || !wx.request) {
        resolve({ ok: false, offline: true });
        return;
      }
      wx.request({
        url: `${SERVER_BASE_URL}${path}`,
        method,
        data: data || undefined,
        timeout: 2200,
        header: { 'Content-Type': 'application/json' },
        success: (res) => {
          if (res && res.statusCode >= 200 && res.statusCode < 300 && res.data) {
            this.online = true;
            resolve(res.data);
          } else {
            resolve({ ok: false });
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
      skin: databus.save.equippedSkin,
    })).then((loginRes) => {
      if (loginRes && loginRes.ok && loginRes.user) {
        if (loginRes.token) this.sessionToken = loginRes.token;
        databus.mergeServerUser(loginRes.user);
      }
      return this.online;
    }).catch(() => false);
  }

  startEndlessRun(databus) {
    return this.request('POST', '/api/endless/start', {
      openId: databus.save.openId,
      token: this.sessionToken,
    }).then((res) => (res && res.ok && res.runToken ? res.runToken : '')).catch(() => '');
  }

  syncProgress(databus, extra) {
    const ext = extra || {};
    return this.request('POST', '/api/sync', {
      openId: databus.save.openId,
      token: this.sessionToken,
      nickname: databus.save.nickname,
      skin: databus.save.equippedSkin,
      stars: databus.getTotalStars(),
      goldenCarrots: databus.getTotalGoldenCarrots(),
      endlessBest: databus.save.endlessBest || 0,
      endlessRunToken: ext.endlessRunToken || '',
      coins: databus.save.coins || 0,
      towerTech: databus.save.towerTech,
      unlockedSkins: databus.save.unlockedSkins,
    }).then((res) => {
      if (res && res.ok && res.user) {
        databus.mergeServerUser(res.user);
      }
      return res;
    }).catch(() => ({ ok: false }));
  }

  claimCheckin(databus, withAd) {
    return this.request('POST', '/api/checkin', {
      openId: databus.save.openId,
      token: this.sessionToken,
      withAd: Boolean(withAd),
    }).then((res) => {
      if (res && res.ok) return res;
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

  fetchLeaderboard(databus) {
    return this.request('GET', `/api/leaderboard?openId=${encodeURIComponent(databus.save.openId)}`).then((res) => {
      if (res && res.ok && Array.isArray(res.list)) {
        this.leaderboard = res.list;
        this.myRank = res.myRank;
        return res;
      }
      const myScore = databus.computeLeaderboardScore();
      const merged = LOCAL_SEED_LEADERBOARD.concat([{
        openId: databus.save.openId,
        nickname: `${databus.save.nickname} (我)`,
        skin: databus.save.equippedSkin,
        stars: databus.getTotalStars(),
        goldenCarrots: databus.getTotalGoldenCarrots(),
        endlessBest: databus.save.endlessBest || 0,
        score: myScore,
      }]).sort((a, b) => b.score - a.score).map((item, i) => Object.assign({}, item, { rank: i + 1 }));
      this.leaderboard = merged;
      this.myRank = merged.findIndex((x) => x.openId === databus.save.openId) + 1;
      return { ok: true, offline: true, list: this.leaderboard, myRank: this.myRank };
    });
  }

  reportAdEvent(openId, placement, outcome) {
    this.request('POST', '/api/ad-event', { openId, placement, outcome });
  }
}
