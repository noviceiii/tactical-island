// Procedural graphics: all terrain, buildings and units are drawn with Canvas 2D
// paths, so the game ships without any third-party art.

import type { BuildingType, TerrainType, UnitType } from '../engine/data.js';
import { Rng } from '../engine/rng.js';

export const FACTION_COLORS = ['#3b8cff', '#e84a5f', '#2fbf71', '#e0a63a'] as const;
export const FACTION_DARK = ['#1b4f9e', '#8e1f33', '#16703f', '#8a5c12'] as const;
export const NEUTRAL_COLOR = '#9aa4b1';

export function factionColor(owner: number | null): string {
  return owner === null ? NEUTRAL_COLOR : FACTION_COLORS[owner] ?? NEUTRAL_COLOR;
}

/** Sprite radius in pixels; sprites are scaled when drawn. */
export const SPRITE_R = 64;
const SQ3 = Math.sqrt(3);

export function hexPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    const x = cx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w);
  c.height = Math.ceil(h);
  return c;
}

const TERRAIN_BASE: Record<TerrainType, [string, string]> = {
  plain: ['#8dbb62', '#6f9c4b'],
  road: ['#8dbb62', '#6f9c4b'],
  forest: ['#5c9a4c', '#3f7a3a'],
  hills: ['#a9b56a', '#86924e'],
  mountain: ['#958a7e', '#6c6259'],
  swamp: ['#6e8a5c', '#4f6b48'],
  beach: ['#ecd9a0', '#d3bc7d'],
  shallow: ['#4fb6c6', '#2f93a8'],
  sea: ['#21669a', '#16466f'],
  reef: ['#2a76a3', '#1b5480'],
};

export const MINIMAP_COLORS: Record<TerrainType, string> = {
  plain: '#7fae5a', road: '#c9b27f', forest: '#3f7a3a', hills: '#a3ad62', mountain: '#8a8178',
  swamp: '#5d7a55', beach: '#e3cf96', shallow: '#3fa7b8', sea: '#1d5f8f', reef: '#2b6f97',
};

function drawTree(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath();
  ctx.ellipse(x + s * 0.25, y + s * 0.85, s * 0.75, s * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#5a3d22';
  ctx.fillRect(x - s * 0.08, y + s * 0.3, s * 0.16, s * 0.5);
  const g = ctx.createRadialGradient(x - s * 0.25, y - s * 0.35, s * 0.1, x, y, s);
  g.addColorStop(0, '#7cc061');
  g.addColorStop(1, '#2c6431');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(x, y - s);
  ctx.lineTo(x + s * 0.7, y + s * 0.45);
  ctx.lineTo(x - s * 0.7, y + s * 0.45);
  ctx.closePath();
  ctx.fill();
}

function drawMountain(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.fillStyle = '#5b524a';
  ctx.beginPath();
  ctx.moveTo(x - s, y + s * 0.6);
  ctx.lineTo(x, y - s);
  ctx.lineTo(x + s, y + s * 0.6);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#9b9187';
  ctx.beginPath();
  ctx.moveTo(x - s, y + s * 0.6);
  ctx.lineTo(x, y - s);
  ctx.lineTo(x + s * 0.1, y + s * 0.6);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#f4f6f8';
  ctx.beginPath();
  ctx.moveTo(x - s * 0.33, y - s * 0.45);
  ctx.lineTo(x, y - s);
  ctx.lineTo(x + s * 0.33, y - s * 0.45);
  ctx.lineTo(x + s * 0.1, y - s * 0.55);
  ctx.lineTo(x - s * 0.05, y - s * 0.4);
  ctx.closePath();
  ctx.fill();
}

function drawWaves(ctx: CanvasRenderingContext2D, rng: Rng, cx: number, cy: number, r: number, color: string, n: number): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = r * 0.035;
  ctx.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const x = cx + (rng.next() - 0.5) * r * 1.3;
    const y = cy + (rng.next() - 0.5) * r * 1.2;
    const w = r * (0.15 + rng.next() * 0.15);
    ctx.beginPath();
    ctx.moveTo(x - w, y);
    ctx.quadraticCurveTo(x - w / 2, y - w * 0.4, x, y);
    ctx.quadraticCurveTo(x + w / 2, y + w * 0.4, x + w, y);
    ctx.stroke();
  }
}

