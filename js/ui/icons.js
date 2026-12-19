import { PALETTE } from '../config/theme';
import { roundRectPath } from './kit';

export function drawSparkleIcon(ctx, cx, cy, r, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.quadraticCurveTo(0, 0, r, 0);
  ctx.quadraticCurveTo(0, 0, 0, r);
  ctx.quadraticCurveTo(0, 0, -r, 0);
  ctx.quadraticCurveTo(0, 0, 0, -r);
  ctx.closePath();
  ctx.fillStyle = color || PALETTE.ORANGE;
  ctx.fill();
  ctx.restore();
}

export function drawSpeakerIcon(ctx, cx, cy, r, muted) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = PALETTE.INK;
  ctx.fillStyle = PALETTE.INK;
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Speaker cone
  ctx.beginPath();
  ctx.moveTo(-r * 0.62, -r * 0.28);
  ctx.lineTo(-r * 0.25, -r * 0.28);
  ctx.lineTo(r * 0.18, -r * 0.65);
  ctx.lineTo(r * 0.18, r * 0.65);
  ctx.lineTo(-r * 0.25, r * 0.28);
  ctx.lineTo(-r * 0.62, r * 0.28);
  ctx.closePath();
  ctx.fill();

  if (muted) {
    ctx.strokeStyle = PALETTE.RED;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(r * 0.34, -r * 0.32);
    ctx.lineTo(r * 0.78, r * 0.32);
    ctx.moveTo(r * 0.78, -r * 0.32);
    ctx.lineTo(r * 0.34, r * 0.32);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(r * 0.25, 0, r * 0.36, -0.7, 0.7);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(r * 0.25, 0, r * 0.62, -0.75, 0.75);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawBackArrowIcon(ctx, cx, cy, r) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = PALETTE.INK;
  ctx.lineWidth = 2.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(r * 0.55, 0);
  ctx.lineTo(-r * 0.45, 0);
  ctx.moveTo(-r * 0.05, -r * 0.45);
  ctx.lineTo(-r * 0.5, 0);
  ctx.lineTo(-r * 0.05, r * 0.45);
  ctx.stroke();
  ctx.restore();
}

export function drawChevronIcon(ctx, cx, cy, r, dir) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = PALETTE.INK;
  ctx.lineWidth = 2.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const s = dir === 'left' ? -1 : 1;
  ctx.beginPath();
  ctx.moveTo(-s * r * 0.25, -r * 0.48);
  ctx.lineTo(s * r * 0.32, 0);
  ctx.lineTo(-s * r * 0.25, r * 0.48);
  ctx.stroke();
  ctx.restore();
}

export function drawPlayIcon(ctx, cx, cy, r, fill, stroke) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(-r * 0.42, -r * 0.62);
  ctx.lineTo(r * 0.68, 0);
  ctx.lineTo(-r * 0.42, r * 0.62);
  ctx.closePath();
  ctx.fillStyle = fill || PALETTE.WHITE;
  ctx.fill();
  if (stroke !== 'none') {
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = stroke || PALETTE.INK;
    ctx.stroke();
  }
  ctx.restore();
}

export function drawPauseIcon(ctx, cx, cy, r) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = PALETTE.INK;
  roundRectPath(ctx, -r * 0.48, -r * 0.55, r * 0.34, r * 1.1, 3);
  ctx.fill();
  roundRectPath(ctx, r * 0.14, -r * 0.55, r * 0.34, r * 1.1, 3);
  ctx.fill();
  ctx.restore();
}

export function drawHangerIcon(ctx, cx, cy, r) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = PALETTE.SKY_DARK;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.arc(0, -r * 0.42, r * 0.22, Math.PI, Math.PI * 0.15);
  ctx.lineTo(0, -r * 0.12);
  ctx.lineTo(-r * 0.78, r * 0.42);
  ctx.lineTo(r * 0.78, r * 0.42);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

export function drawBookIcon(ctx, cx, cy, r) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = PALETTE.MINT_DARK;
  ctx.fillStyle = '#ECFDF5';
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.42);
  ctx.quadraticCurveTo(-r * 0.45, -r * 0.62, -r * 0.78, -r * 0.42);
  ctx.lineTo(-r * 0.78, r * 0.48);
  ctx.quadraticCurveTo(-r * 0.42, r * 0.32, 0, r * 0.52);
  ctx.quadraticCurveTo(r * 0.42, r * 0.32, r * 0.78, r * 0.48);
  ctx.lineTo(r * 0.78, -r * 0.42);
  ctx.quadraticCurveTo(r * 0.45, -r * 0.62, 0, -r * 0.42);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.42);
  ctx.lineTo(0, r * 0.52);
  ctx.stroke();
  ctx.restore();
}

