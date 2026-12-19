import { PALETTE, FONT_FAMILY } from '../config/theme';
import { roundRectPath } from '../ui/kit';

export default class Obstacle {
  constructor(cfg) {
    this.col = cfg.col;
    this.row = cfg.row;
    this.type = cfg.type;
    this.maxHp = cfg.hp;
    this.hp = cfg.hp;
    this.reward = cfg.reward;
    this.alive = true;
    this.hitFlash = 0;
    this.wobble = 0;
    this.time = Math.random() * 6;
  }

  takeDamage(dmg) {
    if (!this.alive) return false;
    this.hp -= dmg;
    this.hitFlash = 0.1;
    this.wobble = 1;
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      return true;
    }
    return false;
  }

  update(dt) {
    this.time += dt;
    if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt);
    if (this.wobble > 0) this.wobble = Math.max(0, this.wobble - dt * 6);
  }

  render(ctx, x, y, cellSize, isTarget) {
    if (!this.alive) return;
    const r = cellSize * 0.36;
    const shake = this.wobble > 0 ? Math.sin(this.wobble * 24) * 2.5 : 0;

    ctx.save();
    ctx.translate(x + shake, y);

    // Shadow
    ctx.beginPath();
    ctx.ellipse(0, r * 0.82, r * 0.85, r * 0.25, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(63, 46, 38, 0.2)';
    ctx.fill();

    if (this.type === 'mystery_box') {
      const pulse = 1 + Math.sin(this.time * 5) * 0.05;
      ctx.scale(pulse, pulse);
      roundRectPath(ctx, -r * 0.85, -r * 0.78, r * 1.7, r * 1.56, 8);
      ctx.fillStyle = '#F472B6';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();

      // Yellow ribbon cross
      ctx.fillStyle = PALETTE.YELLOW;
      ctx.fillRect(-r * 0.18, -r * 0.76, r * 0.36, r * 1.52);
      ctx.fillRect(-r * 0.83, -r * 0.14, r * 1.66, r * 0.28);

      ctx.font = `900 ${Math.round(r * 0.85)}px ${FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = PALETTE.INK;
      ctx.lineWidth = 3;
      ctx.strokeText('?', 0, 2);
      ctx.fillStyle = PALETTE.WHITE;
      ctx.fillText('?', 0, 2);
    } else if (this.type === 'bomb_barrel') {
      roundRectPath(ctx, -r * 0.72, -r * 0.85, r * 1.44, r * 1.65, 9);
      ctx.fillStyle = '#EF4444';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      // Stripes
      ctx.fillStyle = PALETTE.YELLOW;
      ctx.fillRect(-r * 0.7, -r * 0.22, r * 1.4, r * 0.44);
      ctx.font = `900 ${Math.round(r * 0.48)}px ${FONT_FAMILY}`;
      ctx.fillStyle = PALETTE.INK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('BOOM', 0, 1);
    } else if (this.type === 'chest') {
      roundRectPath(ctx, -r * 0.9, -r * 0.7, r * 1.8, r * 1.4, 8);
      ctx.fillStyle = '#D97706';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      // Gold band + lock
      ctx.fillStyle = PALETTE.YELLOW;
      ctx.fillRect(-r * 0.88, -r * 0.12, r * 1.76, r * 0.24);
      roundRectPath(ctx, -r * 0.22, -r * 0.24, r * 0.44, r * 0.5, 4);
      ctx.fill();
      ctx.stroke();
    } else if (this.type === 'mushroom') {
      // Stem
      roundRectPath(ctx, -r * 0.35, -r * 0.1, r * 0.7, r * 0.88, 6);
      ctx.fillStyle = '#FEF3C7';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      // Cap
      ctx.beginPath();
      ctx.arc(0, -r * 0.05, r * 0.9, Math.PI, 0);
      ctx.quadraticCurveTo(r * 0.9, r * 0.18, 0, r * 0.15);
      ctx.quadraticCurveTo(-r * 0.9, r * 0.18, -r * 0.9, -r * 0.05);
      ctx.closePath();
      ctx.fillStyle = '#FB7185';
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = PALETTE.WHITE;
      ctx.beginPath();
      ctx.arc(-r * 0.35, -r * 0.35, r * 0.18, 0, Math.PI * 2);
      ctx.arc(r * 0.32, -r * 0.42, r * 0.14, 0, Math.PI * 2);
      ctx.fill();
    } else if (this.type === 'lollipop') {
      ctx.fillStyle = PALETTE.WHITE;
      ctx.strokeStyle = PALETTE.INK;
      ctx.lineWidth = 2.2;
      ctx.fillRect(-3, 0, 6, r * 0.85);
      ctx.strokeRect(-3, 0, 6, r * 0.85);
      ctx.beginPath();
      ctx.arc(0, -r * 0.25, r * 0.72, 0, Math.PI * 2);
      ctx.fillStyle = '#F472B6';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -r * 0.25, r * 0.42, 0, Math.PI * 1.5);
      ctx.strokeStyle = PALETTE.WHITE;
      ctx.lineWidth = 3;
      ctx.stroke();
    } else if (this.type === 'cake') {
      roundRectPath(ctx, -r * 0.85, -r * 0.45, r * 1.7, r * 1.2, 8);
      ctx.fillStyle = '#FDE68A';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      roundRectPath(ctx, -r * 0.88, -r * 0.55, r * 1.76, r * 0.48, 8);
      ctx.fillStyle = '#FB7185';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -r * 0.7, r * 0.22, 0, Math.PI * 2);
      ctx.fillStyle = '#EF4444';
      ctx.fill();
      ctx.stroke();
    } else if (this.type === 'ice_barrel') {
      roundRectPath(ctx, -r * 0.72, -r * 0.85, r * 1.44, r * 1.65, 9);
      ctx.fillStyle = '#38BDF8';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      ctx.fillStyle = '#E0F2FE';
      ctx.fillRect(-r * 0.7, -r * 0.22, r * 1.4, r * 0.44);
      ctx.font = `900 ${Math.round(r * 0.48)}px ${FONT_FAMILY}`;
      ctx.fillStyle = PALETTE.INK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('ICE', 0, 1);
    } else if (this.type === 'coral') {
      ctx.fillStyle = '#FB7185';
      ctx.strokeStyle = PALETTE.INK;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(-r * 0.35, -r * 0.15, r * 0.42, 0, Math.PI * 2);
      ctx.arc(r * 0.32, -r * 0.25, r * 0.38, 0, Math.PI * 2);
      ctx.arc(0, r * 0.25, r * 0.48, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (this.type === 'pearl_shell') {
      ctx.beginPath();
      ctx.arc(0, r * 0.1, r * 0.82, Math.PI, 0);
      ctx.closePath();
      ctx.fillStyle = '#FBCFE8';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, r * 0.12, r * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.WHITE;
      ctx.fill();
      ctx.stroke();
    } else if (this.type === 'neonbox') {
      roundRectPath(ctx, -r * 0.82, -r * 0.82, r * 1.64, r * 1.64, 7);
      ctx.fillStyle = '#38BDF8';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      ctx.strokeStyle = '#E0F2FE';
      ctx.lineWidth = 2;
      ctx.strokeRect(-r * 0.46, -r * 0.46, r * 0.92, r * 0.92);
    } else {
      // stump
      roundRectPath(ctx, -r * 0.75, -r * 0.65, r * 1.5, r * 1.4, 8);
      ctx.fillStyle = '#B45309';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, -r * 0.55, r * 0.7, r * 0.26, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#FDE68A';
      ctx.fill();
      ctx.stroke();
    }

    if (this.hitFlash > 0) {
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fill();
    }

    // HP bar if damaged
    if (this.hp < this.maxHp) {
      const bw = cellSize * 0.72;
      const bh = 6;
      const bx = -bw / 2;
      const by = -r - 12;
      roundRectPath(ctx, bx, by, bw, bh, 3);
      ctx.fillStyle = PALETTE.INK;
      ctx.fill();
      const ratio = Math.max(0, this.hp / this.maxHp);
      roundRectPath(ctx, bx + 1, by + 1, (bw - 2) * ratio, bh - 2, 2);
      ctx.fillStyle = '#FDE047';
      ctx.fill();
    }

    // Target reticle
    if (isTarget) {
      const pulse = 1 + Math.sin(this.time * 10) * 0.1;
      ctx.scale(pulse, pulse);
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.15, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-r * 1.35, 0);
      ctx.lineTo(-r * 0.9, 0);
      ctx.moveTo(r * 0.9, 0);
      ctx.lineTo(r * 1.35, 0);
      ctx.moveTo(0, -r * 1.35);
      ctx.lineTo(0, -r * 0.9);
      ctx.moveTo(0, r * 0.9);
      ctx.lineTo(0, r * 1.35);
      ctx.stroke();
    }

    ctx.restore();
  }
}
