import { PALETTE, FONT_FAMILY } from '../config/theme';
import { CARROT_SKINS } from '../config/skins';
import { roundRectPath, drawHeartIcon } from '../ui/kit';

export function getSkinConfig(skinId) {
  for (let i = 0; i < CARROT_SKINS.length; i++) {
    if (CARROT_SKINS[i].id === skinId) return CARROT_SKINS[i];
  }
  return CARROT_SKINS[0];
}

export function drawCarrotCharacter(ctx, cx, cy, radius, opts) {
  const o = opts || {};
  const skin = getSkinConfig(o.skinId || 'classic');
  const mood = o.mood || 'happy'; // happy | nervous | hurt | rage | cool
  const t = o.time || 0;
  const bounce = o.bounce || 0;
  const rageMode = Boolean(o.rage);
  const shield = o.shield || 0;

  const sx = 1 + Math.sin(t * 4) * 0.03 + bounce * 0.16;
  const sy = 1 - Math.sin(t * 4) * 0.03 - bounce * 0.14;

  ctx.save();
  ctx.translate(cx, cy);

  // Ground shadow
  ctx.beginPath();
  ctx.ellipse(0, radius * 0.92, radius * 0.72, radius * 0.2, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(63, 46, 38, 0.22)';
  ctx.fill();

  if (rageMode) {
    ctx.beginPath();
    ctx.arc(0, 0, radius * 1.32, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(249, 115, 22, 0.24)';
    ctx.fill();
  }

  ctx.scale(sx, sy);

  // Leaves on head
  const leafSway = Math.sin(t * 5) * 0.1;
  ctx.save();
  ctx.translate(0, -radius * 0.78);
  ctx.rotate(leafSway);
  const leaves = [
    { rot: -0.45, rx: 0.22, ry: 0.44, ox: -0.22 },
    { rot: 0, rx: 0.24, ry: 0.52, ox: 0 },
    { rot: 0.45, rx: 0.22, ry: 0.44, ox: 0.22 },
  ];
  for (let i = 0; i < leaves.length; i++) {
    const lf = leaves[i];
    ctx.save();
    ctx.translate(radius * lf.ox, 0);
    ctx.rotate(lf.rot);
    ctx.beginPath();
    ctx.ellipse(0, -radius * lf.ry * 0.65, radius * lf.rx, radius * lf.ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = skin.leafColor;
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // Carrot body (chubby teardrop)
  ctx.beginPath();
  ctx.moveTo(-radius * 0.78, -radius * 0.35);
  ctx.bezierCurveTo(
    -radius * 0.85, -radius * 0.92,
    radius * 0.85, -radius * 0.92,
    radius * 0.78, -radius * 0.35
  );
  ctx.bezierCurveTo(
    radius * 0.72, radius * 0.45,
    radius * 0.36, radius * 0.92,
    0, radius * 0.95
  );
  ctx.bezierCurveTo(
    -radius * 0.36, radius * 0.92,
    -radius * 0.72, radius * 0.45,
    -radius * 0.78, -radius * 0.35
  );
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, -radius * 0.8, 0, radius);
  grad.addColorStop(0, rageMode ? '#EF4444' : skin.bodyHighlight);
  grad.addColorStop(1, rageMode ? '#EA580C' : skin.bodyColor);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = PALETTE.INK;
  ctx.stroke();

  // Cute horizontal carrot creases
  ctx.strokeStyle = 'rgba(154, 52, 18, 0.32)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-radius * 0.5, radius * 0.28);
  ctx.quadraticCurveTo(-radius * 0.25, radius * 0.32, -radius * 0.12, radius * 0.28);
  ctx.moveTo(radius * 0.18, radius * 0.46);
  ctx.quadraticCurveTo(radius * 0.36, radius * 0.5, radius * 0.48, radius * 0.45);
  ctx.stroke();

  // Gloss highlight on top-left
  ctx.beginPath();
  ctx.ellipse(-radius * 0.38, -radius * 0.45, radius * 0.13, radius * 0.25, 0.4, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.fill();

  // Cheeks
  ctx.fillStyle = 'rgba(244, 63, 94, 0.35)';
  ctx.beginPath();
  ctx.ellipse(-radius * 0.42, radius * 0.04, radius * 0.13, radius * 0.08, 0, 0, Math.PI * 2);
  ctx.ellipse(radius * 0.42, radius * 0.04, radius * 0.13, radius * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();

  // Eyes & Expression
  const eyeY = -radius * 0.14;
  const eyeDx = radius * 0.27;
  if (skin.id === 'cool' || mood === 'cool') {
    // Cool dark sunglasses
    ctx.fillStyle = '#1E293B';
    ctx.strokeStyle = PALETTE.INK;
    ctx.lineWidth = 2.4;
    roundRectPath(ctx, -radius * 0.56, eyeY - radius * 0.16, radius * 0.48, radius * 0.3, 6);
    ctx.fill();
    ctx.stroke();
    roundRectPath(ctx, radius * 0.08, eyeY - radius * 0.16, radius * 0.48, radius * 0.3, 6);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-radius * 0.08, eyeY - radius * 0.05);
    ctx.lineTo(radius * 0.08, eyeY - radius * 0.05);
    ctx.stroke();
    // lens shine
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-radius * 0.46, eyeY - radius * 0.08);
    ctx.lineTo(-radius * 0.3, eyeY + radius * 0.04);
    ctx.moveTo(radius * 0.18, eyeY - radius * 0.08);
    ctx.lineTo(radius * 0.34, eyeY + radius * 0.04);
    ctx.stroke();
  } else if (mood === 'hurt') {
    // X_X or >_< eyes
    ctx.strokeStyle = PALETTE.INK;
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-eyeDx - 5, eyeY - 4);
    ctx.lineTo(-eyeDx + 4, eyeY);
    ctx.lineTo(-eyeDx - 5, eyeY + 4);
    ctx.moveTo(eyeDx + 5, eyeY - 4);
    ctx.lineTo(eyeDx - 4, eyeY);
    ctx.lineTo(eyeDx + 5, eyeY + 4);
    ctx.stroke();
  } else {
    // Big sparkling cartoon eyes
    for (let s = -1; s <= 1; s += 2) {
      ctx.beginPath();
      ctx.arc(s * eyeDx, eyeY, radius * 0.13, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.INK;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(s * eyeDx - radius * 0.04, eyeY - radius * 0.04, radius * 0.045, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.WHITE;
      ctx.fill();
    }
    if (mood === 'rage' || rageMode) {
      ctx.strokeStyle = PALETTE.INK;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(-eyeDx - 6, eyeY - radius * 0.22);
      ctx.lineTo(-eyeDx + 6, eyeY - radius * 0.1);
      ctx.moveTo(eyeDx + 6, eyeY - radius * 0.22);
      ctx.lineTo(eyeDx - 6, eyeY - radius * 0.1);
      ctx.stroke();
    }
  }

  // Mouth
  ctx.strokeStyle = PALETTE.INK;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (mood === 'hurt' || mood === 'nervous') {
    ctx.ellipse(0, radius * 0.15, radius * 0.11, radius * 0.09, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#FB7185';
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.arc(0, radius * 0.06, radius * 0.14, 0.15, Math.PI - 0.15);
    ctx.stroke();
  }

  // Sweat drop when nervous
  if (mood === 'nervous') {
    ctx.beginPath();
    ctx.moveTo(radius * 0.62, -radius * 0.45);
    ctx.quadraticCurveTo(radius * 0.74, -radius * 0.25, radius * 0.62, -radius * 0.18);
    ctx.quadraticCurveTo(radius * 0.5, -radius * 0.25, radius * 0.62, -radius * 0.45);
    ctx.fillStyle = '#38BDF8';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
  }

  // Skin accessories: astronaut helmet / rich ingot crown
  if (skin.id === 'astronaut') {
    ctx.beginPath();
    ctx.arc(0, -radius * 0.1, radius * 1.05, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(196, 231, 255, 0.24)';
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = '#38BDF8';
    ctx.stroke();
  } else if (skin.id === 'rich') {
    ctx.save();
    ctx.translate(0, -radius * 0.85);
    ctx.beginPath();
    ctx.moveTo(-radius * 0.42, 0);
    ctx.lineTo(-radius * 0.3, -radius * 0.28);
    ctx.lineTo(0, -radius * 0.14);
    ctx.lineTo(radius * 0.3, -radius * 0.28);
    ctx.lineTo(radius * 0.42, 0);
    ctx.closePath();
    ctx.fillStyle = '#FDE047';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
    ctx.restore();
  }

  // Protective shield ring
  if (shield > 0) {
    ctx.beginPath();
    ctx.arc(0, 0, radius * 1.18, 0, Math.PI * 2);
    ctx.strokeStyle = '#34D399';
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();
}

const CARROT_QUIPS = [
  '别慌，稳住！',
  '快点建塔呀！',
  '摸鱼中勿扰~',
  '拆盲盒暴富！',
  '这波绝对稳！',
  '别啃我屁股！',
];

export default class Carrot {
  constructor(col, row, maxHp, skinId) {
    this.col = col;
    this.row = row;
    this.maxHp = maxHp;
    this.hp = maxHp;
    this.skinId = skinId || 'classic';
    this.shield = 0;
    this.time = 0;
    this.hurtTimer = 0;
    this.bounce = 0;
    this.quip = '别慌，稳住！';
    this.quipTimer = 2.6;
  }

  takeDamage(dmg) {
    if (this.shield > 0) {
      this.shield -= 1;
      this.say('护盾挡住啦!');
      this.bounce = 1;
      return false;
    }
    this.hp = Math.max(0, this.hp - dmg);
    this.hurtTimer = 0.7;
    this.bounce = 1;
    this.say(this.hp <= 3 ? '救命要变萝卜干!' : '好疼呜呜!');
    return true;
  }

  heal(amount) {
    this.hp = Math.min(this.maxHp, this.hp + amount);
    this.bounce = 0.8;
    this.say('满血复活~');
  }

  say(text) {
    this.quip = text || CARROT_QUIPS[Math.floor(Math.random() * CARROT_QUIPS.length)];
    this.quipTimer = 2.2;
  }

  update(dt) {
    this.time += dt;
    if (this.hurtTimer > 0) this.hurtTimer = Math.max(0, this.hurtTimer - dt);
    if (this.bounce > 0) this.bounce = Math.max(0, this.bounce - dt * 3.5);
    if (this.quipTimer > 0) this.quipTimer = Math.max(0, this.quipTimer - dt);
  }

  render(ctx, x, y, cellSize, isDanger, rageTimer) {
    const mood = this.hurtTimer > 0
      ? 'hurt'
      : (rageTimer > 0 ? 'rage' : (isDanger ? 'nervous' : 'happy'));
    drawCarrotCharacter(ctx, x, y, cellSize * 0.44, {
      skinId: this.skinId,
      mood,
      time: this.time,
      bounce: this.bounce,
      rage: rageTimer > 0,
      shield: this.shield,
    });

    // HP pill right below carrot
    const pillW = Math.max(36, cellSize * 0.82);
    const pillH = 16;
    const px = x - pillW / 2;
    const py = y + cellSize * 0.36;
    ctx.save();
    roundRectPath(ctx, px, py, pillW, pillH, 8);
    ctx.fillStyle = this.hp <= 3 ? '#FEE2E2' : '#FFFBEB';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
    drawHeartIcon(ctx, x - 9, py + pillH / 2, 4.8);
    ctx.font = `800 10px ${FONT_FAMILY}`;
    ctx.fillStyle = this.hp <= 3 ? '#DC2626' : PALETTE.INK;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${this.hp}`, x - 1, py + pillH / 2 + 0.5);
    ctx.restore();

    // Comic speech bubble
    if (this.quipTimer > 0 && this.quip) {
      ctx.save();
      ctx.font = `800 11px ${FONT_FAMILY}`;
      const tw = ctx.measureText(this.quip).width;
      const bw = tw + 18;
      const bh = 24;
      const bx = Math.min(Math.max(x - bw / 2, 8), ctx.canvas.width - bw - 8);
      const by = y - cellSize * 0.88;
      roundRectPath(ctx, bx, by, bw, bh, 10);
      ctx.fillStyle = PALETTE.WHITE;
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = PALETTE.INK;
      ctx.stroke();

      ctx.fillStyle = PALETTE.INK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.quip, bx + bw / 2, by + bh / 2);
      ctx.restore();
    }
  }
}
