import { PALETTE } from '../config/theme';

export class Projectile {
  constructor(opts) {
    this.kind = opts.kind; // bullet | ice | pierce | homing
    this.x = opts.x;
    this.y = opts.y;
    this.vx = opts.vx || 0;
    this.vy = opts.vy || 0;
    this.speed = opts.speed || 420;
    this.target = opts.target || null;
    this.lastTx = this.target ? (this.target.x !== undefined ? this.target.x : this.target.px) : opts.x;
    this.lastTy = this.target ? (this.target.y !== undefined ? this.target.y : this.target.py) : opts.y;
    this.damage = opts.damage || 20;
    this.stats = opts.stats || {};
    this.color = opts.color || '#34D399';
    this.maxDist = opts.maxDist || 220;
    this.boomerang = Boolean(opts.boomerang);
    this.returning = false;
    this.originX = opts.x;
    this.originY = opts.y;
    this.traveled = 0;
    this.hitIds = new Set();
    this.alive = true;
    this.angle = Math.atan2(this.vy, this.vx);
    this.spin = 0;
  }

  pointSegDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 0.0001) return Math.hypot(px - ax, py - ay);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  update(dt, enemies, obstacles, cellSize, onHitEntity, onBoom) {
    if (!this.alive) return;
    this.spin += dt * 16;

    if (this.kind === 'homing') {
      if (this.target && this.target.alive) {
        const dx = this.target.x - this.x;
        const dy = this.target.y - this.y;
        const d = Math.hypot(dx, dy);
        if (d > 1) {
          this.vx = (dx / d) * this.speed;
          this.vy = (dy / d) * this.speed;
          this.angle = Math.atan2(this.vy, this.vx);
        }
      }
      const step = this.speed * dt;
      if (this.target && this.target.alive) {
        const preD = Math.hypot(this.target.x - this.x, this.target.y - this.y);
        if (preD <= Math.max(cellSize * 0.35, step)) {
          this.x = this.target.x;
          this.y = this.target.y;
          this.alive = false;
          onBoom(this.x, this.y, (this.stats.splash || 0.9) * cellSize, this.damage, this);
          return;
        }
      }
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.traveled += step;

      if (this.target && this.target.alive) {
        const d = Math.hypot(this.target.x - this.x, this.target.y - this.y);
        if (d <= cellSize * 0.35) {
          this.alive = false;
          onBoom(this.x, this.y, (this.stats.splash || 0.9) * cellSize, this.damage, this);
          return;
        }
      } else if (this.traveled >= this.maxDist) {
        this.alive = false;
        onBoom(this.x, this.y, (this.stats.splash || 0.9) * cellSize, this.damage, this);
        return;
      }
      return;
    }

    if (this.kind === 'pierce') {
      const prevX = this.x;
      const prevY = this.y;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.traveled += Math.hypot(this.vx * dt, this.vy * dt);

      const hitR = cellSize * 0.42;
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e.alive || this.hitIds.has(e)) continue;
        if (this.pointSegDist(e.x, e.y, prevX, prevY, this.x, this.y) <= hitR) {
          this.hitIds.add(e);
          onHitEntity(e, this.damage, this);
        }
      }
      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];
        if (!obs.alive || this.hitIds.has(obs)) continue;
        if (this.pointSegDist(obs.px, obs.py, prevX, prevY, this.x, this.y) <= hitR) {
          this.hitIds.add(obs);
          onHitEntity(obs, this.damage, this);
        }
      }

      if (this.traveled >= this.maxDist) {
        if (this.boomerang && !this.returning) {
          this.returning = true;
          this.traveled = 0;
          this.vx = -this.vx;
          this.vy = -this.vy;
          this.hitIds.clear();
        } else {
          this.alive = false;
        }
      }
      return;
    }

    // bullet or ice
    const hasAliveTarget = Boolean(this.target && this.target.alive);
    if (hasAliveTarget) {
      this.lastTx = this.target.x !== undefined ? this.target.x : this.target.px;
      this.lastTy = this.target.y !== undefined ? this.target.y : this.target.py;
    }
    const dx = this.lastTx - this.x;
    const dy = this.lastTy - this.y;
    const d = Math.hypot(dx, dy);
    const step = this.speed * dt;
    if (d <= Math.max(cellSize * 0.34, step)) {
      this.alive = false;
      if (this.kind === 'ice') {
        onBoom(this.lastTx, this.lastTy, cellSize * 1.15, this.damage, this);
      } else if (hasAliveTarget) {
        onHitEntity(this.target, this.damage, this);
      }
      return;
    }
    if (d > 0.01) {
      this.vx = (dx / d) * this.speed;
      this.vy = (dy / d) * this.speed;
      this.angle = Math.atan2(this.vy, this.vx);
    }

    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.traveled += step;
    if (this.traveled >= this.maxDist * 1.5) {
      this.alive = false;
    }
  }

  render(ctx) {
    if (!this.alive) return;
    ctx.save();
    ctx.translate(this.x, this.y);

    if (this.kind === 'pierce') {
      ctx.rotate(this.spin);
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        ctx.rotate(Math.PI / 2);
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(8, -6, 15, 0);
        ctx.quadraticCurveTo(8, 6, 0, 0);
      }
      ctx.fillStyle = this.returning ? '#FDE047' : '#F472B6';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
    } else if (this.kind === 'homing') {
      ctx.rotate(this.angle);
      ctx.beginPath();
      ctx.moveTo(-10, -4);
      ctx.lineTo(6, -5);
      ctx.lineTo(12, 0);
      ctx.lineTo(6, 5);
      ctx.lineTo(-10, 4);
      ctx.closePath();
      ctx.fillStyle = '#EF4444';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-12, 0, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#FDE047';
      ctx.fill();
    } else if (this.kind === 'ice') {
      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#7DD3FC';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-2, -2, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, 6, 0, Math.PI * 2);
      ctx.fillStyle = this.color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-2, -2, 2, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
    }

    ctx.restore();
  }
}

export class VisualArc {
  constructor(kind, points, radius, color, duration) {
    this.kind = kind; // lightning | aura
    this.points = points || [];
    this.radius = radius || 60;
    this.color = color || '#A78BFA';
    this.life = duration || 0.22;
    this.maxLife = this.life;
  }

  update(dt) {
    this.life -= dt;
  }

  render(ctx) {
    if (this.life <= 0) return;
    const alpha = Math.max(0, this.life / this.maxLife);
    ctx.save();
    ctx.globalAlpha = alpha;
    if (this.kind === 'lightning' && this.points.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(this.points[0].x, this.points[0].y);
      for (let i = 1; i < this.points.length; i++) {
        const p0 = this.points[i - 1];
        const p1 = this.points[i];
        const mx = (p0.x + p1.x) / 2 + (Math.random() - 0.5) * 14;
        const my = (p0.y + p1.y) / 2 + (Math.random() - 0.5) * 14;
        ctx.lineTo(mx, my);
        ctx.lineTo(p1.x, p1.y);
      }
      ctx.strokeStyle = '#7C3AED';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.strokeStyle = '#FEF08A';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    } else if (this.kind === 'aura' && this.points.length >= 1) {
      const c = this.points[0];
      const prog = 1 - alpha;
      const curR = this.radius * (0.25 + prog * 0.78);
      ctx.beginPath();
      ctx.arc(c.x, c.y, curR, 0, Math.PI * 2);
      ctx.strokeStyle = this.color;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = 'rgba(253, 224, 71, 0.16)';
      ctx.fill();
    }
    ctx.restore();
  }
}