export function drawLockIcon(ctx, cx, cy, r) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(0, -r * 0.25, r * 0.38, Math.PI, 0);
  ctx.stroke();

  roundRectPath(ctx, -r * 0.55, -r * 0.15, r * 1.1, r * 0.88, 4);
  ctx.fillStyle = '#94A3B8';
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = PALETTE.INK;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, r * 0.28, r * 0.13, 0, Math.PI * 2);
  ctx.fillStyle = PALETTE.INK;
  ctx.fill();
  ctx.restore();
}

export function drawSnowflakeIcon(ctx, cx, cy, r) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = '#0284C7';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 3);
    ctx.beginPath();
    ctx.moveTo(-r * 0.78, 0);
    ctx.lineTo(r * 0.78, 0);
    ctx.stroke();
    ctx.restore();
  }
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.24, 0, Math.PI * 2);
  ctx.fillStyle = '#E0F2FE';
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export function drawBombIcon(ctx, cx, cy, r) {
  ctx.save();
  ctx.translate(cx, cy);
  // Fuse
  ctx.strokeStyle = PALETTE.INK;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(r * 0.2, -r * 0.5);
  ctx.quadraticCurveTo(r * 0.5, -r * 0.9, r * 0.72, -r * 0.75);
  ctx.stroke();
  drawSparkleIcon(ctx, r * 0.75, -r * 0.78, r * 0.35, PALETTE.YELLOW);

  // Body
  ctx.beginPath();
  ctx.arc(-r * 0.06, r * 0.12, r * 0.64, 0, Math.PI * 2);
  ctx.fillStyle = '#334155';
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = PALETTE.INK;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(-r * 0.26, -r * 0.08, r * 0.16, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.fill();
  ctx.restore();
}

export function drawBoltIcon(ctx, cx, cy, r, fillColor) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(r * 0.15, -r * 0.85);
  ctx.lineTo(-r * 0.55, r * 0.08);
  ctx.lineTo(0, r * 0.08);
  ctx.lineTo(-r * 0.18, r * 0.85);
  ctx.lineTo(r * 0.55, -r * 0.08);
  ctx.lineTo(0, -r * 0.08);
  ctx.closePath();
  ctx.fillStyle = fillColor || PALETTE.YELLOW;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = PALETTE.INK;
  ctx.stroke();
  ctx.restore();
}

export function drawRefreshIcon(ctx, cx, cy, r) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = PALETTE.WHITE;
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.56, 0.4, Math.PI * 1.8);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(r * 0.35, -r * 0.65);
  ctx.lineTo(r * 0.62, -r * 0.25);
  ctx.lineTo(r * 0.18, -r * 0.25);
  ctx.closePath();
  ctx.fillStyle = PALETTE.WHITE;
  ctx.fill();
  ctx.restore();
}

export function drawHomeIcon(ctx, cx, cy, r) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.72);
  ctx.lineTo(-r * 0.78, 0);
  ctx.lineTo(-r * 0.52, 0);
  ctx.lineTo(-r * 0.52, r * 0.65);
  ctx.lineTo(r * 0.52, r * 0.65);
  ctx.lineTo(r * 0.52, 0);
  ctx.lineTo(r * 0.78, 0);
  ctx.closePath();
  ctx.fillStyle = PALETTE.SKY;
  ctx.fill();
  ctx.lineWidth = 2.1;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = PALETTE.INK;
  ctx.stroke();
  ctx.restore();
}

export function drawTvAdIcon(ctx, cx, cy, r) {
  ctx.save();
  ctx.translate(cx, cy);
  roundRectPath(ctx, -r * 0.78, -r * 0.52, r * 1.56, r * 1.08, 4);
  ctx.fillStyle = PALETTE.WHITE;
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = PALETTE.INK;
  ctx.stroke();
  drawPlayIcon(ctx, 0, r * 0.02, r * 0.38, PALETTE.ORANGE, PALETTE.INK);
  ctx.restore();
}

