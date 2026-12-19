export const RELIC_POOL = [
  {
    id: 'coffee',
    iconId: 'coffee',
    title: '咖啡续命',
    desc: '全塔攻速 +20%，摸鱼变卷王',
    color: '#FFDBCA',
    accent: '#F97316',
    maxStacks: 5,
    apply: (mods) => {
      mods.fireRateMult = Math.min(3.0, mods.fireRateMult + 0.2);
    },
  },
  {
    id: 'demolish',
    iconId: 'demolish',
    title: '强拆办主任',
    desc: '对障碍物伤害 +65%，拆障额外 +22 金币',
    color: '#FDE047',
    accent: '#CA8A04',
    maxStacks: 3,
    apply: (mods) => {
      mods.obstacleDmgMult += 0.65;
      mods.obstacleBonusGold += 22;
    },
  },
  {
    id: 'iced_latte',
    iconId: 'iced_latte',
    title: '冰美式加冰',
    desc: '被减速或冻结的怪受所有伤害 +28%',
    color: '#C4E7FF',
    accent: '#0284C7',
    maxStacks: 3,
    apply: (mods) => {
      mods.slowVulnBonus += 0.28;
    },
  },
  {
    id: 'ammo',
    iconId: 'ammo',
    title: '弹药管够',
    desc: '所有炮塔基础攻击力 +18%',
    color: '#64F9BC',
    accent: '#059669',
    maxStacks: 5,
    apply: (mods) => {
      mods.damageMult = Math.min(3.5, mods.damageMult + 0.18);
    },
  },
  {
    id: 'overload',
    iconId: 'overload',
    title: '高压漏电',
    desc: '闪电弹跳 +2 次，太阳花范围 +20%',
    color: '#EDE9FE',
    accent: '#7C3AED',
    maxStacks: 3,
    apply: (mods) => {
      mods.extraChains += 2;
      mods.auraRangeBonus += 0.2;
    },
  },
  {
    id: 'scope',
    iconId: 'scope',
    title: '八倍镜锁定',
    desc: '所有炮塔射程 +18%',
    color: '#C4E7FF',
    accent: '#0284C7',
    maxStacks: 3,
    apply: (mods) => {
      mods.rangeMult = Math.min(2.0, mods.rangeMult + 0.18);
    },
  },
  {
    id: 'double_coin',
    iconId: 'double_coin',
    title: '摸鱼发大财',
    desc: '击杀怪物 22% 概率爆出双倍金币',
    color: '#FEF08A',
    accent: '#CA8A04',
    maxStacks: 3,
    apply: (mods) => {
      mods.doubleCoinChance = Math.min(0.6, mods.doubleCoinChance + 0.22);
    },
  },
  {
    id: 'carrot_shield',
    iconId: 'carrot_shield',
    title: '萝卜的倔强',
    desc: '立即回复 3 点萝卜生命，并加 2 层防咬护盾',
    color: '#FFDBCA',
    accent: '#F97316',
    maxStacks: 4,
    apply: (mods, battle) => {
      if (battle && battle.carrot) {
        battle.carrot.heal(3);
        battle.carrot.shield += 2;
      }
    },
  },
  {
    id: 'crit_art',
    iconId: 'crit_art',
    title: '暴击美学',
    desc: '全塔获得 18% 暴击率（打出 2.0x 金色暴击）',
    color: '#FEE2E2',
    accent: '#DC2626',
    maxStacks: 4,
    apply: (mods) => {
      mods.critChance = Math.min(0.75, mods.critChance + 0.18);
    },
  },
  {
    id: 'firepower',
    iconId: 'firepower',
    title: '火药加倍',
    desc: '大风车与窜天猴伤害 +32%',
    color: '#FCE7F3',
    accent: '#DB2777',
    maxStacks: 3,
    apply: (mods) => {
      mods.heavyTowerBonus += 0.32;
    },
  },
  {
    id: 'discount',
    iconId: 'discount',
    title: '基建狂魔',
    desc: '建塔与升级花费永久打 85 折',
    color: '#64F9BC',
    accent: '#059669',
    maxStacks: 4,
    apply: (mods) => {
      mods.costDiscount = Math.max(0.5, mods.costDiscount * 0.85);
    },
  },
  {
    id: 'cold_wave',
    iconId: 'cold_wave',
    title: '寒流护体',
    desc: '立即冰冻全场怪物 3 秒，且技能冷却 -25%',
    color: '#C4E7FF',
    accent: '#0284C7',
    maxStacks: 3,
    apply: (mods, battle) => {
      mods.skillCooldownMult = Math.max(0.4, mods.skillCooldownMult * 0.75);
      if (battle && battle.triggerFreezeAll) {
        battle.triggerFreezeAll(3.0, true);
      }
    },
  },
];
