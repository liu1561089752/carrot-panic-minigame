import { SERVER_BASE_URL, DEFAULT_AD_POLICY } from '../config/ads';

let instance = null;

const LOCAL_SEED_LEADERBOARD = [
  { rank: 1, openId: 'seed_1', nickname: '萝卜护卫队长', skin: 'rich', stars: 68, goldenCarrots: 21, endlessBest: 32, score: 49000 },
  { rank: 2, openId: 'seed_2', nickname: '摸鱼达人阿波', skin: 'cool', stars: 54, goldenCarrots: 16, endlessBest: 24, score: 37800 },
  { rank: 3, openId: 'seed_3', nickname: '宇航小脆波', skin: 'astronaut', stars: 39, goldenCarrots: 11, endlessBest: 17, score: 26800 },
  { rank: 4, openId: 'seed_4', nickname: '太阳花拆迁办', skin: 'classic', stars: 21, goldenCarrots: 6, endlessBest: 12, score: 15900 },
];

export default class NetworkClient {
  constructor() {
    if (instance) return instance;
    instance = this;

    this.online = false;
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

  initSession(databus) {
    return this.request('GET', '/api/config').then((cfgRes) => {
      if (cfgRes && cfgRes.ok) {
        if (cfgRes.adPolicy) {
          this.remotePolicy = Object.assign({}, DEFAULT_AD_POLICY, cfgRes.adPolicy);
        }
        if (cfgRes.notice) this.notice = cfgRes.notice;
        if (cfgRes.weeklyBuff) this.weeklyBuff = cfgRes.weeklyBuff;
      }
      return this.request('POST', '/api/login', {
        openId: databus.save.openId,
        nickname: databus.save.nickname,
        skin: databus.save.equippedSkin,
      });
    }).then((loginRes) => {
      if (loginRes && loginRes.ok && loginRes.user) {
        databus.mergeServerUser(loginRes.user);
      }
      return this.online;
    }).catch(() => false);
  }

  syncProgress(databus, bonusScore) {
    return this.request('POST', '/api/sync', {
      openId: databus.save.openId,
      nickname: databus.save.nickname,
      skin: databus.save.equippedSkin,
      stars: databus.getTotalStars(),
      goldenCarrots: databus.getTotalGoldenCarrots(),
      endlessBest: databus.save.endlessBest || 0,
      coins: databus.save.coins || 0,
      towerTech: databus.save.towerTech,
      unlockedSkins: databus.save.unlockedSkins,
      bonusScore: bonusScore || 0,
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
      withAd: Boolean(withAd),
    }).then((res) => {
      if (res && res.ok) return res;
      return {
        ok: true,
        offline: true,
        coins: withAd ? this.remotePolicy.dailyAdCheckinCoins : this.remotePolicy.dailyCheckinCoins,
        streak: (databus.save.checkinStreak || 0) + 1,
      };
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