export function makeTerrainSprite(type: TerrainType, variant: number): HTMLCanvasElement {
  const r = SPRITE_R;
  const w = SQ3 * r;
  const h = 2 * r;
  const c = makeCanvas(w + 2, h + 2);
  const ctx = c.getContext('2d')!;
  const cx = c.width / 2;
  const cy = c.height / 2;
  const rng = new Rng(variant * 7919 + type.length * 104729 + type.charCodeAt(0));
  hexPath(ctx, cx, cy, r + 0.75);
  ctx.save();
  ctx.clip();
  const [light, dark] = TERRAIN_BASE[type];
  const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  g.addColorStop(0, light);
  g.addColorStop(1, dark);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);
  // Subtle speckle texture.
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = rng.next() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
    const s = r * (0.04 + rng.next() * 0.08);
    ctx.beginPath();
    ctx.arc(cx + (rng.next() - 0.5) * w, cy + (rng.next() - 0.5) * h, s, 0, Math.PI * 2);
    ctx.fill();
  }
  switch (type) {
    case 'plain':
    case 'road':
      for (let i = 0; i < 10; i++) {
        ctx.strokeStyle = 'rgba(40,80,20,0.35)';
        ctx.lineWidth = 2;
        const x = cx + (rng.next() - 0.5) * w * 0.8;
        const y = cy + (rng.next() - 0.5) * h * 0.7;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 2, y - 7);
        ctx.moveTo(x + 4, y);
        ctx.lineTo(x + 6, y - 5);
        ctx.stroke();
      }
      break;
    case 'forest': {
      const pts: Array<[number, number]> = [];
      for (let i = 0; i < 7; i++) pts.push([cx + (rng.next() - 0.5) * w * 0.7, cy + (rng.next() - 0.5) * h * 0.55]);
      pts.sort((a, b) => a[1] - b[1]);
      for (const [x, y] of pts) drawTree(ctx, x, y, r * (0.22 + rng.next() * 0.08));
      break;
    }
    case 'hills':
      for (let i = 0; i < 3; i++) {
        const x = cx + (i - 1) * r * 0.5 + (rng.next() - 0.5) * 8;
        const y = cy + (rng.next() - 0.3) * r * 0.6;
        const hg = ctx.createLinearGradient(x, y - r * 0.4, x, y + r * 0.2);
        hg.addColorStop(0, '#c1cb80');
        hg.addColorStop(1, '#7c8746');
        ctx.fillStyle = hg;
        ctx.beginPath();
        ctx.ellipse(x, y, r * 0.42, r * 0.28, 0, Math.PI, 0);
        ctx.fill();
      }
      break;
    case 'mountain':
      drawMountain(ctx, cx - r * 0.3, cy + r * 0.05, r * 0.5);
      drawMountain(ctx, cx + r * 0.25, cy - r * 0.1, r * 0.62);
      break;
    case 'swamp':
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = 'rgba(60,110,110,0.7)';
        ctx.beginPath();
        ctx.ellipse(cx + (rng.next() - 0.5) * w * 0.6, cy + (rng.next() - 0.5) * h * 0.5, r * 0.22, r * 0.09, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = '#3b5a2c';
      ctx.lineWidth = 2;
      for (let i = 0; i < 12; i++) {
        const x = cx + (rng.next() - 0.5) * w * 0.7;
        const y = cy + (rng.next() - 0.5) * h * 0.6;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + (rng.next() - 0.5) * 6, y - 10);
        ctx.stroke();
      }
      break;
    case 'beach':
      for (let i = 0; i < 25; i++) {
        ctx.fillStyle = 'rgba(150,120,60,0.35)';
        ctx.fillRect(cx + (rng.next() - 0.5) * w, cy + (rng.next() - 0.5) * h, 2, 2);
      }
      break;
    case 'shallow':
      drawWaves(ctx, rng, cx, cy, r, 'rgba(255,255,255,0.35)', 4);
      break;
    case 'sea':
      drawWaves(ctx, rng, cx, cy, r, 'rgba(170,210,255,0.25)', 5);
      break;
    case 'reef':
      drawWaves(ctx, rng, cx, cy, r, 'rgba(170,210,255,0.2)', 3);
      for (let i = 0; i < 9; i++) {
        ctx.fillStyle = rng.next() < 0.5 ? '#e98b6d' : '#7d8c96';
        ctx.beginPath();
        ctx.arc(cx + (rng.next() - 0.5) * w * 0.6, cy + (rng.next() - 0.5) * h * 0.5, r * (0.05 + rng.next() * 0.06), 0, Math.PI * 2);
        ctx.fill();
      }
      break;
  }
  // Inner bevel for depth.
  ctx.restore();
  hexPath(ctx, cx, cy, r - 1);
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 2;
  ctx.stroke();
  return c;
}