export function drawTrophyIcon(ctx, cx, cy, r) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = PALETTE.INK;
  ctx.lineWidth = 2.1;
  ctx.lineJoin = 'round';
  // Cup handles
  ctx.beginPath();
  ctx.arc(-r * 0.52, -r * 0.25, r * 0.26, Math.PI * 0.5, Math.PI * 1.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(r * 0.52, -r * 0.25, r * 0.26, -Math.PI * 0.5, Math.PI * 0.5);
  ctx.stroke();
  // Cup body
  ctx.beginPath();
  ctx.moveTo(-r * 0.48, -r * 0.65);
  ctx.lineTo(r * 0.48, -r * 0.65);
  ctx.quadraticCurveTo(r * 0.42, r * 0.2, 0, r * 0.25);
  ctx.quadraticCurveTo(-r * 0.42, r * 0.2, -r * 0.48, -r * 0.65);
  ctx.closePath();
  ctx.fillStyle = PALETTE.YELLOW;
  ctx.fill();
  ctx.stroke();
  // Base
  ctx.fillStyle = PALETTE.ORANGE;
  ctx.fillRect(-r * 0.14, r * 0.25, r * 0.28, r * 0.28);
  roundRectPath(ctx, -r * 0.4, r * 0.5, r * 0.8, r * 0.25, 3);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export function drawGiftIcon(ctx, cx, cy, r) {
  ctx.save();
  ctx.translate(cx, cy);
  roundRectPath(ctx, -r * 0.68, -r * 0.28, r * 1.36, r * 0.96, 4);
  ctx.fillStyle = PALETTE.PINK;
  ctx.fill();
  ctx.lineWidth = 2.1;
  ctx.strokeStyle = PALETTE.INK;
  ctx.stroke();
  roundRectPath(ctx, -r * 0.78, -r * 0.52, r * 1.56, r * 0.32, 4);
  ctx.fillStyle = '#FB7185';
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = PALETTE.YELLOW;
  ctx.fillRect(-r * 0.14, -r * 0.5, r * 0.28, r * 1.16);
  ctx.restore();
}

export function drawCrownIcon(ctx, cx, cy, r) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(-r * 0.72, r * 0.48);
  ctx.lineTo(-r * 0.8, -r * 0.45);
  ctx.lineTo(-r * 0.3, r * 0.02);
  ctx.lineTo(0, -r * 0.62);
  ctx.lineTo(r * 0.3, r * 0.02);
  ctx.lineTo(r * 0.8, -r * 0.45);
  ctx.lineTo(r * 0.72, r * 0.48);
  ctx.closePath();
  ctx.fillStyle = PALETTE.YELLOW;
  ctx.fill();
  ctx.lineWidth = 2.1;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = PALETTE.INK;
  ctx.stroke();
  ctx.restore();
}

export function drawRelicIcon(ctx, iconId, cx, cy, r) {
  ctx.save();
  if (iconId === 'coffee') {
    roundRectPath(ctx, cx - r * 0.55, cy - r * 0.25, r * 1.0, r * 0.9, 6);
    ctx.fillStyle = '#92400E';
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + r * 0.52, cy + r * 0.16, r * 0.26, -Math.PI / 2, Math.PI / 2);
    ctx.stroke();
    ctx.strokeStyle = PALETTE.ORANGE;
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.2, cy - r * 0.48);
    ctx.lineTo(cx - r * 0.12, cy - r * 0.8);
    ctx.moveTo(cx + r * 0.16, cy - r * 0.48);
    ctx.lineTo(cx + r * 0.24, cy - r * 0.8);
    ctx.stroke();
  } else if (iconId === 'demolish') {
    drawBombIcon(ctx, cx, cy, r);
  } else if (iconId === 'iced_latte' || iconId === 'cold_wave') {
    drawSnowflakeIcon(ctx, cx, cy, r);
  } else if (iconId === 'ammo') {
    roundRectPath(ctx, cx - r * 0.25, cy - r * 0.65, r * 0.5, r * 1.3, 6);
    ctx.fillStyle = PALETTE.YELLOW;
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
  } else if (iconId === 'overload') {
    drawBoltIcon(ctx, cx, cy, r, '#A78BFA');
  } else if (iconId === 'scope') {
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
    ctx.fillStyle = '#E0F2FE';
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
    ctx.strokeStyle = PALETTE.RED;
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.9, cy);
    ctx.lineTo(cx + r * 0.9, cy);
    ctx.moveTo(cx, cy - r * 0.9);
    ctx.lineTo(cx, cy + r * 0.9);
    ctx.stroke();
  } else if (iconId === 'double_coin') {
    ctx.beginPath();
    ctx.arc(cx - r * 0.24, cy - r * 0.1, r * 0.52, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.YELLOW;
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + r * 0.24, cy + r * 0.15, r * 0.52, 0, Math.PI * 2);
    ctx.fillStyle = '#FACC15';
    ctx.fill();
    ctx.stroke();
  } else if (iconId === 'carrot_shield') {
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.8);
    ctx.lineTo(cx + r * 0.72, cy - r * 0.45);
    ctx.quadraticCurveTo(cx + r * 0.65, cy + r * 0.45, cx, cy + r * 0.85);
    ctx.quadraticCurveTo(cx - r * 0.65, cy + r * 0.45, cx - r * 0.72, cy - r * 0.45);
    ctx.closePath();
    ctx.fillStyle = PALETTE.MINT;
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
  } else if (iconId === 'crit_art') {
    drawSparkleIcon(ctx, cx, cy, r * 0.95, PALETTE.RED);
  } else if (iconId === 'firepower') {
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.85);
    ctx.lineTo(cx + r * 0.45, cy + r * 0.35);
    ctx.lineTo(cx - r * 0.45, cy + r * 0.35);
    ctx.closePath();
    ctx.fillStyle = PALETTE.PINK;
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
  } else {
    // discount / wrench badge
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.7, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.MINT_LIGHT;
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.32, cy + r * 0.32);
    ctx.lineTo(cx + r * 0.32, cy - r * 0.32);
    ctx.stroke();
  }
  ctx.restore();
}
