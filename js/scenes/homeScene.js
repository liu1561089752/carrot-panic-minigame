import { SCREEN_WIDTH, SCREEN_HEIGHT, SAFE_BOTTOM, CAPSULE_RECT, HUD_TOP } from '../render';
import { PALETTE, CHAPTER_THEMES, CHAPTER_IDS, FONT_FAMILY } from '../config/theme';
import { LEVEL_CONFIGS, getLevelsByChapter, getTotalLevels } from '../config/levels';
import { CARROT_SKINS } from '../config/skins';
import { TOWER_LIST, TOWER_CONFIGS } from '../config/towers';
import { ENEMY_CONFIGS } from '../config/enemies';
import { RELIC_POOL } from '../config/relics';
import { ACHIEVEMENT_LIST } from '../config/achievements';
import {
  drawCartoonCard,
  drawJellyButton,
  drawResourcePill,
  drawCoinIcon,
  drawMiniCarrotIcon,
  drawOutlinedText,
  drawRibbonHeader,
  roundRectPath,
  pointInRect,
} from '../ui/kit';
import {
  drawSpeakerIcon,
  drawSparkleIcon,
  drawChevronIcon,
  drawHangerIcon,
  drawPlayIcon,
  drawBookIcon,
  drawTrophyIcon,
  drawGiftIcon,
  drawCrownIcon,
  drawTvAdIcon,
  drawRelicIcon,
} from '../ui/icons';
import { drawCarrotCharacter } from '../entities/carrot';
import { drawTowerSprite } from '../entities/tower';
import { formatNetworkError, isLocalWalletFailure } from '../core/network';

const HERO_QUIPS = [
  '别慌，稳住！',
  '盲盒能开出神塔！',
  '摸鱼也要守萝卜！',
  '抢占WiFi超频格！',
  '周赛冲榜赢高分！',
];

const FUNNY_NICKNAMES = [
  '护苗小波波',
  '摸鱼王中王',
  '胡萝卜战神',
  '熬夜拆盲盒',
  '冰美式续命波',
  '太阳花拆迁队',
];

const ENEMY_TIPS = {
  slime: '无护甲普通怪，泡泡加特林轻松清理',
  bunny: '高速冲刺！推荐柠檬冰减速 + 太阳花',
  bucket: '35%高护甲！推荐噼里啪啦电柱连锁破甲',
  balloon: '高空飞行单位，优先用窜天猴/风车拦截',
  pudding: '击碎后一拆变俩！太阳花群体灼烧克制',
  mini_pudding: '分裂小怪跑得快，注意下游补刀防漏怪',
  healer: '每1.6秒群体回血，务必点击集火优先秒杀',
  crab: '32%硬甲横行！电击柱+高攻风车教它做蟹',
  boss_hotpot: '第1章魔王，间歇暴走加速，提前留急冻技能',
  boss_deadline: '第2章魔王，周期开厚盾，注意高爆发集火',
  boss_cyber: '第3章魔王，算力超频高速突进，多布柠檬塔',
  boss_octopus: '终极深海Boss，兼具开盾与群奶，全塔满级迎战',
};

export default class HomeScene {
  constructor(databus, network, adManager, audio, onOpenStages, onStartEndless) {
    this.databus = databus;
    this.network = network;
    this.adManager = adManager;
    this.audio = audio;
    this.onOpenStages = onOpenStages;
    this.onStartEndless = onStartEndless;

    this.time = 0;
    this.carrotBounce = 0;
    this.quipIdx = 0;
    const curLv = LEVEL_CONFIGS[Math.max(0, (this.databus.selectedLevelId || 1) - 1)];
    this.chapterIdx = curLv ? curLv.chapterIndex : 0;
    this.modal = null; // null | 'wardrobe' | 'almanac' | 'daily' | 'leaderboard'
    this.dailyTab = 'daily'; // 'daily' | 'achieve'
    this.achievePage = 0;
    this.almanacTab = 'towers'; // 'towers' | 'enemies' | 'relics'
    this.almanacPage = 0;
    this.leaderboardTab = 'weekly'; // 'weekly' | 'permanent'
    this.claimingCheckin = false;
    this.hitboxes = {};
    this.lastToastAt = 0;
  }

  /** 在线会话才使用服务端钱包（save.coins）；离线/未登录使用离线单机钱包（offlineCoins） */
  isOnlineMode() {
    return Boolean(this.network && typeof this.network.isOnlineSession === 'function' && this.network.isOnlineSession());
  }

  /** 正在登录/重试：此时既不应当作在线，也不要提前写入离线签到日期。 */
  isAuthPending() {
    const state = this.network && this.network.authState;
    return state === 'initializing' || state === 'retrying';
  }

  canOfferRewardedAd() {
    const ad = this.adManager;
    if (!ad) return false;
    if (typeof ad.canOfferRewarded === 'function') return ad.canOfferRewarded();
    return Boolean(typeof ad.isRewardedAvailable === 'function' && ad.isRewardedAvailable());
  }

  isRewardedLoadingForUi() {
    const ad = this.adManager;
    return Boolean(ad && typeof ad.isRewardedLoading === 'function' && ad.isRewardedLoading());
  }

  rewardedActionLabel(baseLabel, compact) {
    const ad = this.adManager;
    if (ad && typeof ad.isRewardedAvailable === 'function' && !ad.isRewardedAvailable()) {
      if (compact) return this.isRewardedLoadingForUi() ? '广告加载中' : '点击看广告';
      return this.isRewardedLoadingForUi() ? '广告加载中...' : '点击加载广告';
    }
    return baseLabel;
  }

  getWalletCoins() {
    const online = this.isOnlineMode();
    if (this.databus && typeof this.databus.getCoins === 'function') return this.databus.getCoins(online);
    const save = (this.databus && this.databus.save) || {};
    return online ? (save.coins || 0) : (save.offlineCoins || 0);
  }

  showToastSafe(title) {
    try {
      if (typeof wx !== 'undefined' && wx && wx.showToast) {
        wx.showToast({ title: String(title || '').slice(0, 40), icon: 'none', duration: 1700 });
      }
    } catch (e) {
      // ignore
    }
  }

  /** 离线单机签到：奖励进入 offlineCoins（不上传、不与服务端余额合并） */
  /** 自动对账成功由 Main 提示后调用；复位签到按钮状态并播放到账音效。 */
  onAdRewardsReconciled(result) {
    if (!result || !Array.isArray(result.recovered)) return;
    let checkin = false;
    for (let i = 0; i < result.recovered.length; i++) {
      if (result.recovered[i] && result.recovered[i].placement === 'daily_checkin_3x') checkin = true;
    }
    if (checkin) {
      this.claimingCheckin = false;
      if (this.audio) this.audio.play('victory', 50);
    }
  }

  offlineCheckin() {
    if (!this.databus.canCheckinToday()) {
      this.claimingCheckin = false;
      return false;
    }
    const policy = this.network ? this.network.remotePolicy : null;
    const coins = (policy && policy.dailyCheckinCoins) || 100;
    const streak = (this.databus.save.checkinStreak || 0) + 1;
    const ok = this.databus.recordCheckin(coins, streak);
    this.claimingCheckin = false;
    this.audio.play(ok ? 'coin' : 'ouch', 50);
    if (ok) this.showToastSafe(`离线单机签到 +${coins} 离线金币`);
    return ok;
  }

  update(dt) {
    this.time += dt;
    if (this.carrotBounce > 0) {
      this.carrotBounce = Math.max(0, this.carrotBounce - dt * 3.5);
    }
  }

  getChapterClearCount(chIdx) {
    let cleared = 0;
    const chLevels = getLevelsByChapter(chIdx);
    for (let li = 0; li < chLevels.length; li++) {
      const id = chLevels[li].id;
      const st = this.databus.save.levelStats[String(id)];
      if (st && st.cleared) cleared += 1;
    }
    return cleared;
  }

  hasClaimableReward() {
    if (this.databus.canCheckinToday()) return true;
    const claimed = this.databus.save.claimedAchievements || [];
    for (let i = 0; i < ACHIEVEMENT_LIST.length; i++) {
      const a = ACHIEVEMENT_LIST[i];
      if (claimed.indexOf(a.id) >= 0) continue;
      const prog = a.getProgress(this.databus);
      if (prog.cur >= prog.target) return true;
    }
    return false;
  }

