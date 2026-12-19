import { PALETTE, FONT_FAMILY } from '../config/theme';
import { ENEMY_CONFIGS } from '../config/enemies';
import { roundRectPath } from '../ui/kit';

export default class Enemy {
  constructor(typeId, waypoints, portals, hpScale) {
    const cfg = ENEMY_CONFIGS[typeId] || ENEMY_CONFIGS.slime;
    this.type = cfg.id;
    this.cfg = cfg;
    this.waypoints = waypoints;
    this.portals = portals || [];
    this.wpIndex = 0;

    this.col = waypoints[0][0];
    this.row = waypoints[0][1];
    this.x = 0;
    this.y = 0;

    const scale = hpScale || 1;
    this.hpScale = scale;
    this.maxHp = Math.round(cfg.hp * scale);
    this.hp = this.maxHp;
    this.speed = cfg.speed;
    this.reward = cfg.reward;
    this.damage = cfg.damage;
    this.armor = cfg.armor || 0;
    this.flying = Boolean(cfg.flying);
    this.isBoss = Boolean(cfg.isBoss);

    this.alive = true;
    this.reachedEnd = false;
    this.progress = 0;
    this.time = Math.random() * 5;
    this.hitFlash = 0;

    // Status effects
    this.slowAmount = 0;
    this.slowTimer = 0;
    this.freezeTimer = 0;
    this.burnDps = 0;
    this.burnTimer = 0;
    this.bossTimer = 2.0;
    this.shieldHp = 0;
    this.dashTimer = 0;
    this.healTimer = 1.6;
    this.quip = '';
    this.quipTimer = Math.random() < 0.35 && cfg.quips ? 1.8 : 0;
    if (this.quipTimer > 0) {
      this.quip = cfg.quips[Math.floor(Math.random() * cfg.quips.length)];
    }
  }

  applySlow(amount, duration) {
    const eff = this.flying ? amount * 0.65 : amount;
    if (eff > this.slowAmount) this.slowAmount = eff;
    this.slowTimer = Math.max(this.slowTimer, duration);
  }

  applyFreeze(duration) {
    this.freezeTimer = Math.max(this.freezeTimer, duration);
  }

  applyBurn(dps, duration) {
    this.burnDps = Math.max(this.burnDps, dps);
    this.burnTimer = Math.max(this.burnTimer, duration);
  }

