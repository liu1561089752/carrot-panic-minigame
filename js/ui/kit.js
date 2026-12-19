import { PALETTE, FONT_FAMILY } from '../config/theme';

export function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export function drawOutlinedText(ctx, text, x, y, opts) {
  const o = opts || {};
  const size = o.size || 16;
  const weight = o.weight || '800';
  const fill = o.fill || PALETTE.WHITE;
  const stroke = o.stroke || PALETTE.INK;
  const lineWidth = o.lineWidth !== undefined ? o.lineWidth : 3.5;
  const align = o.align || 'center';
  const baseline = o.baseline || 'middle';

  ctx.save();
  ctx.font = `${weight} ${size}px ${FONT_FAMILY}`;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  if (lineWidth > 0) {
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
  ctx.restore();
}

export function drawCartoonCard(ctx, x, y, w, h, opts) {
  const o = opts || {};
  const r = o.radius !== undefined ? o.radius : 20;
  const fill = o.fill || PALETTE.CARD_CREAM;
  const border = o.border || PALETTE.INK;
  const borderWidth = o.borderWidth !== undefined ? o.borderWidth : 3;
  const lip = o.lip !== undefined ? o.lip : 5;

  ctx.save();
  if (lip > 0) {
    roundRectPath(ctx, x, y + lip, w, h, r);
    ctx.fillStyle = border;
    ctx.fill();
  }
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();

  if (o.gloss !== false) {
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,0.42)';
    roundRectPath(ctx, x + 6, y + 3, w - 12, Math.min(12, h * 0.25), r);
    ctx.fill();
    ctx.restore();
  }

  roundRectPath(ctx, x, y, w, h, r);
  ctx.lineWidth = borderWidth;
  ctx.strokeStyle = border;
  ctx.stroke();
  ctx.restore();
}

