import { PALETTE, FONT_FAMILY } from '../config/theme';
import { drawOutlinedText, drawRibbonHeader } from '../ui/kit';

const MAX_PARTICLES = 180;
const MAX_TEXTS = 40;
const MAX_COINS = 32;

export default class ParticleSystem {
  constructor() {
    this.particles = [];
    this.texts = [];
    this.flyingCoins = [];
    this.bannerText = '';
    this.bannerTimer = 0;
    this.freezeScreenTimer = 0;
    this.nukeFlashTimer = 0;
  }

  clear() {
    this.particles.length = 0;
    this.texts.length = 0;
    this.flyingCoins.length = 0;
    this.bannerText = '';
    this.bannerTimer = 0;
    this.freezeScreenTimer = 0;
    this.nukeFlashTimer = 0;
  }

  burst(x, y, color, count) {
    const n = count || 8;
    for (let i = 0; i < n; i++) {
      if (this.particles.length >= MAX_PARTICLES) {
        this.particles.shift();
      }
      const ang = (Math.PI * 2 * i) / n + Math.random() * 0.5;
      const spd = 45 + Math.random() * 110;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 30,
        r: 3 + Math.random() * 4,
        color,
        life: 0.36 + Math.random() * 0.22,
        maxLife: 0.58,
      });
    }
  }

  spawnFloatingText(x, y, text, color, size) {
    if (this.texts.length >= MAX_TEXTS) {
      this.texts.shift();
    }
    this.texts.push({
      x,
      y,
      vy: -38,
      text,
      color: color || PALETTE.WHITE,
      size: size || 13,
      life: 0.85,
      maxLife: 0.85,
    });
  }

  spawnFlyingCoins(x, y, targetX, targetY, count) {
    const n = Math.min(count || 4, 8);
    for (let i = 0; i < n; i++) {
      if (this.flyingCoins.length >= MAX_COINS) {
        this.flyingCoins.shift();
      }
      this.flyingCoins.push({
        startX: x + (Math.random() - 0.5) * 18,
        startY: y + (Math.random() - 0.5) * 18,
        targetX,
        targetY,
        t: -i * 0.05,
        dur: 0.55,
      });
    }
  }

  showBanner(text, duration) {
    this.bannerText = text;
    this.bannerTimer = duration || 1.7;
  }

  triggerFreezeOverlay(duration) {
    this.freezeScreenTimer = Math.max(this.freezeScreenTimer, duration);
  }

  triggerNukeFlash() {
    this.nukeFlashTimer = 0.45;
  }

  update(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 260 * dt;
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }

    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.y += t.vy * dt;
      t.life -= dt;
      if (t.life <= 0) this.texts.splice(i, 1);
    }

    for (let i = this.flyingCoins.length - 1; i >= 0; i--) {
      const c = this.flyingCoins[i];
      c.t += dt;
      if (c.t >= c.dur) this.flyingCoins.splice(i, 1);
    }

    if (this.bannerTimer > 0) this.bannerTimer = Math.max(0, this.bannerTimer - dt);
    if (this.freezeScreenTimer > 0) this.freezeScreenTimer = Math.max(0, this.freezeScreenTimer - dt);
    if (this.nukeFlashTimer > 0) this.nukeFlashTimer = Math.max(0, this.nukeFlashTimer - dt);
  }

  render(ctx, width, height) {
    // Freeze screen rim
    if (this.freezeScreenTimer > 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.72)';
      ctx.lineWidth = 14;
      ctx.strokeRect(0, 0, width, height);
      ctx.fillStyle = 'rgba(196, 231, 255, 0.14)';
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    // Particles
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      ctx.restore();
    }

    // Flying coins
    for (let i = 0; i < this.flyingCoins.length; i++) {
      const c = this.flyingCoins[i];
      if (c.t < 0) continue;
      const u = Math.min(1, c.t / c.dur);
      const ease = 1 - Math.pow(1 - u, 2);
      const arc = Math.sin(u * Math.PI) * -42;
      const cx = c.startX + (c.targetX - c.startX) * ease;
      const cy = c.startY + (c.targetY - c.startY) * ease + arc;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, 8, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.YELLOW;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      ctx.restore();
    }

    // Floating texts
    for (let i = 0; i < this.texts.length; i++) {
      const t = this.texts[i];
      ctx.save();
      ctx.globalAlpha = Math.min(1, (t.life / t.maxLife) * 1.4);
      drawOutlinedText(ctx, t.text, t.x, t.y, {
        size: t.size,
        fill: t.color,
        stroke: PALETTE.INK,
        lineWidth: 3,
      });
      ctx.restore();
    }

    // Nuke flash
    if (this.nukeFlashTimer > 0) {
      ctx.save();
      ctx.fillStyle = `rgba(255, 245, 210, ${Math.min(0.85, this.nukeFlashTimer * 2)})`;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    // Wave / event banner
    if (this.bannerTimer > 0 && this.bannerText) {
      const alpha = this.bannerTimer < 0.35 ? this.bannerTimer / 0.35 : 1;
      ctx.save();
      ctx.globalAlpha = alpha;
      drawRibbonHeader(ctx, width / 2, height * 0.25, Math.min(280, width - 56), 44, this.bannerText, PALETTE.YELLOW);
      ctx.restore();
    }
  }
}