  render(ctx) {
    ctx.fillStyle = PALETTE.CREAM;
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

    this.renderBackdropHills(ctx);
    this.hitboxes = { skins: [], trialSkins: [], techUpgrades: [], achieveClaims: [] };

    // 1. Top Safe Zone: Mute button on top-left
    const capY = CAPSULE_RECT.top;
    const capH = CAPSULE_RECT.height || 34;
    const btnSize = capH + 2;
    const muteRect = { x: 14, y: capY, w: btnSize, h: btnSize };
    this.hitboxes.mute = muteRect;

    drawJellyButton(ctx, muteRect.x, muteRect.y, muteRect.w, muteRect.h, {
      fill: PALETTE.WHITE,
      icon: (c, cx, cy, r) => drawSpeakerIcon(c, cx, cy, r, this.databus.save.muted),
      lip: 3,
      radius: btnSize / 2,
    });

    // 2. Balanced Status & Utility Row right below WeChat capsule
    const pillY = HUD_TOP;
    const pillH = 34;
    const rankRect = { x: SCREEN_WIDTH - 14 - btnSize * 2 - 8, y: pillY - 1, w: btnSize, h: btnSize };
    const dailyRect = { x: SCREEN_WIDTH - 14 - btnSize, y: pillY - 1, w: btnSize, h: btnSize };
    this.hitboxes.leaderboard = rankRect;
    this.hitboxes.daily = dailyRect;

    drawResourcePill(
      ctx,
      14,
      pillY,
      98,
      pillH,
      PALETTE.WHITE,
      (c, cx, cy, r) => drawMiniCarrotIcon(c, cx, cy, r, 'gold'),
      `${this.databus.getTotalGoldenCarrots()}/${getTotalLevels()}`
    );
    drawResourcePill(
      ctx,
      120,
      pillY,
      106,
      pillH,
      PALETTE.WHITE,
      drawCoinIcon,
      `${this.getWalletCoins()}`
    );

    drawJellyButton(ctx, rankRect.x, rankRect.y, rankRect.w, rankRect.h, {
      fill: PALETTE.YELLOW_SOFT,
      icon: drawTrophyIcon,
      lip: 3,
      radius: btnSize / 2,
    });
    drawJellyButton(ctx, dailyRect.x, dailyRect.y, dailyRect.w, dailyRect.h, {
      fill: PALETTE.PINK_LIGHT,
      icon: drawGiftIcon,
      lip: 3,
      radius: btnSize / 2,
    });

    // Unclaimed red dot on Daily Supply / Achievements
    if (this.hasClaimableReward()) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(dailyRect.x + dailyRect.w - 4, dailyRect.y + 4, 6, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.RED;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = PALETTE.WHITE;
      ctx.stroke();
      ctx.restore();
    }

    // 3. Center Focal Stage
    const bottomH = 64;
    const bottomY = SCREEN_HEIGHT - SAFE_BOTTOM - bottomH - 12;
    const centerTop = pillY + pillH + 22;
    const selectorH = 50;
    const selectorY = bottomY - selectorH - 28;
    const centerMid = (centerTop + selectorY) / 2;

    drawOutlinedText(ctx, '萝卜别慌！', SCREEN_WIDTH / 2, centerTop + 24, {
      size: 36,
      weight: '900',
      fill: PALETTE.INK,
      stroke: PALETTE.WHITE,
      lineWidth: 6,
    });

    const quip = HERO_QUIPS[this.quipIdx];
    const qW = 156;
    const qH = 32;
    const qX = SCREEN_WIDTH / 2 - qW / 2;
    const qY = centerTop + 54;
    drawCartoonCard(ctx, qX, qY, qW, qH, {
      radius: 16,
      fill: PALETTE.WHITE,
      lip: 3,
      borderWidth: 2.5,
      gloss: false,
    });
    ctx.font = `800 13px ${FONT_FAMILY}`;
    ctx.fillStyle = PALETTE.INK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(quip, SCREEN_WIDTH / 2, qY + qH / 2 + 0.5);

    const mascotY = Math.max(qY + qH + 78, centerMid + 20);
    const mascotR = Math.min(54, SCREEN_HEIGHT * 0.068);
    this.hitboxes.mascot = {
      x: SCREEN_WIDTH / 2 - 75,
      y: mascotY - 75,
      w: 150,
      h: 150,
    };

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(SCREEN_WIDTH / 2, mascotY + mascotR * 0.92, 68, 19, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#86EFAC';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
    ctx.restore();

    const spOffset = Math.sin(this.time * 3) * 4;
    drawSparkleIcon(ctx, SCREEN_WIDTH / 2 - 86, mascotY - 34 + spOffset, 10, PALETTE.ORANGE);
    drawSparkleIcon(ctx, SCREEN_WIDTH / 2 + 86, mascotY - 18 - spOffset, 9, PALETTE.SKY);
    drawSparkleIcon(ctx, SCREEN_WIDTH / 2 + 64, mascotY - 68 + spOffset * 0.7, 6, PALETTE.YELLOW_DARK);

    drawCarrotCharacter(ctx, SCREEN_WIDTH / 2, mascotY, mascotR, {
      skinId: this.databus.save.equippedSkin,
      mood: 'cool',
      time: this.time,
      bounce: this.carrotBounce,
    });

    // 4. Compact Chapter Selector Pill with Progress
    const selW = Math.min(294, SCREEN_WIDTH - 44);
    const selX = (SCREEN_WIDTH - selW) / 2;
    const chTheme = CHAPTER_THEMES[CHAPTER_IDS[this.chapterIdx]];
    drawCartoonCard(ctx, selX, selectorY, selW, selectorH, {
      radius: 25,
      fill: PALETTE.WHITE,
      lip: 4,
      borderWidth: 3,
    });

    const prevRect = { x: selX + 8, y: selectorY + 7, w: 36, h: 36 };
    const nextRect = { x: selX + selW - 44, y: selectorY + 7, w: 36, h: 36 };
    const openChapRect = { x: selX + 48, y: selectorY, w: selW - 96, h: selectorH };
    this.hitboxes.prevChapter = prevRect;
    this.hitboxes.nextChapter = nextRect;
    this.hitboxes.openChapter = openChapRect;

    ctx.save();
    ctx.beginPath();
    ctx.arc(prevRect.x + 18, prevRect.y + 18, 16, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.CREAM;
    ctx.fill();
    drawChevronIcon(ctx, prevRect.x + 18, prevRect.y + 18, 10, 'left');

    ctx.beginPath();
    ctx.arc(nextRect.x + 18, nextRect.y + 18, 16, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.CREAM;
    ctx.fill();
    drawChevronIcon(ctx, nextRect.x + 18, nextRect.y + 18, 10, 'right');
    ctx.restore();

    const cleared = this.getChapterClearCount(this.chapterIdx);
    const chTotal = getLevelsByChapter(this.chapterIdx).length;
    ctx.font = `900 14px ${FONT_FAMILY}`;
    ctx.fillStyle = PALETTE.INK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`第${this.chapterIdx + 1}章 · ${chTheme.name} (${cleared}/${chTotal})`, SCREEN_WIDTH / 2, selectorY + selectorH / 2 + 0.5);

    // 5. Spacious Bottom 3-Button Dock
    const sideW = Math.floor((SCREEN_WIDTH - 48) * 0.27);
    const mainW = SCREEN_WIDTH - 48 - sideW * 2;
    const wRect = { x: 14, y: bottomY + 4, w: sideW, h: bottomH - 4 };
    const sRect = { x: 14 + sideW + 10, y: bottomY - 2, w: mainW, h: bottomH + 4 };
    const aRect = { x: 14 + sideW + mainW + 20, y: bottomY + 4, w: sideW, h: bottomH - 4 };

    this.hitboxes.wardrobe = wRect;
    this.hitboxes.start = sRect;
    this.hitboxes.almanac = aRect;

    this.drawStackedIconButton(ctx, wRect, PALETTE.WHITE, drawHangerIcon, '衣橱', PALETTE.INK);
    this.drawStackedIconButton(ctx, aRect, PALETTE.WHITE, drawBookIcon, '图鉴', PALETTE.INK);

    drawJellyButton(ctx, sRect.x, sRect.y, sRect.w, sRect.h, {
      fill: PALETTE.ORANGE,
      icon: (c, cx, cy, r) => drawPlayIcon(c, cx, cy, r * 0.9, PALETTE.WHITE, 'none'),
      label: '开始冒险',
      fontSize: 17,
      lip: 6,
      radius: 26,
    });

    // 6. Modals
    if (this.modal === 'wardrobe') this.renderWardrobeModal(ctx);
    else if (this.modal === 'almanac') this.renderAlmanacModal(ctx);
    else if (this.modal === 'daily') this.renderDailyModal(ctx);
    else if (this.modal === 'leaderboard') this.renderLeaderboardModal(ctx);
  }

  renderBackdropHills(ctx) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, SCREEN_HEIGHT - 135);
    ctx.quadraticCurveTo(SCREEN_WIDTH * 0.28, SCREEN_HEIGHT - 185, SCREEN_WIDTH * 0.62, SCREEN_HEIGHT - 120);
    ctx.lineTo(SCREEN_WIDTH, SCREEN_HEIGHT - 110);
    ctx.lineTo(SCREEN_WIDTH, SCREEN_HEIGHT);
    ctx.lineTo(0, SCREEN_HEIGHT);
    ctx.closePath();
    ctx.fillStyle = '#BBF7D0';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, SCREEN_HEIGHT - 105);
    ctx.quadraticCurveTo(SCREEN_WIDTH * 0.68, SCREEN_HEIGHT - 175, SCREEN_WIDTH, SCREEN_HEIGHT - 125);
    ctx.lineTo(SCREEN_WIDTH, SCREEN_HEIGHT);
    ctx.lineTo(0, SCREEN_HEIGHT);
    ctx.closePath();
    ctx.fillStyle = 'rgba(186, 230, 253, 0.65)';
    ctx.fill();
    ctx.restore();
  }

  drawStackedIconButton(ctx, rect, fill, iconFn, label, textColor) {
    drawCartoonCard(ctx, rect.x, rect.y, rect.w, rect.h, {
      radius: 22,
      fill,
      lip: 5,
      borderWidth: 3,
    });
    iconFn(ctx, rect.x + rect.w / 2, rect.y + rect.h * 0.38, 12);
    ctx.font = `900 13px ${FONT_FAMILY}`;
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h * 0.74);
  }

  renderDailyModal(ctx) {
    ctx.save();
    ctx.fillStyle = 'rgba(63, 46, 38, 0.62)';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

    // 3 倍签到广告依赖服务端 SSV intent：离线/未就绪时不显示广告入口（不展示假成功）
    const onlineMode = this.isOnlineMode();
    const adReady = onlineMode && Boolean(this.adManager && this.adManager.isRewardedAvailable());
    const hasAd = onlineMode && this.canOfferRewardedAd();
    const pendingAd = typeof this.databus.getPendingAdIntent === 'function'
      ? this.databus.getPendingAdIntent('daily_checkin_3x')
      : null;
    const hasAdRow = hasAd || Boolean(pendingAd);
    const mw = Math.min(344, SCREEN_WIDTH - 24);
    const mh = this.dailyTab === 'achieve' ? 426 : (hasAdRow ? 368 : 318);
    const mx = (SCREEN_WIDTH - mw) / 2;
    const my = (SCREEN_HEIGHT - mh) / 2;

    drawCartoonCard(ctx, mx, my, mw, mh, { radius: 26, fill: PALETTE.CARD_CREAM, lip: 7, borderWidth: 3.5 });
    drawRibbonHeader(ctx, SCREEN_WIDTH / 2, my + 4, 210, 42, '补给与成就', PALETTE.PINK_LIGHT);

    // 2 Tabs: Daily | Achieve
    const tabW = (mw - 40) / 2;
    const t1 = { x: mx + 14, y: my + 52, w: tabW, h: 32 };
    const t2 = { x: mx + 26 + tabW, y: my + 52, w: tabW, h: 32 };
    this.hitboxes.dailyTabBtn = t1;
    this.hitboxes.achieveTabBtn = t2;
    drawJellyButton(ctx, t1.x, t1.y, t1.w, t1.h, {
      fill: this.dailyTab === 'daily' ? PALETTE.YELLOW : PALETTE.WHITE,
      label: '每日签到',
      textColor: PALETTE.INK,
      textStrokeWidth: 0,
      fontSize: 13,
      lip: 3,
    });
    drawJellyButton(ctx, t2.x, t2.y, t2.w, t2.h, {
      fill: this.dailyTab === 'achieve' ? PALETTE.MINT_LIGHT : PALETTE.WHITE,
      label: '成长成就',
      textColor: PALETTE.INK,
      textStrokeWidth: 0,
      fontSize: 13,
      lip: 3,
    });

    if (this.dailyTab === 'daily') {
      drawGiftIcon(ctx, SCREEN_WIDTH / 2, my + 116, 26);

      const streak = this.databus.save.checkinStreak || 0;
      const canClaim = this.databus.canCheckinToday();
      ctx.font = `900 16px ${FONT_FAMILY}`;
      ctx.fillStyle = PALETTE.INK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`已连续签到 ${streak} 天`, SCREEN_WIDTH / 2, my + 160);

      ctx.font = `700 12px ${FONT_FAMILY}`;
      ctx.fillStyle = PALETTE.INK_SOFT;
      let dailyHint;
      if (pendingAd) {
        dailyHint = '广告奖励同步中，稍后自动到账';
      } else if (!onlineMode) {
        const authState = this.network ? this.network.authState : 'offline';
        if (authState === 'retrying') {
          dailyHint = canClaim ? '登录重试中：可先离线签到，奖励进入离线钱包' : '登录重试中：今日已领取，明早再来';
        } else if (authState === 'initializing') {
          dailyHint = canClaim ? '正在连接服务器：离线签到奖励进入离线钱包' : '正在连接服务器：今日已领取';
        } else {
          dailyHint = canClaim ? '离线单机：签到奖励进入离线钱包，不计入联机' : '今日补给已领取，明天记得再来摸鱼~';
        }
      } else {
        dailyHint = hasAd
          ? (canClaim
            ? (adReady
              ? '今日补给就绪，看视频可直接领 3 倍萝卜币！'
              : (this.isRewardedLoadingForUi() ? '广告加载中，完成后可领取 3 倍补给' : '广告加载失败，点击按钮重试'))
            : '今日补给已领取，明天记得再来摸鱼~')
          : (canClaim ? '每日签到可领取 100 萝卜币，记得每天来哦~' : '今日补给已领取，明天记得再来摸鱼~');
      }
      ctx.fillText(dailyHint, SCREEN_WIDTH / 2, my + 186);

      const policy = this.network ? this.network.remotePolicy : { dailyCheckinCoins: 100, dailyAdCheckinCoins: 300 };
      const normalCoins = policy.dailyCheckinCoins || 100;
      const adCoins = policy.dailyAdCheckinCoins || 300;
      const normalBtn = { x: mx + 22, y: my + 212, w: mw - 44, h: hasAdRow ? 42 : 46 };
      const closeBtn = { x: SCREEN_WIDTH / 2 - 60, y: my + mh - 42, w: 120, h: 32 };
      this.hitboxes.dailyClaim = normalBtn;
      this.hitboxes.dailyClaimAd = null;
      this.hitboxes.closeModal = closeBtn;

      const normalLabel = canClaim
        ? (hasAdRow ? `免费领取 +${normalCoins}` : (onlineMode ? `每日领取 +${normalCoins}` : `离线签到 +${normalCoins}`))
        : '今日已领取';
      drawJellyButton(ctx, normalBtn.x, normalBtn.y, normalBtn.w, normalBtn.h, {
        fill: canClaim ? (hasAdRow ? PALETTE.WHITE : PALETTE.ORANGE) : '#E2E8F0',
        icon: drawCoinIcon,
        label: normalLabel,
        textColor: (!hasAdRow && canClaim) ? PALETTE.WHITE : PALETTE.INK,
        textStrokeWidth: (!hasAdRow && canClaim) ? 2.5 : 0,
        fontSize: hasAdRow ? 14 : 15,
        disabled: !canClaim,
        lip: hasAdRow ? 3 : 4,
      });

      if (hasAdRow) {
        const adBtn = { x: mx + 22, y: my + 264, w: mw - 44, h: 46 };
        this.hitboxes.dailyClaimAd = adBtn;
        drawJellyButton(ctx, adBtn.x, adBtn.y, adBtn.w, adBtn.h, {
          fill: pendingAd ? '#E2E8F0' : (canClaim ? PALETTE.ORANGE : '#CBD5E1'),
          icon: drawTvAdIcon,
          label: pendingAd
            ? '广告奖励同步中，稍后自动到账'
            : (canClaim
              ? (adReady ? `看视频3倍补给 +${adCoins}` : (this.isRewardedLoadingForUi() ? '广告加载中' : '点击重试广告'))
              : '明日再来'),
          textColor: pendingAd ? PALETTE.INK_SOFT : undefined,
          fontSize: pendingAd ? 13 : (adReady ? 14 : 13),
          disabled: Boolean(pendingAd) || !canClaim,
          lip: 4,
        });
      }

      drawJellyButton(ctx, closeBtn.x, closeBtn.y, closeBtn.w, closeBtn.h, {
        fill: PALETTE.CREAM,
        label: '关闭',
        textColor: PALETTE.INK,
        textStrokeWidth: 0,
        fontSize: 13,
        lip: 2,
      });
    } else {
      const totalPages = Math.max(1, Math.ceil(ACHIEVEMENT_LIST.length / 3));
      const start = (this.achievePage % totalPages) * 3;
      const slice = ACHIEVEMENT_LIST.slice(start, start + 3);
      const claimedList = this.databus.save.claimedAchievements || [];

      for (let i = 0; i < slice.length; i++) {
        const ach = slice[i];
        const prog = ach.getProgress(this.databus);
        const claimed = claimedList.indexOf(ach.id) >= 0;
        const done = prog.cur >= prog.target;
        const ry = my + 96 + i * 88;

        drawCartoonCard(ctx, mx + 14, ry, mw - 28, 78, {
          radius: 16,
          fill: claimed ? '#F1F5F9' : PALETTE.WHITE,
          lip: 3,
          borderWidth: 2.2,
        });

        ctx.font = `900 13px ${FONT_FAMILY}`;
        ctx.fillStyle = PALETTE.INK;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(ach.title, mx + 26, ry + 20);

        ctx.font = `700 11px ${FONT_FAMILY}`;
        ctx.fillStyle = PALETTE.INK_SOFT;
        ctx.fillText(`${ach.desc} (${Math.min(prog.cur, prog.target)}/${prog.target})`, mx + 26, ry + 42);

        // Progress bar
        const barW = mw - 146;
        roundRectPath(ctx, mx + 26, ry + 57, barW, 8, 4);
        ctx.fillStyle = '#E2E8F0';
        ctx.fill();
        const ratio = Math.min(1, prog.cur / Math.max(1, prog.target));
        if (ratio > 0) {
          roundRectPath(ctx, mx + 26, ry + 57, barW * ratio, 8, 4);
          ctx.fillStyle = PALETTE.MINT;
          ctx.fill();
        }

        const cBtn = { x: mx + mw - 104, y: ry + 21, w: 78, h: 36, ach };
        this.hitboxes.achieveClaims.push(cBtn);
        drawJellyButton(ctx, cBtn.x, cBtn.y, cBtn.w, cBtn.h, {
          fill: claimed ? '#CBD5E1' : (done ? PALETTE.YELLOW : '#F1F5F9'),
          icon: !claimed ? drawCoinIcon : null,
          label: claimed ? '已领取' : `+${ach.rewardCoins}`,
          textColor: PALETTE.INK,
          textStrokeWidth: 0,
          fontSize: 12,
          disabled: claimed || !done,
          lip: 3,
        });
      }

      const pageBtn = { x: mx + 24, y: my + mh - 48, w: 130, h: 34 };
      const closeBtn = { x: mx + mw - 154, y: my + mh - 48, w: 130, h: 34 };
      this.hitboxes.achievePageBtn = pageBtn;
      this.hitboxes.closeModal = closeBtn;
      drawJellyButton(ctx, pageBtn.x, pageBtn.y, pageBtn.w, pageBtn.h, {
        fill: PALETTE.YELLOW,
        label: `翻页 (${(this.achievePage % totalPages) + 1}/${totalPages})`,
        textColor: PALETTE.INK,
        textStrokeWidth: 0,
        fontSize: 13,
        lip: 3,
      });
      drawJellyButton(ctx, closeBtn.x, closeBtn.y, closeBtn.w, closeBtn.h, {
        fill: PALETTE.WHITE,
        label: '关闭',
        textColor: PALETTE.INK,
        textStrokeWidth: 0,
        fontSize: 13,
        lip: 3,
      });
    }
    ctx.restore();
  }

  renderLeaderboardModal(ctx) {
    ctx.save();
    ctx.fillStyle = 'rgba(63, 46, 38, 0.62)';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

    const mw = Math.min(352, SCREEN_WIDTH - 22);
    const mh = 492;
    const mx = (SCREEN_WIDTH - mw) / 2;
    const my = (SCREEN_HEIGHT - mh) / 2;

    drawCartoonCard(ctx, mx, my, mw, mh, { radius: 26, fill: PALETTE.CARD_CREAM, lip: 7, borderWidth: 3.5 });
    const headerTitle = this.leaderboardTab === 'permanent' ? '全服星萝卜总榜' : '全服摸鱼周赛榜';
    drawRibbonHeader(ctx, SCREEN_WIDTH / 2, my + 4, 224, 40, headerTitle, PALETTE.YELLOW);

    // Online/Auth status pill + Nickname switcher
    const authState = this.network ? this.network.authState : 'offline';
    let statusText = '离线模式 · 单机练习榜';
    let statusColor = '#64748B';
    if (authState === 'authenticated') {
      statusText = '微信实名联机';
      statusColor = '#059669';
    } else if (authState === 'guest') {
      statusText = '游客体验联机';
      statusColor = '#0284C7';
    } else if (authState === 'initializing') {
      statusText = '正在连接服务器...';
      statusColor = '#D97706';
    } else if (authState === 'retrying') {
      statusText = '登录重试中... (单机可玩)';
      statusColor = '#D97706';
    } else if (authState === 'offline') {
      statusText = '离线模式 (offline) · 单机钱包';
      statusColor = '#64748B';
    } else if (authState === 'failed') {
      statusText = '联机不可用 (failed) · 单机模式';
      statusColor = '#DC2626';
    }
    ctx.font = `700 10px ${FONT_FAMILY}`;
    ctx.fillStyle = statusColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(statusText, mx + 16, my + 37);

    const nickBtn = { x: mx + mw - 122, y: my + 26, w: 108, h: 22 };
    this.hitboxes.changeNick = nickBtn;
    drawJellyButton(ctx, nickBtn.x, nickBtn.y, nickBtn.w, nickBtn.h, {
      fill: PALETTE.SKY_LIGHT,
      label: `昵称: ${this.databus.save.nickname.slice(0, 5)}`,
      textColor: PALETTE.INK,
      textStrokeWidth: 0,
      fontSize: 10,
      lip: 2,
      radius: 11,
    });

    // Weekly vs Permanent tab switch
    const tabW = Math.floor((mw - 36) / 2);
    const weeklyTabBtn = { x: mx + 14, y: my + 54, w: tabW, h: 26 };
    const permTabBtn = { x: mx + 22 + tabW, y: my + 54, w: tabW, h: 26 };
    this.hitboxes.lbTabWeekly = weeklyTabBtn;
    this.hitboxes.lbTabPermanent = permTabBtn;
    drawJellyButton(ctx, weeklyTabBtn.x, weeklyTabBtn.y, weeklyTabBtn.w, weeklyTabBtn.h, {
      fill: this.leaderboardTab === 'weekly' ? PALETTE.YELLOW : PALETTE.WHITE,
      label: '周赛无尽榜',
      textColor: PALETTE.INK,
      textStrokeWidth: 0,
      fontSize: 11,
      lip: 2,
      radius: 13,
    });
    drawJellyButton(ctx, permTabBtn.x, permTabBtn.y, permTabBtn.w, permTabBtn.h, {
      fill: this.leaderboardTab === 'permanent' ? PALETTE.MINT : PALETTE.WHITE,
      label: '星萝卜总榜',
      textColor: PALETTE.INK,
      textStrokeWidth: 0,
      fontSize: 11,
      lip: 2,
      radius: 13,
    });

    const list = (this.network && this.network.leaderboard) ? this.network.leaderboard.slice(0, 5) : [];
    const rowH = 52;
    for (let i = 0; i < list.length; i++) {
      const row = list[i];
      const ry = my + 86 + i * (rowH + 6);
      const isMe = Boolean(row.isMe || (row.openId && row.openId === this.databus.save.openId));
      drawCartoonCard(ctx, mx + 14, ry, mw - 28, rowH, {
        radius: 16,
        fill: isMe ? PALETTE.YELLOW_SOFT : PALETTE.WHITE,
        lip: 3,
        borderWidth: isMe ? 2.8 : 2.2,
      });

      if (i === 0) {
        drawCrownIcon(ctx, mx + 36, ry + rowH / 2, 11);
      } else {
        ctx.font = `900 14px ${FONT_FAMILY}`;
        ctx.fillStyle = i < 3 ? PALETTE.ORANGE : PALETTE.INK_SOFT;
        ctx.textAlign = 'center';
        ctx.fillText(`${row.rank}`, mx + 36, ry + rowH / 2);
      }

      drawCarrotCharacter(ctx, mx + 66, ry + rowH / 2 + 2, 15, { skinId: row.skin || 'classic', time: this.time });

      ctx.font = `800 13px ${FONT_FAMILY}`;
      ctx.fillStyle = PALETTE.INK;
      ctx.textAlign = 'left';
      ctx.fillText(row.nickname, mx + 92, ry + 18);

      ctx.font = `700 10px ${FONT_FAMILY}`;
      ctx.fillStyle = PALETTE.INK_SOFT;
      const subLine = this.leaderboardTab === 'permanent'
        ? `主线 ${row.stars || 0}星 · 金萝卜 ${row.goldenCarrots || 0}`
        : `本周无尽 ${row.weeklyEndlessBest !== undefined ? row.weeklyEndlessBest : (row.endlessBest || 0)} 波`;
      ctx.fillText(subLine, mx + 92, ry + 36);

      ctx.font = `900 14px ${FONT_FAMILY}`;
      ctx.fillStyle = PALETTE.ORANGE_DARK;
      ctx.textAlign = 'right';
      ctx.fillText(`${row.score}`, mx + mw - 26, ry + rowH / 2);
    }

    const myRank = this.network && this.network.myRank;
    if (myRank && myRank > 5) {
      ctx.font = `800 11px ${FONT_FAMILY}`;
      ctx.fillStyle = PALETTE.ORANGE_DARK;
      ctx.textAlign = 'center';
      ctx.fillText(`我的全服排名: 第 ${myRank} 名`, SCREEN_WIDTH / 2, my + mh - 74);
    }

    const endlessBtn = { x: mx + 18, y: my + mh - 58, w: mw - 144, h: 44 };
    const closeBtn = { x: mx + mw - 114, y: my + mh - 58, w: 96, h: 44 };
    this.hitboxes.startEndless = endlessBtn;
    this.hitboxes.closeModal = closeBtn;

    drawJellyButton(ctx, endlessBtn.x, endlessBtn.y, endlessBtn.w, endlessBtn.h, {
      fill: PALETTE.ORANGE,
      icon: (c, cx, cy, r) => drawPlayIcon(c, cx, cy, r * 0.85, PALETTE.WHITE, 'none'),
      label: `无尽周赛 (最佳${this.databus.save.endlessBest || 0}波)`,
      fontSize: 13,
      lip: 4,
    });
    drawJellyButton(ctx, closeBtn.x, closeBtn.y, closeBtn.w, closeBtn.h, {
      fill: PALETTE.WHITE,
      label: '关闭',
      textColor: PALETTE.INK,
      textStrokeWidth: 0,
      fontSize: 14,
      lip: 4,
    });
    ctx.restore();
  }

  renderWardrobeModal(ctx) {
    ctx.save();
    ctx.fillStyle = 'rgba(63, 46, 38, 0.62)';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

    const mw = Math.min(350, SCREEN_WIDTH - 24);
    const mh = 430;
    const mx = (SCREEN_WIDTH - mw) / 2;
    const my = (SCREEN_HEIGHT - mh) / 2;

    drawCartoonCard(ctx, mx, my, mw, mh, { radius: 26, fill: PALETTE.CARD_CREAM, lip: 7, borderWidth: 3.5 });
    drawRibbonHeader(ctx, SCREEN_WIDTH / 2, my + 4, 200, 42, '萝卜波波衣橱', PALETTE.YELLOW);

    const rowH = 74;
    for (let i = 0; i < CARROT_SKINS.length; i++) {
      const sk = CARROT_SKINS[i];
      const ry = my + 50 + i * (rowH + 8);
      const owned = this.databus.save.unlockedSkins.indexOf(sk.id) >= 0;
      const equipped = this.databus.save.equippedSkin === sk.id;

      drawCartoonCard(ctx, mx + 14, ry, mw - 28, rowH, {
        radius: 18,
        fill: equipped ? PALETTE.YELLOW_SOFT : PALETTE.WHITE,
        lip: 3,
        borderWidth: 2.5,
      });

      drawCarrotCharacter(ctx, mx + 42, ry + rowH / 2 + 2, 21, { skinId: sk.id, time: this.time });

      ctx.font = `900 14px ${FONT_FAMILY}`;
      ctx.fillStyle = PALETTE.INK;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(sk.name, mx + 72, ry + 23);

      ctx.font = `700 11px ${FONT_FAMILY}`;
      ctx.fillStyle = '#059669';
      ctx.fillText(sk.perkText, mx + 72, ry + 47);

      const isTrial = this.databus.trialSkinId === sk.id;
      const hasAd = this.canOfferRewardedAd();
      if (owned || equipped) {
        const btn = { x: mx + mw - 102, y: ry + 19, w: 78, h: 36, skin: sk };
        this.hitboxes.skins.push(btn);
        drawJellyButton(ctx, btn.x, btn.y, btn.w, btn.h, {
          fill: equipped ? PALETTE.MINT : PALETTE.SKY,
          label: equipped ? '已穿戴' : '穿戴',
          fontSize: 12,
          lip: 3,
        });
      } else if (hasAd) {
        const btnX = mx + mw - 94;
        const trialBtn = { x: btnX, y: ry + 7, w: 72, h: 28, skin: sk };
        const buyBtn = { x: btnX, y: ry + 39, w: 72, h: 28, skin: sk };
        // 已处于试用中：仍绘制“试用中”外观，但不作为点击热区，避免重复触发广告。
        if (!isTrial) this.hitboxes.trialSkins.push(trialBtn);
        this.hitboxes.skins.push(buyBtn);
        drawJellyButton(ctx, trialBtn.x, trialBtn.y, trialBtn.w, trialBtn.h, {
          fill: isTrial ? PALETTE.MINT_LIGHT : PALETTE.YELLOW,
          icon: isTrial ? null : drawTvAdIcon,
          label: isTrial ? '试用中' : this.rewardedActionLabel('看视频试用', true),
          textColor: PALETTE.INK,
          textStrokeWidth: 0,
          fontSize: 10,
          lip: 2,
          radius: 12,
        });
        drawJellyButton(ctx, buyBtn.x, buyBtn.y, buyBtn.w, buyBtn.h, {
          fill: PALETTE.ORANGE,
          icon: drawCoinIcon,
          label: `${sk.cost}`,
          fontSize: 10,
          lip: 2,
          radius: 12,
        });
      } else {
        const buyBtn = { x: mx + mw - 102, y: ry + 19, w: 78, h: 36, skin: sk };
        this.hitboxes.skins.push(buyBtn);
        drawJellyButton(ctx, buyBtn.x, buyBtn.y, buyBtn.w, buyBtn.h, {
          fill: this.getWalletCoins() >= sk.cost ? PALETTE.ORANGE : '#FCA5A5',
          icon: drawCoinIcon,
          label: `${sk.cost}`,
          fontSize: 12,
          lip: 3,
        });
      }
    }

    const closeBtn = { x: SCREEN_WIDTH / 2 - 65, y: my + mh - 48, w: 130, h: 36 };
    this.hitboxes.closeModal = closeBtn;
    drawJellyButton(ctx, closeBtn.x, closeBtn.y, closeBtn.w, closeBtn.h, {
      fill: PALETTE.WHITE,
      label: '关闭',
      textColor: PALETTE.INK,
      textStrokeWidth: 0,
      fontSize: 14,
      lip: 3,
    });
    ctx.restore();
  }

  renderAlmanacModal(ctx) {
    ctx.save();
    ctx.fillStyle = 'rgba(63, 46, 38, 0.62)';
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

    const mw = Math.min(354, SCREEN_WIDTH - 22);
    const mh = 456;
    const mx = (SCREEN_WIDTH - mw) / 2;
    const my = (SCREEN_HEIGHT - mh) / 2;

    drawCartoonCard(ctx, mx, my, mw, mh, { radius: 26, fill: PALETTE.CARD_CREAM, lip: 7, borderWidth: 3.5 });
    drawRibbonHeader(ctx, SCREEN_WIDTH / 2, my + 4, 210, 42, '冒险全图鉴', PALETTE.SKY_LIGHT);

    // 3 Tabs: Towers | Enemies | Relics
    const tabW = (mw - 42) / 3;
    const tTowers = { x: mx + 14, y: my + 50, w: tabW, h: 30 };
    const tEnemies = { x: mx + 21 + tabW, y: my + 50, w: tabW, h: 30 };
    const tRelics = { x: mx + 28 + tabW * 2, y: my + 50, w: tabW, h: 30 };
    this.hitboxes.almTabTowers = tTowers;
    this.hitboxes.almTabEnemies = tEnemies;
    this.hitboxes.almTabRelics = tRelics;

    drawJellyButton(ctx, tTowers.x, tTowers.y, tTowers.w, tTowers.h, {
      fill: this.almanacTab === 'towers' ? PALETTE.MINT_LIGHT : PALETTE.WHITE,
      label: '炮塔科研',
      textColor: PALETTE.INK,
      textStrokeWidth: 0,
      fontSize: 12,
      lip: 2,
    });
    drawJellyButton(ctx, tEnemies.x, tEnemies.y, tEnemies.w, tEnemies.h, {
      fill: this.almanacTab === 'enemies' ? PALETTE.PEACH : PALETTE.WHITE,
      label: '怪物弱点',
      textColor: PALETTE.INK,
      textStrokeWidth: 0,
      fontSize: 12,
      lip: 2,
    });
    drawJellyButton(ctx, tRelics.x, tRelics.y, tRelics.w, tRelics.h, {
      fill: this.almanacTab === 'relics' ? PALETTE.YELLOW : PALETTE.WHITE,
      label: '脑洞秘宝',
      textColor: PALETTE.INK,
      textStrokeWidth: 0,
      fontSize: 12,
      lip: 2,
    });

    let totalPages = 1;
    if (this.almanacTab === 'towers') {
      totalPages = Math.ceil(TOWER_LIST.length / 3);
      const start = (this.almanacPage % totalPages) * 3;
      const slice = TOWER_LIST.slice(start, start + 3);
      for (let i = 0; i < slice.length; i++) {
        const cfg = TOWER_CONFIGS[slice[i]];
        const techLv = this.databus.getTowerTechLevel(cfg.id);
        const techCost = this.databus.getTowerTechCost(cfg.id);
        const ry = my + 90 + i * 98;
        drawCartoonCard(ctx, mx + 14, ry, mw - 28, 88, {
          radius: 18,
          fill: PALETTE.WHITE,
          lip: 3,
          borderWidth: 2.5,
        });

        drawTowerSprite(ctx, cfg.id, 3, mx + 48, ry + 46, 50, { pulse: this.time, hideStars: false });

        ctx.font = `900 14px ${FONT_FAMILY}`;
        ctx.fillStyle = PALETTE.INK;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${cfg.name} Lv.${techLv}`, mx + 82, ry + 20);

        ctx.font = `700 10px ${FONT_FAMILY}`;
        ctx.fillStyle = '#059669';
        const pct = (techLv - 1) * 8 + (techLv >= 5 ? 10 : 0);
        ctx.fillText(`${cfg.role} · 增伤+${pct}%${techLv >= 5 ? ' (觉醒)' : ''}`, mx + 82, ry + 42);

        ctx.font = `700 10px ${FONT_FAMILY}`;
        ctx.fillStyle = PALETTE.INK_SOFT;
        const shortTag = cfg.tagline.length > 16 ? `${cfg.tagline.slice(0, 15)}..` : cfg.tagline;
        ctx.fillText(techLv >= 4 && techLv < 5 ? 'Lv5觉醒: 射程+0.2 & 伤害+10%' : shortTag, mx + 82, ry + 64);

        const upBtn = { x: mx + mw - 98, y: ry + 26, w: 72, h: 36, towerId: cfg.id };
        this.hitboxes.techUpgrades.push(upBtn);
        const maxTech = this.databus.getMaxTowerTechLevel ? this.databus.getMaxTowerTechLevel() : 8;
        const canAfford = techLv < maxTech && this.getWalletCoins() >= techCost;
        drawJellyButton(ctx, upBtn.x, upBtn.y, upBtn.w, upBtn.h, {
          fill: techLv >= maxTech ? '#CBD5E1' : (canAfford ? PALETTE.MINT : '#FCA5A5'),
          icon: techLv < maxTech ? drawCoinIcon : null,
          label: techLv >= maxTech ? '满级' : `${techCost}`,
          textColor: PALETTE.INK,
          textStrokeWidth: 0,
          fontSize: 12,
          lip: 3,
        });
      }
    } else if (this.almanacTab === 'enemies') {
      const allEnemies = Object.keys(ENEMY_CONFIGS).map((k) => ENEMY_CONFIGS[k]);
      totalPages = Math.ceil(allEnemies.length / 3);
      const start = (this.almanacPage % totalPages) * 3;
      const slice = allEnemies.slice(start, start + 3);
      for (let i = 0; i < slice.length; i++) {
        const ec = slice[i];
        const ry = my + 90 + i * 98;
        drawCartoonCard(ctx, mx + 14, ry, mw - 28, 88, {
          radius: 18,
          fill: PALETTE.WHITE,
          lip: 3,
          borderWidth: 2.5,
        });
        ctx.beginPath();
        ctx.arc(mx + 48, ry + 44, ec.isBoss ? 22 : 18, 0, Math.PI * 2);
        ctx.fillStyle = ec.color;
        ctx.fill();
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = PALETTE.INK;
        ctx.stroke();

        ctx.font = `900 14px ${FONT_FAMILY}`;
        ctx.fillStyle = PALETTE.INK;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${ec.name}${ec.isBoss ? ' [BOSS]' : (ec.flying ? ' [飞行]' : '')}`, mx + 80, ry + 22);

        ctx.font = `700 10px ${FONT_FAMILY}`;
        ctx.fillStyle = '#0284C7';
        ctx.fillText(`生命 ${ec.hp} · 速度 ${ec.speed} · 护甲 ${Math.round((ec.armor || 0) * 100)}%`, mx + 80, ry + 43);

        ctx.font = `700 10px ${FONT_FAMILY}`;
        ctx.fillStyle = PALETTE.INK_SOFT;
        ctx.fillText((ENEMY_TIPS[ec.id] || '').slice(0, 21), mx + 80, ry + 64);
      }
    } else {
      totalPages = Math.ceil(RELIC_POOL.length / 3);
      const start = (this.almanacPage % totalPages) * 3;
      const slice = RELIC_POOL.slice(start, start + 3);
      for (let i = 0; i < slice.length; i++) {
        const rel = slice[i];
        const ry = my + 90 + i * 98;
        drawCartoonCard(ctx, mx + 14, ry, mw - 28, 88, {
          radius: 18,
          fill: rel.color,
          lip: 3,
          borderWidth: 2.5,
        });
        drawRelicIcon(ctx, rel.iconId, mx + 48, ry + 44, 18);

        ctx.font = `900 14px ${FONT_FAMILY}`;
        ctx.fillStyle = PALETTE.INK;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(rel.title, mx + 80, ry + 26);

        ctx.font = `700 11px ${FONT_FAMILY}`;
        ctx.fillStyle = PALETTE.INK_SOFT;
        ctx.fillText(rel.desc.slice(0, 20), mx + 80, ry + 54);
        if (rel.desc.length > 20) {
          ctx.fillText(rel.desc.slice(20, 40), mx + 80, ry + 70);
        }
      }
    }

    const pageBtn = { x: mx + 24, y: my + mh - 50, w: 130, h: 36, totalPages };
    const closeBtn = { x: mx + mw - 154, y: my + mh - 50, w: 130, h: 36 };
    this.hitboxes.almanacPageBtn = pageBtn;
    this.hitboxes.closeModal = closeBtn;

    drawJellyButton(ctx, pageBtn.x, pageBtn.y, pageBtn.w, pageBtn.h, {
      fill: PALETTE.YELLOW,
      label: `翻页 (${(this.almanacPage % totalPages) + 1}/${totalPages})`,
      textColor: PALETTE.INK,
      textStrokeWidth: 0,
      fontSize: 13,
      lip: 3,
    });
    drawJellyButton(ctx, closeBtn.x, closeBtn.y, closeBtn.w, closeBtn.h, {
      fill: PALETTE.WHITE,
      label: '关闭',
      textColor: PALETTE.INK,
      textStrokeWidth: 0,
      fontSize: 14,
      lip: 3,
    });
    ctx.restore();
  }

  handleTap(x, y) {
    if (this.modal) {
      if (this.hitboxes.closeModal && pointInRect(x, y, this.hitboxes.closeModal)) {
        this.modal = null;
        this.audio.play('pop', 50);
        return;
      }
      if (this.modal === 'wardrobe') {
        for (let i = 0; i < this.hitboxes.trialSkins.length; i++) {
          const item = this.hitboxes.trialSkins[i];
          if (pointInRect(x, y, item)) {
            if (this.databus.trialSkinId === item.skin.id) return;
            this.adManager.showRewarded(`skin_trial_${item.skin.id}`, () => {
              this.databus.trialSkinId = item.skin.id;
              this.audio.play('victory', 80);
            });
            return;
          }
        }
        for (let i = 0; i < this.hitboxes.skins.length; i++) {
          const item = this.hitboxes.skins[i];
          if (pointInRect(x, y, item)) {
            const skinId = item.skin.id;
            const cost = item.skin.cost || 0;
            if (this.isOnlineMode() && this.network && typeof this.network.unlockOrEquipSkin === 'function') {
              // 在线：由服务端校验余额、扣费并解锁/穿戴，成功后才应用权威 profile
              this.network.unlockOrEquipSkin(this.databus, skinId).then((res) => {
                const ok = Boolean(res && res.ok);
                this.audio.play(ok ? 'upgrade' : 'ouch', 80);
                if (!ok) this.showToastSafe(`${formatNetworkError(res, '购买或穿戴失败')}（余额未变化）`);
              }).catch(() => {
                this.audio.play('ouch', 80);
                this.showToastSafe('网络异常，购买未完成，余额未变化');
              });
            } else {
              // 离线单机：只能使用离线钱包 offlineCoins
              const ok = this.databus.unlockOrEquipSkin(skinId, cost);
              this.audio.play(ok ? 'upgrade' : 'ouch', 80);
              if (!ok) {
                this.showToastSafe(this.databus.getOfflineCoins() >= cost ? '穿戴失败，请重试' : '离线钱包金币不足');
              }
            }
            return;
          }
        }
      } else if (this.modal === 'almanac') {
        if (this.hitboxes.almTabTowers && pointInRect(x, y, this.hitboxes.almTabTowers)) {
          this.almanacTab = 'towers';
          this.almanacPage = 0;
          this.audio.play('pop', 50);
          return;
        }
        if (this.hitboxes.almTabEnemies && pointInRect(x, y, this.hitboxes.almTabEnemies)) {
          this.almanacTab = 'enemies';
          this.almanacPage = 0;
          this.audio.play('pop', 50);
          return;
        }
        if (this.hitboxes.almTabRelics && pointInRect(x, y, this.hitboxes.almTabRelics)) {
          this.almanacTab = 'relics';
          this.almanacPage = 0;
          this.audio.play('pop', 50);
          return;
        }
        const ups = this.hitboxes.techUpgrades || [];
        for (let i = 0; i < ups.length; i++) {
          if (pointInRect(x, y, ups[i])) {
            const towerId = ups[i].towerId;
            if (this.isOnlineMode() && this.network && typeof this.network.upgradeTowerTech === 'function') {
              // 在线：服务端校验并扣费，成功后 profile 覆盖权威余额
              this.network.upgradeTowerTech(this.databus, towerId).then((res) => {
                const ok = Boolean(res && res.ok);
                this.audio.play(ok ? 'upgrade' : 'ouch', 80);
                if (!ok) this.showToastSafe(`${formatNetworkError(res, '科研升级失败')}（余额未变化）`);
              }).catch(() => {
                this.audio.play('ouch', 80);
                this.showToastSafe('网络异常，科研升级未完成，余额未变化');
              });
            } else {
              const ok = this.databus.upgradeTowerTech(towerId);
              this.audio.play(ok ? 'upgrade' : 'ouch', 80);
              if (!ok) {
                this.showToastSafe(this.databus.getOfflineCoins() >= this.databus.getTowerTechCost(towerId) ? '已满级或暂不可升级' : '离线钱包金币不足');
              }
            }
            return;
          }
        }
        if (this.hitboxes.almanacPageBtn && pointInRect(x, y, this.hitboxes.almanacPageBtn)) {
          const tp = this.hitboxes.almanacPageBtn.totalPages || 2;
          this.almanacPage = (this.almanacPage + 1) % tp;
          this.audio.play('pop', 50);
        }
      } else if (this.modal === 'daily') {
        if (this.hitboxes.dailyTabBtn && pointInRect(x, y, this.hitboxes.dailyTabBtn)) {
          this.dailyTab = 'daily';
          this.audio.play('pop', 50);
          return;
        }
        if (this.hitboxes.achieveTabBtn && pointInRect(x, y, this.hitboxes.achieveTabBtn)) {
          this.dailyTab = 'achieve';
          this.audio.play('pop', 50);
          return;
        }
        if (this.dailyTab === 'achieve') {
          const cList = this.hitboxes.achieveClaims || [];
          for (let i = 0; i < cList.length; i++) {
            const item = cList[i];
            if (pointInRect(x, y, item)) {
              const prog = item.ach.getProgress(this.databus);
              if (prog.cur < prog.target) {
                this.audio.play('ouch', 80);
                return;
              }
              if (this.isOnlineMode() && this.network && typeof this.network.claimAchievement === 'function') {
                // 在线：服务端校验进度并入账，成功后 applyServerProfile 更新权威金币与已领取列表
                this.network.claimAchievement(this.databus, item.ach.id).then((res) => {
                  const ok = Boolean(res && res.ok);
                  this.audio.play(ok ? 'victory' : 'ouch', 80);
                  if (ok) this.showToastSafe(`成就奖励 +${item.ach.rewardCoins} 已到账`);
                  else this.showToastSafe(formatNetworkError(res, '成就领取失败，奖励未发放'));
                }).catch(() => {
                  this.audio.play('ouch', 80);
                  this.showToastSafe('网络异常，成就领取未完成');
                });
              } else if (this.databus.claimAchievement(item.ach.id, item.ach.rewardCoins)) {
                // 离线单机：成就奖励进入离线钱包
                this.audio.play('victory', 60);
                this.showToastSafe(`离线领取成就 +${item.ach.rewardCoins} 离线金币`);
              } else {
                this.audio.play('ouch', 80);
              }
              return;
            }
          }
          if (this.hitboxes.achievePageBtn && pointInRect(x, y, this.hitboxes.achievePageBtn)) {
            const tp = Math.max(1, Math.ceil(ACHIEVEMENT_LIST.length / 3));
            this.achievePage = (this.achievePage + 1) % tp;
            this.audio.play('pop', 50);
          }
          return;
        }
        const pendingCheckin = typeof this.databus.getPendingAdIntent === 'function'
          ? this.databus.getPendingAdIntent('daily_checkin_3x')
          : null;
        if (pendingCheckin && this.hitboxes.dailyClaimAd && pointInRect(x, y, this.hitboxes.dailyClaimAd)) {
          if (this.claimingCheckin) return;
          this.showToastSafe('广告奖励同步中，稍后自动到账');
          if (this.network && typeof this.network.reconcilePendingAdIntents === 'function') {
            Promise.resolve(this.network.reconcilePendingAdIntents(this.databus)).then((result) => {
              if (!result) return;
              if (Array.isArray(result.recovered) && result.recovered.length) {
                this.showToastSafe('广告奖励已到账');
                this.onAdRewardsReconciled(result);
                return;
              }
              const terminal = Array.isArray(result.terminal) ? result.terminal : [];
              for (let i = 0; i < terminal.length; i++) {
                const item = terminal[i];
                if (item && item.placement === 'daily_checkin_3x') {
                  this.showToastSafe('该广告奖励已失效，请重新尝试');
                  break;
                }
              }
            }).catch(() => {});
          }
          return;
        }
        if (!this.databus.canCheckinToday() || this.claimingCheckin) return;

        // 普通签到：登录进行中先等待，避免把离线签到日期写死导致当天在线签到被锁。
        if (this.hitboxes.dailyClaim && pointInRect(x, y, this.hitboxes.dailyClaim)) {
          if (this.isAuthPending()) {
            this.showToastSafe('正在连接服务器，请稍候再签到');
            return;
          }
          if (this.isOnlineMode() && this.network && typeof this.network.claimCheckin === 'function') {
            this.claimingCheckin = true;
            const requestId = this.network.makeRequestId ? this.network.makeRequestId('chk') : undefined;
            this.network.claimCheckin(this.databus, { withAd: false, requestId }).then((res) => {
              this.claimingCheckin = false;
              if (res && res.ok) {
                this.audio.play('coin', 50);
                const gained = (typeof res.rewardCoins === 'number')
                  ? res.rewardCoins
                  : ((typeof res.coins === 'number') ? res.coins : null);
                this.showToastSafe(gained !== null ? `签到成功 +${gained} 萝卜币` : '签到成功，奖励已到账');
              } else if (res && res.alreadyClaimed) {
                // 服务端确认今日已领取：profile 已由网络层同步，不再发任何奖励
                this.audio.play('coin', 50);
                this.showToastSafe('今日已签到，奖励不重复发放');
              } else if (isLocalWalletFailure(res)) {
                // 请求发出前就离线/未登录：改走离线单机钱包
                this.offlineCheckin();
              } else {
                this.showToastSafe(formatNetworkError(res, '签到失败，请稍后重试'));
                if (this.network && typeof this.network.refreshProfile === 'function') {
                  this.network.refreshProfile(this.databus);
                }
              }
            }).catch(() => {
              this.claimingCheckin = false;
              this.showToastSafe('签到失败，请稍后重试');
            });
          } else {
            this.offlineCheckin();
          }
          return;
        }

        // 3 倍广告签到：仅在线可用；展示前由 AdManager 创建 SSV intent，完播后以服务端确认为准
        if (this.hitboxes.dailyClaimAd && pointInRect(x, y, this.hitboxes.dailyClaimAd)) {
          if (this.isAuthPending()) {
            this.showToastSafe('正在连接服务器，请稍候再试');
            return;
          }
          if (!this.isOnlineMode()) {
            this.showToastSafe('离线模式不支持广告签到，请使用普通签到');
            return;
          }
          this.claimingCheckin = true;
          this.adManager.showRewarded('daily_checkin_3x', (payload) => {
            const adIntentId = payload && payload.adIntentId ? payload.adIntentId : '';
            if (!adIntentId) {
              this.claimingCheckin = false;
              this.showToastSafe('缺少广告凭证，广告签到奖励未发放');
              return;
            }
            const requestId = this.network && this.network.makeRequestId ? this.network.makeRequestId('chk') : undefined;
            // claimCheckin 内部对 202 pending 轮询服务端（约 800ms/次，最多 15s），只有 ok 才算到账
            Promise.resolve(this.network.claimCheckin(this.databus, { withAd: true, adIntentId, requestId })).then((res) => {
              this.claimingCheckin = false;
              if (res && res.ok) {
                this.audio.play('victory', 50);
                this.showToastSafe('3 倍签到奖励已到账');
              } else {
                // 未确认/离线/拒绝：绝不当成功、不发离线金币；刷新权威 profile 以防 SSV 延迟到账
                if (this.databus.getPendingAdIntent && this.databus.getPendingAdIntent('daily_checkin_3x')) {
                  this.showToastSafe('广告奖励同步中，稍后自动到账');
                } else {
                  this.showToastSafe(formatNetworkError(res, '广告奖励尚未确认到账，请稍后重试'));
                }
                if (this.network && typeof this.network.refreshProfile === 'function') {
                  this.network.refreshProfile(this.databus);
                }
              }
            }).catch(() => {
              this.claimingCheckin = false;
              if (this.databus.getPendingAdIntent && this.databus.getPendingAdIntent('daily_checkin_3x')) {
                this.showToastSafe('广告奖励同步中，稍后自动到账');
              } else {
                this.showToastSafe('广告奖励确认失败，请稍后重试');
              }
            });
          }, () => {
            // 广告取消 / intent 预检失败：复位状态，不发奖
            this.claimingCheckin = false;
          });
          return;
        }
      } else if (this.modal === 'leaderboard') {
        if (this.hitboxes.lbTabWeekly && pointInRect(x, y, this.hitboxes.lbTabWeekly)) {
          this.leaderboardTab = 'weekly';
          this.audio.play('pop', 50);
          if (this.network) this.network.fetchLeaderboard(this.databus, 'weekly');
          return;
        }
        if (this.hitboxes.lbTabPermanent && pointInRect(x, y, this.hitboxes.lbTabPermanent)) {
          this.leaderboardTab = 'permanent';
          this.audio.play('pop', 50);
          if (this.network) this.network.fetchLeaderboard(this.databus, 'permanent');
          return;
        }
        if (this.hitboxes.changeNick && pointInRect(x, y, this.hitboxes.changeNick)) {
          const idx = FUNNY_NICKNAMES.indexOf(this.databus.save.nickname);
          const nextNick = FUNNY_NICKNAMES[(idx + 1) % FUNNY_NICKNAMES.length];
          this.databus.save.nickname = nextNick;
          this.databus.persist();
          this.audio.play('pop', 60);
          if (this.network) {
            this.network.syncProgress(this.databus).then(() => {
              this.network.fetchLeaderboard(this.databus, this.leaderboardTab);
            });
          }
          return;
        }
        if (this.hitboxes.startEndless && pointInRect(x, y, this.hitboxes.startEndless)) {
          this.modal = null;
          this.audio.startBgm();
          this.audio.play('upgrade', 60);
          if (this.onStartEndless) this.onStartEndless();
        }
      }
      return;
    }

    if (this.hitboxes.mute && pointInRect(x, y, this.hitboxes.mute)) {
      const m = this.databus.toggleMute();
      this.audio.setMuted(m);
      return;
    }
    if (this.hitboxes.leaderboard && pointInRect(x, y, this.hitboxes.leaderboard)) {
      this.modal = 'leaderboard';
      this.audio.play('pop', 50);
      if (this.network) this.network.fetchLeaderboard(this.databus, this.leaderboardTab);
      return;
    }
    if (this.hitboxes.daily && pointInRect(x, y, this.hitboxes.daily)) {
      this.modal = 'daily';
      this.audio.play('pop', 50);
      return;
    }

    if (this.hitboxes.mascot && pointInRect(x, y, this.hitboxes.mascot)) {
      this.carrotBounce = 1;
      this.quipIdx = (this.quipIdx + 1) % HERO_QUIPS.length;
      this.audio.play('pop', 80);
      return;
    }

    if (this.hitboxes.prevChapter && pointInRect(x, y, this.hitboxes.prevChapter)) {
      this.chapterIdx = (this.chapterIdx + CHAPTER_IDS.length - 1) % CHAPTER_IDS.length;
      this.audio.play('pop', 50);
      return;
    }
    if (this.hitboxes.nextChapter && pointInRect(x, y, this.hitboxes.nextChapter)) {
      this.chapterIdx = (this.chapterIdx + 1) % CHAPTER_IDS.length;
      this.audio.play('pop', 50);
      return;
    }
    if (this.hitboxes.openChapter && pointInRect(x, y, this.hitboxes.openChapter)) {
      this.audio.play('pop', 50);
      this.onOpenStages(this.chapterIdx);
      return;
    }

    if (this.hitboxes.start && pointInRect(x, y, this.hitboxes.start)) {
      this.audio.startBgm();
      this.audio.play('pop', 60);
      this.onOpenStages(this.chapterIdx);
      return;
    }

    if (this.hitboxes.wardrobe && pointInRect(x, y, this.hitboxes.wardrobe)) {
      this.modal = 'wardrobe';
      this.audio.play('pop', 50);
      return;
    }

    if (this.hitboxes.almanac && pointInRect(x, y, this.hitboxes.almanac)) {
      this.modal = 'almanac';
      this.audio.play('pop', 50);
    }
  }
}