export function makeBuildingSprite(type: BuildingType, owner: number | null): HTMLCanvasElement {
  const r = SPRITE_R;
  const c = makeCanvas(SQ3 * r + 2, 2 * r + 2);
  const ctx = c.getContext('2d')!;
  const cx = c.width / 2;
  const cy = c.height / 2;
  const col = factionColor(owner);
  const dark = owner === null ? '#5b636e' : FACTION_DARK[owner] ?? '#5b636e';

  // Foundation plate.
  hexPath(ctx, cx, cy + 2, r * 0.78);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fill();
  hexPath(ctx, cx, cy, r * 0.78);
  const pg = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
  pg.addColorStop(0, '#d9dde2');
  pg.addColorStop(1, '#9aa1aa');
  ctx.fillStyle = pg;
  ctx.fill();
  ctx.lineWidth = r * 0.07;
  ctx.strokeStyle = col;
  ctx.stroke();

  const s = r * 0.5;
  ctx.lineJoin = 'round';
  switch (type) {
    case 'hq': {
      ctx.fillStyle = '#5f6875';
      ctx.fillRect(cx - s * 0.75, cy - s * 0.2, s * 1.5, s * 0.9);
      ctx.fillStyle = '#7b8594';
      ctx.fillRect(cx - s * 0.35, cy - s * 0.85, s * 0.7, s * 1.55);
      ctx.fillStyle = '#cfe7ff';
      for (let i = 0; i < 3; i++) ctx.fillRect(cx - s * 0.2, cy - s * 0.7 + i * s * 0.35, s * 0.4, s * 0.15);
      ctx.strokeStyle = '#333';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx + s * 0.3, cy - s * 0.85);
      ctx.lineTo(cx + s * 0.3, cy - s * 1.45);
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(cx + s * 0.3, cy - s * 1.45);
      ctx.lineTo(cx + s * 0.95, cy - s * 1.27);
      ctx.lineTo(cx + s * 0.3, cy - s * 1.08);
      ctx.closePath();
      ctx.fill();
      // Star marker.
      ctx.fillStyle = col;
      starPath(ctx, cx - s * 0.5, cy + s * 0.25, s * 0.22);
      ctx.fill();
      break;
    }
    case 'factory': {
      ctx.fillStyle = '#6b7380';
      ctx.fillRect(cx - s * 0.85, cy - s * 0.2, s * 1.7, s * 0.85);
      ctx.fillStyle = dark;
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.85, cy - s * 0.2);
      for (let i = 0; i < 3; i++) {
        const x0 = cx - s * 0.85 + i * s * 0.567;
        ctx.lineTo(x0 + s * 0.567, cy - s * 0.65);
        ctx.lineTo(x0 + s * 0.567, cy - s * 0.2);
      }
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#4a515c';
      ctx.fillRect(cx + s * 0.45, cy - s * 1.15, s * 0.22, s * 0.6);
      ctx.fillStyle = col;
      ctx.fillRect(cx - s * 0.3, cy + s * 0.15, s * 0.6, s * 0.5);
      break;
    }
    case 'shipyard': {
      ctx.fillStyle = '#3a8fb0';
      ctx.fillRect(cx - s * 0.9, cy + s * 0.1, s * 1.8, s * 0.55);
      ctx.fillStyle = '#6b7380';
      ctx.fillRect(cx - s * 0.9, cy - s * 0.05, s * 1.8, s * 0.18);
      ctx.strokeStyle = col;
      ctx.lineWidth = s * 0.14;
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.5, cy);
      ctx.lineTo(cx - s * 0.5, cy - s * 1.1);
      ctx.lineTo(cx + s * 0.7, cy - s * 1.1);
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#333';
      ctx.beginPath();
      ctx.moveTo(cx + s * 0.55, cy - s * 1.1);
      ctx.lineTo(cx + s * 0.55, cy - s * 0.45);
      ctx.stroke();
      break;
    }
    case 'airfield': {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.5);
      ctx.fillStyle = '#4b525c';
      ctx.fillRect(-s * 1.1, -s * 0.25, s * 2.2, s * 0.5);
      ctx.fillStyle = '#f3f3f3';
      for (let i = -3; i <= 3; i++) ctx.fillRect(i * s * 0.28 - s * 0.08, -s * 0.03, s * 0.16, s * 0.06);
      ctx.restore();
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(cx + s * 0.55, cy - s * 0.6, s * 0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = `bold ${Math.round(s * 0.32)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('H', cx + s * 0.55, cy - s * 0.58);
      break;
    }
    case 'depot': {
      // Two fuel tanks with a connecting pipe.
      ctx.strokeStyle = '#59616c';
      ctx.lineWidth = s * 0.12;
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.5, cy + s * 0.2);
      ctx.lineTo(cx + s * 0.5, cy + s * 0.2);
      ctx.stroke();
      for (const [dx, rr] of [[-0.45, 0.42], [0.5, 0.32]] as const) {
        const x = cx + dx * s;
        const top = cy - s * 0.45;
        const bottom = cy + s * 0.55;
        const tg = ctx.createLinearGradient(x - s * rr, 0, x + s * rr, 0);
        tg.addColorStop(0, '#8e98a6');
        tg.addColorStop(0.45, '#eef1f5');
        tg.addColorStop(1, '#79828f');
        ctx.fillStyle = tg;
        ctx.beginPath();
        ctx.ellipse(x, bottom, s * rr, s * rr * 0.35, 0, 0, Math.PI);
        ctx.lineTo(x - s * rr, top);
        ctx.ellipse(x, top, s * rr, s * rr * 0.35, 0, Math.PI, 0, true);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = col;
        ctx.fillRect(x - s * rr, cy - s * 0.05, s * rr * 2, s * 0.18);
        ctx.fillStyle = '#d5dae1';
        ctx.beginPath();
        ctx.ellipse(x, top, s * rr, s * rr * 0.35, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
  }
  return c;
}

function starPath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    if (i === 0) ctx.moveTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
    else ctx.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
  }
  ctx.closePath();
}

/** Faction token shapes make factions distinguishable without colour. */
function tokenPath(ctx: CanvasRenderingContext2D, owner: number, x: number, y: number, r: number): void {
  ctx.beginPath();
  switch (owner) {
    case 1: {
      const k = r * 0.86;
      ctx.roundRect(x - k, y - k, 2 * k, 2 * k, r * 0.3);
      break;
    }
    case 2:
      ctx.moveTo(x, y - r * 1.08);
      ctx.lineTo(x + r * 1.08, y);
      ctx.lineTo(x, y + r * 1.08);
      ctx.lineTo(x - r * 1.08, y);
      ctx.closePath();
      break;
    case 3:
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        const px = x + r * 1.02 * Math.cos(a);
        const py = y + r * 1.02 * Math.sin(a);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
    default:
      ctx.arc(x, y, r, 0, Math.PI * 2);
  }
}

/** White silhouette of a unit type centred at (x, y) within a box of size s. */
export function drawUnitIcon(ctx: CanvasRenderingContext2D, type: UnitType, x: number, y: number, s: number, color = '#fff'): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s / 100, s / 100);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const tracks = (w: number, yy: number): void => {
    ctx.beginPath();
    ctx.roundRect(-w / 2, yy, w, 14, 7);
    ctx.fill();
  };
  switch (type) {
    case 'ranger':
      ctx.beginPath();
      ctx.arc(0, -22, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(0, -28, 17, 8, 0, Math.PI, 0);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(-15, -8, 30, 36, 8);
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(-26, 18);
      ctx.lineTo(24, -16);
      ctx.stroke();
      break;
    case 'scout':
      ctx.beginPath();
      ctx.moveTo(-36, 8);
      ctx.lineTo(-24, -10);
      ctx.lineTo(10, -10);
      ctx.lineTo(24, 0);
      ctx.lineTo(38, 4);
      ctx.lineTo(38, 12);
      ctx.lineTo(-36, 12);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-10, -10);
      ctx.lineTo(-4, -24);
      ctx.lineTo(8, -24);
      ctx.stroke();
      for (const wx of [-22, 24]) {
        ctx.beginPath();
        ctx.arc(wx, 16, 10, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    case 'lynx':
      tracks(70, 10);
      ctx.beginPath();
      ctx.roundRect(-30, -6, 60, 18, 5);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(-14, -20, 28, 16, 6);
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(10, -13);
      ctx.lineTo(42, -15);
      ctx.stroke();
      break;
    case 'bastion':
      tracks(84, 12);
      ctx.beginPath();
      ctx.roundRect(-38, -8, 76, 22, 4);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(-20, -26, 40, 20, 5);
      ctx.fill();
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(14, -17);
      ctx.lineTo(46, -17);
      ctx.stroke();
      break;
    case 'mortar':
      tracks(60, 12);
      ctx.beginPath();
      ctx.roundRect(-26, -4, 52, 18, 4);
      ctx.fill();
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(-6, 0);
      ctx.lineTo(28, -36);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-6, 0, 10, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'flak':
      tracks(60, 12);
      ctx.beginPath();
      ctx.roundRect(-26, -4, 52, 18, 4);
      ctx.fill();
      ctx.lineWidth = 5;
      for (const dx of [-6, 4]) {
        ctx.beginPath();
        ctx.moveTo(dx, -2);
        ctx.lineTo(dx + 18, -38);
        ctx.stroke();
      }
      break;
    case 'dragonfly':
      ctx.beginPath();
      ctx.ellipse(-6, 2, 22, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(12, 0);
      ctx.lineTo(42, -6);
      ctx.stroke();
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-40, -18);
      ctx.lineTo(30, -18);
      ctx.moveTo(-5, -18);
      ctx.lineTo(-5, -10);
      ctx.moveTo(-20, 22);
      ctx.lineTo(10, 22);
      ctx.stroke();
      break;
    case 'falcon':
      ctx.beginPath();
      ctx.moveTo(0, -40);
      ctx.lineTo(8, -14);
      ctx.lineTo(38, 8);
      ctx.lineTo(38, 16);
      ctx.lineTo(8, 8);
      ctx.lineTo(6, 26);
      ctx.lineTo(16, 36);
      ctx.lineTo(-16, 36);
      ctx.lineTo(-6, 26);
      ctx.lineTo(-8, 8);
      ctx.lineTo(-38, 16);
      ctx.lineTo(-38, 8);
      ctx.lineTo(-8, -14);
      ctx.closePath();
      ctx.fill();
      break;
    case 'cutter':
      ctx.beginPath();
      ctx.moveTo(-40, 0);
      ctx.lineTo(40, 0);
      ctx.lineTo(28, 16);
      ctx.lineTo(-32, 16);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(-14, -16, 24, 16, 3);
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-2, -16);
      ctx.lineTo(-2, -30);
      ctx.stroke();
      break;
    case 'frigate':
      ctx.beginPath();
      ctx.moveTo(-46, -2);
      ctx.lineTo(46, -2);
      ctx.lineTo(34, 18);
      ctx.lineTo(-38, 18);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(-12, -22, 26, 20, 3);
      ctx.fill();
      ctx.lineWidth = 6;
      for (const tx of [-30, 26]) {
        ctx.beginPath();
        ctx.arc(tx, -6, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(tx, -6);
        ctx.lineTo(tx + 16, -12);
        ctx.stroke();
      }
      break;
    case 'supply':
      // Truck with a fuel tank and cross marker.
      ctx.beginPath();
      ctx.roundRect(-40, -14, 54, 26, 4);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(16, 12);
      ctx.lineTo(16, -8);
      ctx.lineTo(30, -8);
      ctx.lineTo(40, 2);
      ctx.lineTo(40, 12);
      ctx.closePath();
      ctx.fill();
      for (const wx of [-26, 2, 28]) {
        ctx.beginPath();
        ctx.arc(wx, 16, 8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(-17, -9, 8, 18);
      ctx.fillRect(-22, -4, 18, 8);
      break;
    case 'ferry':
      ctx.beginPath();
      ctx.moveTo(-44, -4);
      ctx.lineTo(44, -4);
      ctx.lineTo(38, 18);
      ctx.lineTo(-44, 18);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(-34, -4);
      ctx.lineTo(-34, -20);
      ctx.lineTo(24, -20);
      ctx.lineTo(24, -4);
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(30, -24, 12, 20, 2);
      ctx.fill();
      break;
    case 'crane':
      ctx.beginPath();
      ctx.roundRect(-30, -8, 52, 22, 10);
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(20, 0);
      ctx.lineTo(44, -4);
      ctx.stroke();
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-44, -18);
      ctx.lineTo(4, -18);
      ctx.moveTo(-14, -26);
      ctx.lineTo(28, -26);
      ctx.moveTo(-6, -22);
      ctx.lineTo(-6, -8);
      ctx.moveTo(-4, 14);
      ctx.lineTo(-4, 30);
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(-14, 28, 20, 10, 2);
      ctx.fill();
      break;
  }
  ctx.restore();
}

export function makeUnitSprite(type: UnitType, owner: number): HTMLCanvasElement {
  const r = SPRITE_R * 0.62;
  const c = makeCanvas(r * 2.6, r * 2.6);
  const ctx = c.getContext('2d')!;
  const cx = c.width / 2;
  const cy = c.height / 2;
  // Drop shadow.
  ctx.save();
  ctx.translate(3, 5);
  tokenPath(ctx, owner, cx, cy, r);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fill();
  ctx.restore();
  tokenPath(ctx, owner, cx, cy, r);
  const g = ctx.createRadialGradient(cx - r * 0.4, cy - r * 0.5, r * 0.1, cx, cy, r * 1.1);
  g.addColorStop(0, lighten(FACTION_COLORS[owner] ?? NEUTRAL_COLOR, 0.35));
  g.addColorStop(1, FACTION_DARK[owner] ?? '#555');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = r * 0.1;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.stroke();
  drawUnitIcon(ctx, type, cx, cy + 2, r * 1.45);
  return c;
}

function lighten(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (v: number): number => Math.round(v + (255 - v) * amount);
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `rgb(${r},${g},${b})`;
}

export function logoSvg(): string {
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3fe3d4"/><stop offset="1" stop-color="#16857b"/></linearGradient></defs><polygon points="50,4 90,27 90,73 50,96 10,73 10,27" fill="url(#lg)"/><path d="M22 66 Q36 48 50 58 T78 52 L78 70 Q64 78 50 72 T22 74Z" fill="#0b1524" opacity=".85"/><polygon points="50,22 58,44 50,40 42,44" fill="#0b1524"/></svg>`;
}

/** Sprite caches keyed by type/owner/variant. */
export class SpriteCache {
  private readonly cache = new Map<string, HTMLCanvasElement>();

  private get(key: string, make: () => HTMLCanvasElement): HTMLCanvasElement {
    let c = this.cache.get(key);
    if (!c) {
      c = make();
      this.cache.set(key, c);
    }
    return c;
  }

  terrain(type: TerrainType, variant: number): HTMLCanvasElement {
    return this.get(`t:${type}:${variant}`, () => makeTerrainSprite(type, variant));
  }

  building(type: BuildingType, owner: number | null): HTMLCanvasElement {
    return this.get(`b:${type}:${owner}`, () => makeBuildingSprite(type, owner));
  }

  unit(type: UnitType, owner: number): HTMLCanvasElement {
    return this.get(`u:${type}:${owner}`, () => makeUnitSprite(type, owner));
  }
}