export function drawJellyButton(ctx, x, y, w, h, opts) {
  const o = opts || {};
  const pressed = Boolean(o.pressed);
  const disabled = Boolean(o.disabled);
  const lip = pressed ? 1 : (o.lip !== undefined ? o.lip : 5);
  const dy = pressed ? 4 : 0;
  const r = o.radius !== undefined ? o.radius : h / 2;
  const fill = disabled ? '#CBD5E1' : (o.fill || PALETTE.ORANGE);
  const textColor = disabled ? '#64748B' : (o.textColor || PALETTE.WHITE);
  const border = o.border || PALETTE.INK;

  ctx.save();
  roundRectPath(ctx, x, y + dy + lip, w, h, r);
  ctx.fillStyle = border;
  ctx.fill();

  roundRectPath(ctx, x, y + dy, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();

  // Top glossy jelly highlight
  ctx.save();
  ctx.clip();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
  roundRectPath(ctx, x + 6, y + dy + 3, w - 12, h * 0.42, r);
  ctx.fill();
  ctx.restore();

  roundRectPath(ctx, x, y + dy, w, h, r);
  ctx.lineWidth = o.borderWidth !== undefined ? o.borderWidth : 3;
  ctx.strokeStyle = border;
  ctx.stroke();

  if (o.icon && o.label) {
    ctx.font = `800 ${o.fontSize || 15}px ${FONT_FAMILY}`;
    const tw = ctx.measureText(o.label).width;
    const iconR = Math.min(12, (o.fontSize || 15) * 0.68);
    const gap = 7;
    const totalW = iconR * 2 + gap + tw;
    const startX = x + (w - totalW) / 2;
    o.icon(ctx, startX + iconR, y + dy + h / 2, iconR);
    drawOutlinedText(ctx, o.label, startX + iconR * 2 + gap + tw / 2, y + dy + h / 2, {
      size: o.fontSize || 15,
      fill: textColor,
      stroke: o.textStroke !== undefined ? o.textStroke : (disabled ? 'transparent' : PALETTE.INK),
      lineWidth: o.textStrokeWidth !== undefined ? o.textStrokeWidth : (disabled ? 0 : 3),
    });
  } else if (o.icon) {
    const iconR = Math.min(13, Math.min(w, h) * 0.32);
    o.icon(ctx, x + w / 2, y + dy + h / 2, iconR);
  } else if (o.label) {
    drawOutlinedText(ctx, o.label, x + w / 2, y + dy + h / 2, {
      size: o.fontSize || 15,
      fill: textColor,
      stroke: o.textStroke !== undefined ? o.textStroke : (disabled ? 'transparent' : PALETTE.INK),
      lineWidth: o.textStrokeWidth !== undefined ? o.textStrokeWidth : (disabled ? 0 : 3),
    });
  }
  ctx.restore();
}

export function drawResourcePill(ctx, x, y, w, h, bgColor, iconDrawer, text, textColor) {
  ctx.save();
  roundRectPath(ctx, x, y + 3, w, h, h / 2);
  ctx.fillStyle = PALETTE.INK;
  ctx.fill();

  roundRectPath(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = bgColor || PALETTE.CARD_CREAM;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = PALETTE.INK;
  ctx.stroke();

  if (iconDrawer) {
    iconDrawer(ctx, x + h * 0.5, y + h * 0.5, h * 0.36);
  }

  ctx.font = `800 ${Math.round(h * 0.44)}px ${FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = textColor || PALETTE.INK;
  ctx.fillText(text, x + h * 1.02, y + h * 0.52);
  ctx.restore();
}

export function drawCoinIcon(ctx, cx, cy, r) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = PALETTE.YELLOW;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = PALETTE.INK;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx - r * 0.15, cy - r * 0.15, r * 0.55, 0, Math.PI * 2);
  ctx.strokeStyle = '#CA8A04';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();
}

export function drawStarIcon(ctx, cx, cy, r, filled) {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.46;
    const ang = -Math.PI / 2 + (i * Math.PI) / 5;
    const px = cx + Math.cos(ang) * rad;
    const py = cy + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = filled ? PALETTE.YELLOW : '#E2E8F0';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = PALETTE.INK;
  ctx.stroke();
  ctx.restore();
}

export function drawHeartIcon(ctx, cx, cy, r) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, cy + r * 0.72);
  ctx.bezierCurveTo(cx - r * 1.15, cy + r * 0.05, cx - r * 0.9, cy - r * 0.85, cx, cy - r * 0.25);
  ctx.bezierCurveTo(cx + r * 0.9, cy - r * 0.85, cx + r * 1.15, cy + r * 0.05, cx, cy + r * 0.72);
  ctx.closePath();
  ctx.fillStyle = '#FB7185';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = PALETTE.INK;
  ctx.stroke();
  ctx.restore();
}

export function drawMiniCarrotIcon(ctx, cx, cy, r, filled) {
  ctx.save();
  // leaves
  ctx.beginPath();
  ctx.ellipse(cx - r * 0.22, cy - r * 0.7, r * 0.22, r * 0.36, -0.35, 0, Math.PI * 2);
  ctx.ellipse(cx + r * 0.22, cy - r * 0.7, r * 0.22, r * 0.36, 0.35, 0, Math.PI * 2);
  ctx.fillStyle = filled === false ? '#CBD5E1' : '#34D399';
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = PALETTE.INK;
  ctx.stroke();

  // body
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.65, cy - r * 0.4);
  ctx.quadraticCurveTo(cx, cy - r * 0.6, cx + r * 0.65, cy - r * 0.4);
  ctx.quadraticCurveTo(cx + r * 0.5, cy + r * 0.55, cx, cy + r * 0.95);
  ctx.quadraticCurveTo(cx - r * 0.5, cy + r * 0.55, cx - r * 0.65, cy - r * 0.4);
  ctx.closePath();
  ctx.fillStyle = filled === false ? '#E2E8F0' : (filled === 'gold' ? '#FDE047' : '#FB923C');
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = PALETTE.INK;
  ctx.stroke();
  ctx.restore();
}

export function drawRibbonHeader(ctx, cx, cy, w, h, title, bgColor) {
  ctx.save();
  const x = cx - w / 2;
  const y = cy - h / 2;
  drawCartoonCard(ctx, x, y, w, h, {
    radius: h / 2,
    fill: bgColor || PALETTE.YELLOW,
    lip: 4,
    borderWidth: 3,
  });
  drawOutlinedText(ctx, title, cx, cy + 1, {
    size: Math.round(h * 0.46),
    fill: PALETTE.INK,
    stroke: PALETTE.WHITE,
    lineWidth: 3,
  });
  ctx.restore();
}

export function pointInRect(px, py, rect) {
  return px >= rect.x && px <= rect.x + rect.w && py >= rect.y && py <= rect.y + rect.h;
}