  takeDamage(rawDmg, armorPierce, slowVulnBonus) {
    if (!this.alive) return false;
    let dmg = rawDmg;
    if (this.armor > 0) {
      const effectiveArmor = Math.max(0, this.armor / (armorPierce || 1));
      dmg = dmg * (1 - effectiveArmor);
    }
    if ((this.slowTimer > 0 || this.freezeTimer > 0) && slowVulnBonus > 0) {
      dmg *= (1 + slowVulnBonus);
    }
    dmg = Math.max(1, Math.round(dmg));

    if (this.shieldHp > 0) {
      const absorbed = Math.min(this.shieldHp, dmg);
      this.shieldHp -= absorbed;
      dmg -= absorbed;
    }

    this.hp -= dmg;
    this.hitFlash = 0.09;
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      return dmg;
    }
    return dmg;
  }

  update(dt, allEnemies, battleCallbacks) {
    if (!this.alive) return;
    this.time += dt;
    if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt);

    if (this.slowTimer > 0) {
      this.slowTimer -= dt;
      if (this.slowTimer <= 0) this.slowAmount = 0;
    }
    if (this.freezeTimer > 0) {
      this.freezeTimer = Math.max(0, this.freezeTimer - dt);
    }
    if (this.burnTimer > 0) {
      this.burnTimer -= dt;
      this.hp -= this.burnDps * dt;
      if (this.hp <= 0) {
        this.hp = 0;
        this.alive = false;
        if (battleCallbacks && battleCallbacks.onEnemyKilled) {
          battleCallbacks.onEnemyKilled(this);
        }
        return;
      }
    }
    if (this.quipTimer > 0) {
      this.quipTimer = Math.max(0, this.quipTimer - dt);
    }

    // Healer enemy skill
    if (this.cfg.healRate && this.freezeTimer <= 0) {
      this.healTimer -= dt;
      if (this.healTimer <= 0) {
        this.healTimer = 1.6;
        for (let i = 0; i < allEnemies.length; i++) {
          const ally = allEnemies[i];
          if (!ally.alive || ally === this) continue;
          const dist = Math.hypot(ally.col - this.col, ally.row - this.row);
          if (dist <= this.cfg.healRange && ally.hp < ally.maxHp) {
            ally.hp = Math.min(ally.maxHp, ally.hp + this.cfg.healRate);
          }
        }
      }
    }

    // Boss periodic skills
    if (this.isBoss && this.freezeTimer <= 0) {
      if (this.dashTimer > 0) this.dashTimer = Math.max(0, this.dashTimer - dt);
      this.bossTimer -= dt;
      if (this.bossTimer <= 0) {
        this.bossTimer = 5.5;
        if (this.cfg.bossSkill === 'shield') {
          this.shieldHp = Math.round(this.maxHp * 0.14);
          this.quip = '加个护盾改稿!';
          this.quipTimer = 2.0;
        } else if (this.cfg.bossSkill === 'dash' || this.cfg.bossSkill === 'rage') {
          this.dashTimer = 2.2;
          this.quip = this.cfg.bossSkill === 'rage' ? '特辣暴走!' : '算力超频冲刺!';
          this.quipTimer = 2.0;
        }
      }
    }

    if (this.freezeTimer > 0) return;

    const slowMult = this.slowTimer > 0 ? (1 - this.slowAmount) : 1;
    const dashMult = this.dashTimer > 0 ? 1.65 : 1;
    let moveDist = this.speed * slowMult * dashMult * dt;

    while (moveDist > 0 && this.wpIndex < this.waypoints.length - 1) {
      // Check if current wpIndex is a portal entry
      let warped = false;
      for (let p = 0; p < this.portals.length; p++) {
        if (this.portals[p].fromIndex === this.wpIndex) {
          this.wpIndex = this.portals[p].toIndex;
          this.col = this.waypoints[this.wpIndex][0];
          this.row = this.waypoints[this.wpIndex][1];
          this.progress += 1;
          warped = true;
          if (battleCallbacks && battleCallbacks.onPortalWarp) {
            battleCallbacks.onPortalWarp(this);
          }
          break;
        }
      }
      if (warped) continue;

      const target = this.waypoints[this.wpIndex + 1];
      const dx = target[0] - this.col;
      const dy = target[1] - this.row;
      const segDist = Math.hypot(dx, dy);
      if (segDist <= moveDist) {
        this.col = target[0];
        this.row = target[1];
        this.wpIndex += 1;
        this.progress += segDist;
        moveDist -= segDist;
      } else {
        this.col += (dx / segDist) * moveDist;
        this.row += (dy / segDist) * moveDist;
        this.progress += moveDist;
        moveDist = 0;
      }
    }

    if (this.wpIndex >= this.waypoints.length - 1) {
      this.reachedEnd = true;
      this.alive = false;
    }
  }

  render(ctx, cellSize, isTarget) {
    if (!this.alive) return;
    const r = cellSize * this.cfg.radius;
    const hop = this.freezeTimer > 0 ? 0 : Math.abs(Math.sin(this.time * (this.type === 'bunny' ? 12 : 7))) * (this.flying ? 4 : 3);
    const floatY = this.flying ? -cellSize * 0.16 : 0;

    ctx.save();
    ctx.translate(this.x, this.y);

    // Shadow
    ctx.beginPath();
    ctx.ellipse(0, r * 0.86, r * 0.78, r * 0.24, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(63, 46, 38, 0.22)';
    ctx.fill();

    ctx.save();
    ctx.translate(0, -hop + floatY);

    if (this.type === 'bunny') {
      // Skateboard
      roundRectPath(ctx, -r * 0.95, r * 0.48, r * 1.9, r * 0.34, 4);
      ctx.fillStyle = '#FDE047';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      // Bunny ears
      ctx.fillStyle = '#FB7185';
      ctx.beginPath();
      ctx.ellipse(-r * 0.28, -r * 0.92, r * 0.2, r * 0.48, -0.2, 0, Math.PI * 2);
      ctx.ellipse(r * 0.28, -r * 0.92, r * 0.2, r * 0.48, 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Main body
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = this.hitFlash > 0 ? '#FFFFFF' : this.cfg.color;
    ctx.fill();
    ctx.lineWidth = this.isBoss ? 3.4 : 2.5;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();

    // Specular highlight
    ctx.beginPath();
    ctx.ellipse(-r * 0.35, -r * 0.38, r * 0.22, r * 0.14, -0.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fill();

    if (this.type === 'bucket') {
      // Steel bucket hat
      roundRectPath(ctx, -r * 0.78, -r * 1.02, r * 1.56, r * 0.85, 6);
      ctx.fillStyle = '#CBD5E1';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
    } else if (this.type === 'balloon') {
      // Basket + strings
      ctx.strokeStyle = PALETTE.INK;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-r * 0.35, r * 0.9);
      ctx.lineTo(-r * 0.2, r * 1.25);
      ctx.moveTo(r * 0.35, r * 0.9);
      ctx.lineTo(r * 0.2, r * 1.25);
      ctx.stroke();
      roundRectPath(ctx, -r * 0.3, r * 1.2, r * 0.6, r * 0.35, 3);
      ctx.fillStyle = '#F59E0B';
      ctx.fill();
      ctx.stroke();
    } else if (this.isBoss) {
      // Boss Crown
      ctx.beginPath();
      ctx.moveTo(-r * 0.55, -r * 0.8);
      ctx.lineTo(-r * 0.45, -r * 1.32);
      ctx.lineTo(-r * 0.15, -r * 1.02);
      ctx.lineTo(0, -r * 1.4);
      ctx.lineTo(r * 0.15, -r * 1.02);
      ctx.lineTo(r * 0.45, -r * 1.32);
      ctx.lineTo(r * 0.55, -r * 0.8);
      ctx.closePath();
      ctx.fillStyle = PALETTE.YELLOW;
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
    }

    // Eyes
    ctx.fillStyle = PALETTE.INK;
    ctx.beginPath();
    ctx.arc(-r * 0.3, -r * 0.05, r * 0.14, 0, Math.PI * 2);
    ctx.arc(r * 0.3, -r * 0.05, r * 0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE.WHITE;
    ctx.beginPath();
    ctx.arc(-r * 0.34, -r * 0.09, r * 0.05, 0, Math.PI * 2);
    ctx.arc(r * 0.26, -r * 0.09, r * 0.05, 0, Math.PI * 2);
    ctx.fill();

    // Freeze / Slow / Shield overlays
    if (this.freezeTimer > 0) {
      roundRectPath(ctx, -r * 1.05, -r * 1.05, r * 2.1, r * 2.1, 8);
      ctx.fillStyle = 'rgba(125, 211, 252, 0.52)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#E0F2FE';
      ctx.stroke();
    } else if (this.slowTimer > 0) {
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.06, 0, Math.PI * 2);
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }
    if (this.shieldHp > 0) {
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(253, 224, 71, 0.22)';
      ctx.fill();
      ctx.strokeStyle = PALETTE.YELLOW;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    ctx.restore();

    // HP Bar
    const bw = this.isBoss ? cellSize * 0.96 : cellSize * 0.66;
    const bh = this.isBoss ? 8 : 5.5;
    const bx = -bw / 2;
    const by = -r - (this.isBoss ? 22 : 13) + floatY;
    roundRectPath(ctx, bx, by, bw, bh, 3);
    ctx.fillStyle = PALETTE.INK;
    ctx.fill();
    const ratio = Math.max(0, this.hp / this.maxHp);
    roundRectPath(ctx, bx + 1, by + 1, (bw - 2) * ratio, bh - 2, 2);
    ctx.fillStyle = this.isBoss ? '#F97316' : (ratio > 0.45 ? '#34D399' : '#FB7185');
    ctx.fill();

    // Target reticle
    if (isTarget) {
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, floatY, r * 1.25, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Quip bubble
    if (this.quipTimer > 0 && this.quip) {
      ctx.font = `700 9px ${FONT_FAMILY}`;
      const tw = ctx.measureText(this.quip).width + 10;
      roundRectPath(ctx, -tw / 2, by - 17, tw, 15, 6);
      ctx.fillStyle = PALETTE.WHITE;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      ctx.fillStyle = PALETTE.INK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.quip, 0, by - 9.5);
    }

    ctx.restore();
  }
}
