import { PALETTE, FONT_FAMILY } from '../config/theme';
import { TOWER_CONFIGS } from '../config/towers';
import { roundRectPath } from '../ui/kit';

export function drawTowerSprite(ctx, typeId, level, x, y, size, opts) {
  const o = opts || {};
  const angle = o.angle || 0;
  const recoil = o.recoil || 0;
  const isWifi = Boolean(o.wifi);
  const pulse = o.pulse || 0;
  const cfg = TOWER_CONFIGS[typeId] || TOWER_CONFIGS.bottle;
  const r = size * 0.36;

  ctx.save();
  ctx.translate(x, y);

  // WiFi boost aura
  if (isWifi) {
    ctx.beginPath();
    ctx.arc(0, 0, r * (1.28 + Math.sin(pulse * 5) * 0.06), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.2)';
    ctx.fill();
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Ground shadow
  ctx.beginPath();
  ctx.ellipse(0, r * 0.85, r * 0.92, r * 0.28, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(63, 46, 38, 0.22)';
  ctx.fill();

  // Base platform (scales slightly with tier)
  const baseScale = 1 + (level - 1) * 0.08;
  ctx.save();
  ctx.scale(baseScale * (1 + recoil * 0.14), baseScale * (1 - recoil * 0.12));

  roundRectPath(ctx, -r * 0.85, -r * 0.45, r * 1.7, r * 1.2, 8);
  ctx.fillStyle = level === 3 ? '#FEF08A' : '#FFFBEB';
  ctx.fill();
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = PALETTE.INK;
  ctx.stroke();

  if (typeId === 'bottle') {
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2);
    ctx.fillStyle = cfg.color;
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();

    // Barrels by tier
    const barrels = level === 1 ? [0] : (level === 2 ? [-r * 0.22, r * 0.22] : [-r * 0.28, 0, r * 0.28]);
    for (let i = 0; i < barrels.length; i++) {
      roundRectPath(ctx, r * 0.22 - recoil * 4, barrels[i] - r * 0.15, r * 0.72, r * 0.3, 4);
      ctx.fillStyle = level === 3 ? PALETTE.YELLOW : '#A7F3D0';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(-r * 0.15, -r * 0.15, r * 0.18, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fill();
  } else if (typeId === 'sun') {
    const petals = 6 + level * 2;
    ctx.save();
    ctx.rotate(pulse * 0.9);
    for (let i = 0; i < petals; i++) {
      const a = (i * Math.PI * 2) / petals;
      ctx.save();
      ctx.rotate(a);
      ctx.beginPath();
      ctx.ellipse(0, -r * 0.66, r * 0.2, r * 0.34, 0, 0, Math.PI * 2);
      ctx.fillStyle = level === 3 ? '#F97316' : PALETTE.YELLOW;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.5, 0, Math.PI * 2);
    ctx.fillStyle = '#FB923C';
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
    // Cute smiley face
    ctx.fillStyle = PALETTE.INK;
    ctx.beginPath();
    ctx.arc(-r * 0.16, -r * 0.08, r * 0.08, 0, Math.PI * 2);
    ctx.arc(r * 0.16, -r * 0.08, r * 0.08, 0, Math.PI * 2);
    ctx.fill();
  } else if (typeId === 'lemon') {
    ctx.save();
    ctx.rotate(pulse * 0.6);
    const pts = level === 1 ? 5 : (level === 2 ? 6 : 8);
    ctx.beginPath();
    for (let i = 0; i < pts * 2; i++) {
      const rad = i % 2 === 0 ? r * 0.84 : r * 0.44;
      const a = (i * Math.PI) / pts;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = level === 3 ? '#7DD3FC' : '#38BDF8';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.34, 0, Math.PI * 2);
    ctx.fillStyle = '#FEF08A';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
  } else if (typeId === 'windmill') {
    ctx.save();
    ctx.rotate(pulse * (2.5 + level * 0.6));
    const blades = level + 2;
    for (let i = 0; i < blades; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI * 2) / blades);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(r * 0.48, -r * 0.25, r * 0.88, 0);
      ctx.quadraticCurveTo(r * 0.48, r * 0.32, 0, 0);
      ctx.fillStyle = i % 2 === 0 ? '#F472B6' : '#FDE047';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.WHITE;
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
  } else if (typeId === 'tesla') {
    roundRectPath(ctx, -r * 0.34, -r * 0.85, r * 0.68, r * 1.15, 8);
    ctx.fillStyle = '#A78BFA';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
    // Coils
    ctx.strokeStyle = PALETTE.YELLOW;
    ctx.lineWidth = 2.4;
    for (let i = 0; i < level + 1; i++) {
      const cy = -r * 0.52 + i * (r * 0.25);
      ctx.beginPath();
      ctx.moveTo(-r * 0.4, cy);
      ctx.lineTo(r * 0.4, cy);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, -r * 0.92, r * (0.28 + Math.sin(pulse * 8) * 0.04), 0, Math.PI * 2);
    ctx.fillStyle = '#FDE047';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
  } else if (typeId === 'rocket') {
    ctx.rotate(angle);
    roundRectPath(ctx, -r * 0.62 - recoil * 4, -r * 0.42, r * 1.24, r * 0.84, 10);
    ctx.fillStyle = '#FB923C';
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
    // Rocket nose cones peeking out
    const cones = level === 1 ? [0] : (level === 2 ? [-r * 0.18, r * 0.18] : [-r * 0.24, 0, r * 0.24]);
    for (let i = 0; i < cones.length; i++) {
      ctx.beginPath();
      ctx.moveTo(r * 0.62 - recoil * 4, cones[i] - r * 0.16);
      ctx.lineTo(r * 0.98 - recoil * 4, cones[i]);
      ctx.lineTo(r * 0.62 - recoil * 4, cones[i] + r * 0.16);
      ctx.closePath();
      ctx.fillStyle = '#EF4444';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
    }
  }
  ctx.restore();

  // Level star pips on bottom edge
  if (!o.hideStars) {
    for (let i = 0; i < level; i++) {
      const sx = (i - (level - 1) / 2) * 10;
      const sy = r * 0.72;
      ctx.beginPath();
      ctx.arc(sx, sy, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.YELLOW;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
    }
  }

  ctx.restore();
}

export default class Tower {
  constructor(typeId, col, row, wifiBoost) {
    this.type = typeId;
    this.cfg = TOWER_CONFIGS[typeId];
    this.col = col;
    this.row = row;
    this.level = 1;
    this.wifiBoost = Boolean(wifiBoost);
    this.totalSpent = this.cfg.levels[0].cost;

    this.cooldown = 0;
    this.angle = 0;
    this.recoil = 0;
    this.pulse = Math.random() * 6;
  }

  getRange(mods) {
    const lv = this.cfg.levels[this.level - 1];
    const m = mods || {};
    const techLv = (m.towerTech && m.towerTech[this.type]) || 1;
    const techRangeBonus = techLv >= 5 ? 0.2 : 0;
    const rangeMult = (m.rangeMult || 1) + (this.type === 'sun' ? (m.auraRangeBonus || 0) : 0);
    return lv.range * rangeMult + techRangeBonus;
  }

  getStats(mods) {
    const lv = this.cfg.levels[this.level - 1];
    const m = mods || {};
    const techLv = (m.towerTech && m.towerTech[this.type]) || 1;
    const techDmgMult = 1 + (techLv - 1) * 0.08 + (techLv >= 5 ? 0.1 : 0);
    const techRateMult = 1 + (techLv - 1) * 0.03;
    const techRangeBonus = techLv >= 5 ? 0.2 : 0;
    const rangeMult = (m.rangeMult || 1) + (this.type === 'sun' ? (m.auraRangeBonus || 0) : 0);
    const wifiMult = this.wifiBoost ? 1.35 : 1;
    const rageMult = (m.rageActive ? 1.7 : 1);
    const heavyBonus = (this.type === 'windmill' || this.type === 'rocket') ? (1 + (m.heavyTowerBonus || 0)) : 1;

    return {
      damage: Math.round(lv.damage * techDmgMult * (m.damageMult || 1) * heavyBonus),
      range: lv.range * rangeMult + techRangeBonus,
      fireRate: lv.fireRate * techRateMult * (m.fireRateMult || 1) * wifiMult * rageMult,
      speed: lv.speed || 420,
      slow: lv.slow || 0,
      slowDur: lv.slowDur || 0,
      freezeChance: lv.freezeChance || 0,
      burn: lv.burn || 0,
      boomerang: Boolean(lv.boomerang),
      chains: (lv.chains || 0) + (m.extraChains || 0) + (techLv >= 5 && this.type === 'tesla' ? 1 : 0),
      armorPierce: lv.armorPierce || 1,
      splash: lv.splash || 0,
    };
  }

  canUpgrade() {
    return this.level < 3;
  }

  getUpgradeCost(discount) {
    if (!this.canUpgrade()) return 0;
    const raw = this.cfg.levels[this.level].cost;
    return Math.round(raw * (discount || 1));
  }

  getSellValue() {
    return Math.round(this.totalSpent * 0.72);
  }

  upgrade(paidCost) {
    if (!this.canUpgrade()) return false;
    this.level += 1;
    this.totalSpent += paidCost;
    this.recoil = 1;
    return true;
  }

  update(dt, enemies, obstacles, focusTarget, mods, onAttack) {
    this.pulse += dt;
    if (this.recoil > 0) this.recoil = Math.max(0, this.recoil - dt * 6);
    if (this.cooldown > 0) this.cooldown -= dt;
    if (this.cooldown > 0) return;

    const range = this.getRange(mods);
    let target = null;
    let targetType = null;

    // 1. Check manual focus target first if within range
    if (focusTarget && focusTarget.alive) {
      const dist = Math.hypot(focusTarget.col - this.col, focusTarget.row - this.row);
      if (dist <= range) {
        target = focusTarget;
        targetType = focusTarget.waypoints ? 'enemy' : 'obstacle';
      }
    }

    // 2. Otherwise pick furthest-progressed enemy in range
    if (!target) {
      let bestProgress = -1;
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e.alive) continue;
        const dist = Math.hypot(e.col - this.col, e.row - this.row);
        if (dist <= range && e.progress > bestProgress) {
          bestProgress = e.progress;
          target = e;
          targetType = 'enemy';
        }
      }
    }

    // 3. If no enemy in range, auto-clear nearest obstacle!
    if (!target) {
      let bestDist = 999;
      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];
        if (!obs.alive) continue;
        const dist = Math.hypot(obs.col - this.col, obs.row - this.row);
        if (dist <= range && dist < bestDist) {
          bestDist = dist;
          target = obs;
          targetType = 'obstacle';
        }
      }
    }

    if (!target) return;

    const stats = this.getStats(mods);
    this.angle = Math.atan2(target.row - this.row, target.col - this.col);
    this.cooldown = 1 / stats.fireRate;
    this.recoil = 1;
    onAttack(this, target, targetType, stats);
  }

  render(ctx, x, y, cellSize, isSelected, mods) {
    if (isSelected) {
      const stats = this.getStats(mods);
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, stats.range * cellSize, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(253, 224, 71, 0.16)';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.setLineDash([7, 5]);
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
    drawTowerSprite(ctx, this.type, this.level, x, y, cellSize, {
      angle: this.angle,
      recoil: this.recoil,
      wifi: this.wifiBoost,
      pulse: this.pulse,
    });
  }
}
