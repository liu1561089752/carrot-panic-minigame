import { SCREEN_WIDTH, SCREEN_HEIGHT, HUD_TOP, SAFE_BOTTOM } from '../render';
import { PALETTE, CHAPTER_THEMES, CHAPTER_IDS, FONT_FAMILY } from '../config/theme';
import { getLevelsByChapter, getLevelById } from '../config/levels';
import {
  drawCartoonCard,
  drawJellyButton,
  drawResourcePill,
  drawCoinIcon,
  drawStarIcon,
  drawMiniCarrotIcon,
  drawOutlinedText,
  pointInRect,
} from '../ui/kit';
import {
  drawBackArrowIcon,
  drawChevronIcon,
  drawLockIcon,
  drawPlayIcon,
  drawTvAdIcon,
} from '../ui/icons';

export default class StageSelectScene {
  constructor(initialChapterIdx, databus, adManager, audio, onBackHome, onStartLevel, network) {
    this.chapterIdx = initialChapterIdx || 0;
    this.databus = databus;
    this.adManager = adManager;
    this.audio = audio;
    this.network = network || null;
    this.onBackHome = onBackHome;
    this.onStartLevel = onStartLevel;
    this.time = 0;
    this.hitboxes = {};
  }

  /** 在线会话显示服务端权威余额；离线/未登录显示离线单机钱包 */
  getWalletCoins() {
    const online = Boolean(
      this.network &&
      typeof this.network.isOnlineSession === 'function' &&
      this.network.isOnlineSession()
    );
    if (this.databus && typeof this.databus.getCoins === 'function') return this.databus.getCoins(online);
    const save = (this.databus && this.databus.save) || {};
    return online ? (save.coins || 0) : (save.offlineCoins || 0);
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

  rewardedActionLabel(baseLabel) {
    const ad = this.adManager;
    if (ad && typeof ad.isRewardedAvailable === 'function' && !ad.isRewardedAvailable()) {
      return this.isRewardedLoadingForUi() ? '广告加载中...' : '点击加载广告';
    }
    return baseLabel;
  }

  update(dt) {
    this.time += dt;
  }

  render(ctx) {
    const chId = CHAPTER_IDS[this.chapterIdx] || CHAPTER_IDS[0];
    const theme = CHAPTER_THEMES[chId] || CHAPTER_THEMES.meadow;
    const chLevels = getLevelsByChapter(this.chapterIdx);

    // Soft chapter gradient backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, SCREEN_HEIGHT);
    grad.addColorStop(0, theme.bgTop);
    grad.addColorStop(1, theme.bgBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

    this.renderDecor(ctx, theme);
    this.hitboxes = { nodes: [] };

    // Top bar below WeChat capsule
    const topY = HUD_TOP;
    const backRect = { x: 14, y: topY, w: 42, h: 42 };
    this.hitboxes.back = backRect;
    drawJellyButton(ctx, backRect.x, backRect.y, backRect.w, backRect.h, {
      fill: PALETTE.WHITE,
      icon: drawBackArrowIcon,
      lip: 4,
      radius: 21,
    });

    const titleW = Math.min(230, SCREEN_WIDTH - 120);
    const titleX = (SCREEN_WIDTH - titleW) / 2;
    drawCartoonCard(ctx, titleX, topY, titleW, 42, {
      radius: 21,
      fill: PALETTE.WHITE,
      lip: 4,
      borderWidth: 3,
    });
    ctx.font = `900 15px ${FONT_FAMILY}`;
    ctx.fillStyle = PALETTE.INK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`第${this.chapterIdx + 1}章 · ${theme.name}`, SCREEN_WIDTH / 2, topY + 21);

    // Chapter switch arrows flanking the Coins pill
    const subRowY = topY + 50;
    const leftArrow = { x: 14, y: subRowY, w: 38, h: 34 };
    const rightArrow = { x: SCREEN_WIDTH - 52, y: subRowY, w: 38, h: 34 };
    this.hitboxes.prevChapter = leftArrow;
    this.hitboxes.nextChapter = rightArrow;

    drawJellyButton(ctx, leftArrow.x, leftArrow.y, leftArrow.w, leftArrow.h, {
      fill: PALETTE.WHITE,
      icon: (c, cx, cy, r) => drawChevronIcon(c, cx, cy, r * 0.85, 'left'),
      lip: 3,
      radius: 17,
    });
    drawJellyButton(ctx, rightArrow.x, rightArrow.y, rightArrow.w, rightArrow.h, {
      fill: PALETTE.WHITE,
      icon: (c, cx, cy, r) => drawChevronIcon(c, cx, cy, r * 0.85, 'right'),
      lip: 3,
      radius: 17,
    });

    const coinW = 114;
    drawResourcePill(
      ctx,
      (SCREEN_WIDTH - coinW) / 2,
      subRowY,
      coinW,
      34,
      PALETTE.WHITE,
      drawCoinIcon,
      `${this.getWalletCoins()}`
    );

    // Winding 6-node serpentine path
    const bottomH = 54;
    const bottomY = SCREEN_HEIGHT - SAFE_BOTTOM - bottomH - 12;
    const infoCardH = 82;
    const infoCardY = bottomY - infoCardH - 10;
    const mapTop = subRowY + 46;
    const mapBottom = infoCardY - 12;

    const row1Y = mapTop + (mapBottom - mapTop) * 0.24;
    const row2Y = mapTop + (mapBottom - mapTop) * 0.72;
    const nodePositions = [
      { x: SCREEN_WIDTH * 0.21, y: row1Y },
      { x: SCREEN_WIDTH * 0.50, y: row1Y - 10 },
      { x: SCREEN_WIDTH * 0.79, y: row1Y },
      { x: SCREEN_WIDTH * 0.79, y: row2Y },
      { x: SCREEN_WIDTH * 0.50, y: row2Y + 10 },
      { x: SCREEN_WIDTH * 0.21, y: row2Y },
    ];

    for (let i = 0; i < chLevels.length - 1; i++) {
      this.drawCobbleTrail(ctx, nodePositions[i], nodePositions[i + 1]);
    }

    for (let li = 0; li < chLevels.length; li++) {
      const lvCfg = chLevels[li];
      const levelId = lvCfg.id;
      const pos = nodePositions[li];
      const unlocked = this.databus.isLevelUnlocked(levelId);
      const stat = this.databus.save.levelStats[String(levelId)];
      const isSelected = this.databus.selectedLevelId === levelId;
      const cleared = Boolean(stat && stat.cleared);

      const nodeR = isSelected ? 34 : 30;
      this.hitboxes.nodes.push({
        x: pos.x - nodeR - 6,
        y: pos.y - nodeR - 6,
        w: (nodeR + 6) * 2,
        h: (nodeR + 6) * 2 + 20,
        levelId,
        unlocked,
      });

      ctx.save();
      if (isSelected && unlocked) {
        const pulseR = nodeR + 8 + Math.sin(this.time * 4) * 2.5;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, pulseR, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(249, 115, 22, 0.55)';
        ctx.lineWidth = 3.5;
        ctx.stroke();
      }

      // Shadow
      ctx.beginPath();
      ctx.arc(pos.x, pos.y + 5, nodeR, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.INK;
      ctx.fill();

      // Circle
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, nodeR, 0, Math.PI * 2);
      ctx.fillStyle = !unlocked ? '#E2E8F0' : (isSelected ? PALETTE.ORANGE : (cleared ? PALETTE.MINT_LIGHT : PALETTE.WHITE));
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();

      if (unlocked) {
        drawOutlinedText(ctx, `${this.chapterIdx + 1}-${li + 1}`, pos.x, pos.y - 6, {
          size: 16,
          fill: isSelected ? PALETTE.WHITE : PALETTE.INK,
          stroke: isSelected ? PALETTE.INK : PALETTE.WHITE,
          lineWidth: isSelected ? 3 : 0,
        });

        const stars = stat ? (stat.stars || 0) : 0;
        for (let s = 0; s < 3; s++) {
          drawStarIcon(ctx, pos.x + (s - 1) * 13, pos.y + 13, 5.5, s < stars);
        }

        if (stat && stat.goldenCarrot) {
          ctx.beginPath();
          ctx.arc(pos.x + nodeR * 0.72, pos.y - nodeR * 0.72, 11, 0, Math.PI * 2);
          ctx.fillStyle = PALETTE.ORANGE;
          ctx.fill();
          ctx.lineWidth = 2.2;
          ctx.strokeStyle = PALETTE.INK;
          ctx.stroke();
          drawMiniCarrotIcon(ctx, pos.x + nodeR * 0.72, pos.y - nodeR * 0.72, 6.5, 'gold');
        }
      } else {
        drawLockIcon(ctx, pos.x, pos.y - 6, 10);
        ctx.font = `800 11px ${FONT_FAMILY}`;
        ctx.fillStyle = '#64748B';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${this.chapterIdx + 1}-${li + 1}`, pos.x, pos.y + 14);
      }

      // Compact title pill below circle
      const shortName = lvCfg.name.split(' · ')[1] || lvCfg.name;
      const pillW = Math.min(100, shortName.length * 10 + 16);
      drawCartoonCard(ctx, pos.x - pillW / 2, pos.y + nodeR + 6, pillW, 22, {
        radius: 11,
        fill: PALETTE.WHITE,
        lip: 2,
        borderWidth: 2,
        gloss: false,
      });
      ctx.font = `800 10px ${FONT_FAMILY}`;
      ctx.fillStyle = unlocked ? PALETTE.INK : '#64748B';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(shortName.slice(0, 8), pos.x, pos.y + nodeR + 17);
      ctx.restore();
    }

    // Selected level brief + optional Pre-Battle Ad Supply toggle
    const selLv = getLevelById(this.databus.selectedLevelId);
    const viewingLockedChap = selLv.chapterIndex !== this.chapterIdx;
    const cardX = 16;
    const cardW = SCREEN_WIDTH - 32;
    drawCartoonCard(ctx, cardX, infoCardY, cardW, infoCardH, {
      radius: 20,
      fill: PALETTE.CARD_CREAM,
      lip: 4,
      borderWidth: 2.8,
    });

    ctx.font = `900 14px ${FONT_FAMILY}`;
    ctx.fillStyle = PALETTE.INK;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      viewingLockedChap ? `本章待解锁 · 当前选关 ${selLv.chapterIndex + 1}-${selLv.levelInChapter}` : selLv.name,
      cardX + 14,
      infoCardY + 22
    );

    const hasAd = this.canOfferRewardedAd();
    ctx.font = `700 11px ${FONT_FAMILY}`;
    ctx.fillStyle = PALETTE.INK_SOFT;
    ctx.fillText(selLv.desc.slice(0, hasAd ? 22 : 28), cardX + 14, infoCardY + 46);
    ctx.fillText(`${selLv.waves.length}波来袭 · 初始金币 ${selLv.startGold}`, cardX + 14, infoCardY + 66);

    if (hasAd) {
      const armed = Boolean(this.databus.pendingStartSupply);
      const supRect = { x: cardX + cardW - 118, y: infoCardY + 18, w: 106, h: 46 };
      this.hitboxes.supplyBtn = supRect;
      drawJellyButton(ctx, supRect.x, supRect.y, supRect.w, supRect.h, {
        fill: armed ? PALETTE.MINT_LIGHT : PALETTE.YELLOW,
        icon: armed ? null : drawTvAdIcon,
        label: armed ? '开局补给就绪' : this.rewardedActionLabel('看视频随机秘宝'),
        textColor: PALETTE.INK,
        textStrokeWidth: 0,
        fontSize: 10,
        lip: 3,
        radius: 14,
      });
    } else {
      this.hitboxes.supplyBtn = null;
    }

    // Bottom primary CTA
    const ctaW = SCREEN_WIDTH - 48;
    const ctaRect = { x: 24, y: bottomY, w: ctaW, h: bottomH };
    this.hitboxes.enterLevel = ctaRect;
    drawJellyButton(ctx, ctaRect.x, ctaRect.y, ctaRect.w, ctaRect.h, {
      fill: PALETTE.ORANGE,
      icon: (c, cx, cy, r) => drawPlayIcon(c, cx, cy, r * 0.88, PALETTE.WHITE, 'none'),
      label: `进入 ${selLv.chapterIndex + 1}-${selLv.levelInChapter}`,
      fontSize: 18,
      lip: 6,
      radius: 27,
    });
  }

  drawCobbleTrail(ctx, a, b) {
    const steps = 5;
    for (let i = 1; i < steps; i++) {
      const u = i / steps;
      const x = a.x + (b.x - a.x) * u;
      const y = a.y + (b.y - a.y) * u;
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.CARD_CREAM;
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      ctx.restore();
    }
  }

  renderDecor(ctx, theme) {
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.beginPath();
    ctx.arc(55, 190, 26, 0, Math.PI * 2);
    ctx.arc(82, 184, 32, 0, Math.PI * 2);
    ctx.arc(108, 192, 22, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(SCREEN_WIDTH - 40, 250, 24, 0, Math.PI * 2);
    ctx.arc(SCREEN_WIDTH - 70, 245, 30, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, SCREEN_HEIGHT - 95);
    ctx.quadraticCurveTo(SCREEN_WIDTH * 0.5, SCREEN_HEIGHT - 145, SCREEN_WIDTH, SCREEN_HEIGHT - 95);
    ctx.lineTo(SCREEN_WIDTH, SCREEN_HEIGHT);
    ctx.lineTo(0, SCREEN_HEIGHT);
    ctx.closePath();
    ctx.fillStyle = theme.grassA;
    ctx.globalAlpha = 0.45;
    ctx.fill();
    ctx.restore();
  }

  handleTap(x, y) {
    if (this.hitboxes.back && pointInRect(x, y, this.hitboxes.back)) {
      this.audio.play('pop', 50);
      this.onBackHome();
      return;
    }

    const totalChapters = CHAPTER_IDS.length;
    if (this.hitboxes.prevChapter && pointInRect(x, y, this.hitboxes.prevChapter)) {
      this.chapterIdx = (this.chapterIdx + totalChapters - 1) % totalChapters;
      const chLevels = getLevelsByChapter(this.chapterIdx);
      if (chLevels.length > 0 && this.databus.isLevelUnlocked(chLevels[0].id)) {
        this.databus.selectedLevelId = chLevels[0].id;
      }
      this.audio.play('pop', 50);
      return;
    }

    if (this.hitboxes.nextChapter && pointInRect(x, y, this.hitboxes.nextChapter)) {
      this.chapterIdx = (this.chapterIdx + 1) % totalChapters;
      const chLevels = getLevelsByChapter(this.chapterIdx);
      if (chLevels.length > 0 && this.databus.isLevelUnlocked(chLevels[0].id)) {
        this.databus.selectedLevelId = chLevels[0].id;
      }
      this.audio.play('pop', 50);
      return;
    }

    if (this.hitboxes.supplyBtn && pointInRect(x, y, this.hitboxes.supplyBtn)) {
      if (!this.databus.pendingStartSupply && this.adManager) {
        this.adManager.showRewarded('prebattle_supply', () => {
          this.databus.pendingStartSupply = true;
          this.audio.play('victory', 60);
        });
      }
      return;
    }

    const nodes = this.hitboxes.nodes || [];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (pointInRect(x, y, n)) {
        if (n.unlocked) {
          this.databus.selectedLevelId = n.levelId;
          this.audio.play('pop', 50);
        } else {
          this.audio.play('ouch', 100);
        }
        return;
      }
    }

    if (this.hitboxes.enterLevel && pointInRect(x, y, this.hitboxes.enterLevel)) {
      this.audio.startBgm();
      this.audio.play('upgrade', 80);
      this.onStartLevel(this.databus.selectedLevelId);
    }
  }
}
