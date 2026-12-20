import { CHAPTER_THEMES, PALETTE, FONT_FAMILY } from '../config/theme';
import { DPR } from '../render';
import { roundRectPath } from '../ui/kit';

export default class MapRenderer {
  constructor(level, boardRect, cellSize) {
    this.level = level;
    this.theme = CHAPTER_THEMES[level.chapter] || CHAPTER_THEMES.meadow;
    this.boardRect = boardRect;
    this.cellSize = cellSize;

    this.pathCells = new Set();
    this.portalEntries = [];
    this.portalExits = [];
    this.buildOffscreen();
  }

  buildOffscreen() {
    const w = this.boardRect.w;
    const h = this.boardRect.h;
    const cs = this.cellSize;

    const off = wx.createCanvas();
    off.width = Math.round(w * DPR);
    off.height = Math.round(h * DPR);
    const ctx = off.getContext('2d');
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    // Rounded board container
    roundRectPath(ctx, 0, 0, w, h, 20);
    ctx.fillStyle = this.theme.grassA;
    ctx.fill();
    ctx.save();
    ctx.clip();

    // Subtle checkerboard grass
    for (let r = 0; r < this.level.rows; r++) {
      for (let c = 0; c < this.level.cols; c++) {
        if ((r + c) % 2 === 1) {
          ctx.fillStyle = this.theme.grassB;
          ctx.fillRect(c * cs, r * cs, cs, cs);
        }
        // Subtle buildable tile dots
        ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.beginPath();
        ctx.arc(c * cs + cs / 2, r * cs + cs / 2, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Collect path cells & draw continuous smooth path segments
    const wps = this.level.waypoints;
    const portalsFrom = new Set();
    const portals = this.level.portals || [];
    for (let i = 0; i < portals.length; i++) {
      portalsFrom.add(portals[i].fromIndex);
      this.portalEntries.push(wps[portals[i].fromIndex]);
      this.portalExits.push(wps[portals[i].toIndex]);
    }

    for (let i = 0; i < wps.length - 1; i++) {
      const a = wps[i];
      const b = wps[i + 1];
      this.pathCells.add(`${a[0]},${a[1]}`);
      this.pathCells.add(`${b[0]},${b[1]}`);
      if (portalsFrom.has(i)) continue;
      // Step by the dominant axis so a malformed diagonal segment can never
      // loop forever (the level validator rejects non-orthogonal segments).
      const steps = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const cc = Math.round(a[0] + (b[0] - a[0]) * t);
        const rr = Math.round(a[1] + (b[1] - a[1]) * t);
        this.pathCells.add(`${cc},${rr}`);
      }
    }

    const drawPathPass = (width, color) => {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (let i = 0; i < wps.length; i++) {
        const px = wps[i][0] * cs + cs / 2;
        const py = wps[i][1] * cs + cs / 2;
        if (i === 0 || portalsFrom.has(i - 1)) {
          ctx.moveTo(px, py);
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
    };

    drawPathPass(cs * 0.84, PALETTE.INK);
    drawPathPass(cs * 0.74, this.theme.pathBorder);
    drawPathPass(cs * 0.64, this.theme.pathFill);

    // Path pebbles & direction arrows
    this.pathCells.forEach((key) => {
      const parts = key.split(',');
      const c = parseInt(parts[0], 10);
      const r = parseInt(parts[1], 10);
      const cx = c * cs + cs / 2;
      const cy = r * cs + cs / 2;
      ctx.fillStyle = this.theme.pathPebble;
      ctx.beginPath();
      ctx.ellipse(cx - cs * 0.14, cy + cs * 0.1, cs * 0.08, cs * 0.05, 0.3, 0, Math.PI * 2);
      ctx.ellipse(cx + cs * 0.16, cy - cs * 0.12, cs * 0.06, cs * 0.04, -0.2, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.restore();

    // Crisp outer frame stroke
    roundRectPath(ctx, 1.5, 1.5, w - 3, h - 3, 20);
    ctx.lineWidth = 3;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();

    this.offscreen = off;
  }

  isPathCell(col, row) {
    return this.pathCells.has(`${col},${row}`);
  }

  render(ctx, time) {
    ctx.drawImage(this.offscreen, this.boardRect.x, this.boardRect.y, this.boardRect.w, this.boardRect.h);

    const cs = this.cellSize;
    const ox = this.boardRect.x;
    const oy = this.boardRect.y;

    // Animated WiFi overclock tiles
    const wifi = this.level.wifiTiles || [];
    for (let i = 0; i < wifi.length; i++) {
      const wx = ox + wifi[i][0] * cs + cs / 2;
      const wy = oy + wifi[i][1] * cs + cs / 2;
      const pulse = (time * 1.4 + i * 0.4) % 1;
      ctx.save();
      roundRectPath(ctx, wx - cs * 0.44, wy - cs * 0.44, cs * 0.88, cs * 0.88, 10);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.24)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#0284C7';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(wx, wy, cs * (0.18 + pulse * 0.22), 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(2, 132, 199, ${1 - pulse})`;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.font = `800 9px ${FONT_FAMILY}`;
      ctx.fillStyle = '#0369A1';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('WiFi+35%', wx, wy + cs * 0.31);
      ctx.restore();
    }

    // Spawn portal at waypoint[0]
    const sp = this.level.waypoints[0];
    const sx = ox + sp[0] * cs + cs / 2;
    const sy = oy + sp[1] * cs + cs / 2;
    this.drawSwirlPortal(ctx, sx, sy, cs * 0.38, '#FB7185', '#FDE047', time, '出怪口');

    // Wormhole portals
    for (let i = 0; i < this.portalEntries.length; i++) {
      const en = this.portalEntries[i];
      const ex = this.portalExits[i];
      this.drawSwirlPortal(ctx, ox + en[0] * cs + cs / 2, oy + en[1] * cs + cs / 2, cs * 0.36, '#8B5CF6', '#C4B5FD', time, '传送进');
      this.drawSwirlPortal(ctx, ox + ex[0] * cs + cs / 2, oy + ex[1] * cs + cs / 2, cs * 0.36, '#38BDF8', '#BAE6FD', -time, '传送出');
    }
  }

  drawSwirlPortal(ctx, x, y, r, outerColor, innerColor, time, label) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.arc(0, 0, r * (1 + Math.sin(time * 5) * 0.06), 0, Math.PI * 2);
    ctx.fillStyle = outerColor;
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = PALETTE.INK;
    ctx.stroke();

    ctx.rotate(time * 3);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.62, 0, Math.PI * 1.4);
    ctx.strokeStyle = innerColor;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.rotate(-time * 3);

    if (label) {
      ctx.font = `800 9px ${FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = PALETTE.INK;
      ctx.lineWidth = 2.5;
      ctx.strokeText(label, 0, -r - 7);
      ctx.fillStyle = PALETTE.WHITE;
      ctx.fillText(label, 0, -r - 7);
    }
    ctx.restore();
  }
}
