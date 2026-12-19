export const ACHIEVEMENT_LIST = [
  {
    id: 'clear_6',
    title: '初出茅庐',
    desc: '累计通关 6 个关卡',
    rewardCoins: 120,
    getProgress: (databus) => {
      let c = 0;
      const st = databus.save.levelStats || {};
      const keys = Object.keys(st);
      for (let i = 0; i < keys.length; i++) {
        if (st[keys[i]] && st[keys[i]].cleared) c += 1;
      }
      return { cur: c, target: 6 };
    },
  },
  {
    id: 'golden_8',
    title: '金萝卜收藏家',
    desc: '累计获得 8 个金萝卜',
    rewardCoins: 200,
    getProgress: (databus) => ({ cur: databus.getTotalGoldenCarrots(), target: 8 }),
  },
  {
    id: 'clear_24',
    title: '全图鉴制霸',
    desc: '通关全部 24 个主线关卡',
    rewardCoins: 450,
    getProgress: (databus) => {
      let c = 0;
      const st = databus.save.levelStats || {};
      const keys = Object.keys(st);
      for (let i = 0; i < keys.length; i++) {
        if (st[keys[i]] && st[keys[i]].cleared) c += 1;
      }
      return { cur: c, target: 24 };
    },
  },
  {
    id: 'box_15',
    title: '盲盒拆迁队长',
    desc: '累计击碎 15 个粉色盲盒',
    rewardCoins: 160,
    getProgress: (databus) => ({
      cur: (databus.save.stats && databus.save.stats.mysteryBoxes) || 0,
      target: 15,
    }),
  },
  {
    id: 'obs_60',
    title: '强拆办主任',
    desc: '累计清除 60 个地图障碍物',
    rewardCoins: 150,
    getProgress: (databus) => ({
      cur: (databus.save.stats && databus.save.stats.obstacles) || 0,
      target: 60,
    }),
  },
  {
    id: 'endless_10',
    title: '无尽守门员',
    desc: '周赛无尽模式达到第 10 波',
    rewardCoins: 260,
    getProgress: (databus) => ({ cur: databus.save.endlessBest || 0, target: 10 }),
  },
  {
    id: 'tech_12',
    title: '首席科研官',
    desc: '炮塔科研总等级达到 12 级',
    rewardCoins: 220,
    getProgress: (databus) => {
      const tt = databus.save.towerTech || {};
      const keys = Object.keys(tt);
      let sum = 0;
      for (let i = 0; i < keys.length; i++) sum += (tt[keys[i]] || 1);
      return { cur: sum, target: 12 };
    },
  },
];
