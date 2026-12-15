// Procedural graphics: all terrain, buildings and units are drawn with Canvas 2D
// paths, so the game ships without any third-party art.

import type { BuildingType, TerrainType, UnitType } from '../engine/data.js';
import { Rng } from '../engine/rng.js';

export const FACTION_COLORS = ['#3d7bd9', '#e0454f', '#2fa866', '#e39a24'] as const;
export const FACTION_DARK = ['#2856a3', '#a82c35', '#1d7546', '#a8690f'] as const;
export const NEUTRAL_COLOR = '#9aa0b0';

export function factionColor(owner: number | null): string {
  return owner === null ? NEUTRAL_COLOR : FACTION_COLORS[owner] ?? NEUTRAL_COLOR;
}

/** Sprite radius in pixels; sprites are scaled when drawn. */
export const SPRITE_R = 64;

/** Canvas font stacks; the web fonts are self-hosted via @fontsource (see main.ts). */
export const FONT_DISPLAY = "'Fredoka', system-ui, 'PingFang SC', 'Hiragino Sans', 'Noto Sans CJK SC', sans-serif";
export const FONT_TYPE = "'Special Elite', 'Courier New', 'PingFang SC', 'Hiragino Sans', monospace";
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

/** Felt fabric colours (base fill, darker thread colour). */
const FELT: Record<TerrainType, [string, string]> = {
  plain: ['#8fc463', '#73a64b'],
  road: ['#8fc463', '#73a64b'],
  forest: ['#5a9a45', '#467d35'],
  hills: ['#b9b06e', '#9a9258'],
  mountain: ['#a7907e', '#866f5f'],
  swamp: ['#7d9a5e', '#617c47'],
  beach: ['#f0d49a', '#d4b475'],
  shallow: ['#49a7c4', '#3a8aa3'],
  sea: ['#2f6fa3', '#255a87'],
  reef: ['#3b86b3', '#2d6d95'],
};

export const MINIMAP_COLORS: Record<TerrainType, string> = {
  // Radar tints: land glows in phosphor teal, water stays dark.
  plain: '#2f8f7e', road: '#3aa38f', forest: '#24705f', hills: '#3f9c86', mountain: '#5bb8a3',
  swamp: '#27665a', beach: '#4fae95', shallow: '#164a4c', sea: '#0e2f33', reef: '#1b5556',
};

/** A felt patch: flat fabric, fibre speckles, a soft inner shadow and a stitched seam. */
export function makeTerrainSprite(type: TerrainType, variant: number): HTMLCanvasElement {
  const r = SPRITE_R;
  const k = r / 29; // the design was drawn at a hex radius of 29 px
  const c = makeCanvas(SQ3 * r + 2, 2 * r + 2);
  const ctx = c.getContext('2d')!;
  const cx = c.width / 2;
  const cy = c.height / 2;
  const rng = new Rng(variant * 7919 + type.length * 104729 + type.charCodeAt(0));
  const [base, thread] = FELT[type];
  hexPath(ctx, cx, cy, r + 0.75);
  ctx.save();
  ctx.clip();
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, c.width, c.height);
  // Fibres.
  for (let i = 0; i < 520; i++) {
    ctx.fillStyle = rng.next() < 0.5 ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.08)';
    const sz = 0.8 + rng.next() * 1.6;
    ctx.fillRect(rng.next() * c.width, rng.next() * c.height, sz, sz);
  }
  // Soft inner shadow towards the rim.
  for (let i = 0; i < 6; i++) {
    hexPath(ctx, cx, cy, r - i * 1.6 * k);
    ctx.strokeStyle = `rgba(0,0,0,${0.07 - i * 0.01})`;
    ctx.lineWidth = 2.4 * k;
    ctx.stroke();
  }
  // Stitched seam.
  hexPath(ctx, cx, cy, r - 4.5 * k);
  ctx.setLineDash([3 * k, 3 * k]);
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.3 * k;
  ctx.stroke();
  ctx.setLineDash([]);

  const jx = (rng.next() - 0.5) * 4 * k;
  const jy = (rng.next() - 0.5) * 4 * k;
  const x = cx + jx;
  const y = cy + jy;
  ctx.lineJoin = 'round';
  switch (type) {
    case 'forest':
      // Button-like tree tops.
      for (const [dx, dy] of [[-8, 3], [7, 4], [0, -7]] as const) {
        ctx.beginPath();
        ctx.arc(x + dx * k, y + dy * k, 6 * k, 0, Math.PI * 2);
        ctx.fillStyle = '#3f7a32';
        ctx.fill();
        ctx.strokeStyle = '#2f5e25';
        ctx.lineWidth = k;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x + (dx - 1.5) * k, y + (dy - 1.5) * k, 2 * k, 0, Math.PI * 2);
        ctx.fillStyle = '#6db358';
        ctx.fill();
      }
      break;
    case 'mountain': {
      ctx.beginPath();
      ctx.moveTo(x - 15 * k, y + 9 * k);
      ctx.lineTo(x - 3 * k, y - 12 * k);
      ctx.lineTo(x + 5 * k, y);
      ctx.lineTo(x + 9 * k, y - 6 * k);
      ctx.lineTo(x + 17 * k, y + 9 * k);
      ctx.closePath();
      ctx.fillStyle = '#8b7464';
      ctx.fill();
      ctx.strokeStyle = '#6b5546';
      ctx.lineWidth = 1.2 * k;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - 7 * k, y - 5 * k);
      ctx.lineTo(x - 3 * k, y - 12 * k);
      ctx.lineTo(x + k, y - 6 * k);
      ctx.closePath();
      ctx.fillStyle = '#fff7ea';
      ctx.fill();
      break;
    }
    case 'hills':
      ctx.beginPath();
      ctx.moveTo(x - 14 * k, y + 6 * k);
      ctx.quadraticCurveTo(x - 6 * k, y - 8 * k, x + 2 * k, y + 6 * k);
      ctx.moveTo(x - 2 * k, y + 6 * k);
      ctx.quadraticCurveTo(x + 6 * k, y - 4 * k, x + 14 * k, y + 6 * k);
      ctx.strokeStyle = '#8f8746';
      ctx.lineWidth = 2 * k;
      ctx.lineCap = 'round';
      ctx.stroke();
      break;
    case 'swamp':
      for (const [dx, dy, w] of [[-7, 3, 7], [6, -3, 6]] as const) {
        ctx.beginPath();
        ctx.ellipse(x + dx * k, y + dy * k, w * k, w * 0.45 * k, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#4f7f86';
        ctx.fill();
      }
      ctx.strokeStyle = '#4e6b35';
      ctx.lineWidth = 1.6 * k;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const dx of [-2, 1, 4]) {
        ctx.moveTo(x + dx * k, y + 8 * k);
        ctx.lineTo(x + (dx + 1) * k, y - 2 * k);
      }
      ctx.stroke();
      break;
    case 'beach':
      ctx.fillStyle = thread;
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.arc(x + (rng.next() - 0.5) * 24 * k, y + (rng.next() - 0.5) * 20 * k, 1.2 * k, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    case 'reef':
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.arc(x + (rng.next() - 0.5) * 18 * k, y + (rng.next() - 0.5) * 14 * k, (1.6 + rng.next()) * k, 0, Math.PI * 2);
        ctx.fillStyle = i % 2 ? '#ff9a7a' : '#ffc0a0';
        ctx.fill();
      }
      break;
    case 'shallow':
    case 'sea':
      ctx.beginPath();
      ctx.moveTo(x - 9 * k, y);
      for (let i = 0; i < 3; i++) {
        ctx.quadraticCurveTo(x + (-6 + i * 6) * k, y - 4 * k, x + (-3 + i * 6) * k, y);
        ctx.quadraticCurveTo(x + (i * 6) * k, y + 4 * k, x + (3 + i * 6) * k, y);
      }
      ctx.setLineDash([2.5 * k, 2.5 * k]);
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1.5 * k;
      ctx.stroke();
      ctx.setLineDash([]);
      break;
    default:
      break;
  }
  ctx.restore();
  return c;
}

/** Buildings: a cream felt plate with a team-coloured rim and an appliqué symbol. */
export function makeBuildingSprite(type: BuildingType, owner: number | null): HTMLCanvasElement {
  const r = SPRITE_R;
  const k = r / 29;
  const c = makeCanvas(SQ3 * r + 2, 2 * r + 2);
  const ctx = c.getContext('2d')!;
  const x = c.width / 2;
  const y = c.height / 2;
  const col = factionColor(owner);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 4.4 * k;
  ctx.shadowOffsetY = 3 * k;
  hexPath(ctx, x, y, r - 5 * k);
  ctx.fillStyle = '#fff4dc';
  ctx.fill();
  ctx.restore();
  hexPath(ctx, x, y, r - 5 * k);
  ctx.strokeStyle = col;
  ctx.lineWidth = 3.5 * k;
  ctx.stroke();
  hexPath(ctx, x, y, r - 9 * k);
  ctx.setLineDash([2.4 * k, 2.2 * k]);
  ctx.strokeStyle = 'rgba(43,36,51,0.25)';
  ctx.lineWidth = k;
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = col;
  ctx.strokeStyle = col;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  switch (type) {
    case 'hq':
      ctx.fillRect(x - 10 * k, y - 6 * k, 20 * k, 14 * k);
      ctx.beginPath();
      ctx.moveTo(x - 12 * k, y - 6 * k);
      ctx.lineTo(x, y - 15 * k);
      ctx.lineTo(x + 12 * k, y - 6 * k);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fff4dc';
      ctx.fillRect(x - 2.5 * k, y + k, 5 * k, 7 * k);
      ctx.strokeStyle = '#2b2433';
      ctx.lineWidth = 1.5 * k;
      ctx.beginPath();
      ctx.moveTo(x, y - 15 * k);
      ctx.lineTo(x, y - 22 * k);
      ctx.stroke();
      ctx.fillStyle = '#f7b733';
      ctx.beginPath();
      ctx.moveTo(x, y - 22 * k);
      ctx.lineTo(x + 7 * k, y - 19.5 * k);
      ctx.lineTo(x, y - 17 * k);
      ctx.closePath();
      ctx.fill();
      break;
    case 'factory':
      ctx.beginPath();
      ctx.moveTo(x - 12 * k, y + 8 * k);
      ctx.lineTo(x - 12 * k, y - 3 * k);
      for (let i = 0; i < 3; i++) {
        ctx.lineTo(x + (-6 + i * 6) * k, y - 8 * k);
        ctx.lineTo(x + (-6 + i * 6) * k, y - 3 * k);
      }
      ctx.lineTo(x + 6 * k, y + 8 * k);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#6b5c48';
      ctx.fillRect(x + 7 * k, y - 14 * k, 4 * k, 10 * k);
      ctx.fillStyle = '#d9d2c3';
      ctx.beginPath();
      ctx.arc(x + 10 * k, y - 17 * k, 3 * k, 0, Math.PI * 2);
      ctx.arc(x + 13 * k, y - 20 * k, 2.2 * k, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'shipyard':
      ctx.beginPath();
      ctx.moveTo(x - 12 * k, y + 2 * k);
      ctx.lineTo(x + 12 * k, y + 2 * k);
      ctx.lineTo(x + 8 * k, y + 9 * k);
      ctx.lineTo(x - 8 * k, y + 9 * k);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(x - 5 * k, y - 4 * k, 9 * k, 6 * k);
      ctx.lineWidth = 2 * k;
      ctx.beginPath();
      ctx.moveTo(x - 9 * k, y + 2 * k);
      ctx.lineTo(x - 9 * k, y - 14 * k);
      ctx.lineTo(x + 4 * k, y - 10 * k);
      ctx.moveTo(x + 2 * k, y - 10.5 * k);
      ctx.lineTo(x + 2 * k, y - 6 * k);
      ctx.stroke();
      break;
    case 'airfield':
      // Rocket launch pad.
      ctx.setLineDash([4 * k, 3 * k]);
      ctx.lineWidth = 2.5 * k;
      ctx.beginPath();
      ctx.arc(x, y, 12 * k, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x, y - 10 * k);
      ctx.quadraticCurveTo(x + 5 * k, y - 4 * k, x + 3 * k, y + 4 * k);
      ctx.lineTo(x - 3 * k, y + 4 * k);
      ctx.quadraticCurveTo(x - 5 * k, y - 4 * k, x, y - 10 * k);
      ctx.fill();
      ctx.fillStyle = '#f7b733';
      ctx.beginPath();
      ctx.moveTo(x - 2 * k, y + 4 * k);
      ctx.quadraticCurveTo(x, y + 10 * k, x + 2 * k, y + 4 * k);
      ctx.fill();
      break;
    case 'depot':
      for (const [dx, dy] of [[-6, 2], [6, 2], [0, -7]] as const) {
        ctx.fillStyle = col;
        ctx.fillRect(x + (dx - 5) * k, y + (dy - 4.5) * k, 10 * k, 9 * k);
        ctx.strokeStyle = '#fff4dc';
        ctx.lineWidth = 1.2 * k;
        ctx.beginPath();
        ctx.moveTo(x + (dx - 5) * k, y + (dy - 4.5) * k);
        ctx.lineTo(x + (dx + 5) * k, y + (dy + 4.5) * k);
        ctx.moveTo(x + (dx + 5) * k, y + (dy - 4.5) * k);
        ctx.lineTo(x + (dx - 5) * k, y + (dy + 4.5) * k);
        ctx.stroke();
      }
      break;
  }
  return c;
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

/** Units: embroidered badges with bear ears in team colour and a white unit symbol. */
export function makeUnitSprite(type: UnitType, owner: number): HTMLCanvasElement {
  const r = SPRITE_R * 0.62;
  const k = r / 17.5;
  const c = makeCanvas(r * 2.6, r * 2.6);
  const ctx = c.getContext('2d')!;
  const cx = c.width / 2;
  const cy = c.height / 2 + 2 * k;
  const col = FACTION_COLORS[owner] ?? NEUTRAL_COLOR;
  const dark = FACTION_DARK[owner] ?? '#555';
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 4 * k;
  ctx.shadowOffsetY = 3 * k;
  for (const ex of [-12, 12]) {
    ctx.beginPath();
    ctx.arc(cx + ex * k, cy - 13 * k, 6.5 * k, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 2 * k;
  ctx.strokeStyle = dark;
  for (const ex of [-12, 12]) {
    ctx.beginPath();
    ctx.arc(cx + ex * k, cy - 13 * k, 6.5 * k, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + ex * k, cy - 13 * k, 3 * k, 0, Math.PI * 2);
    ctx.fillStyle = '#ffd9b8';
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.45, r * 0.1, cx, cy, r * 1.05);
  g.addColorStop(0, lighten(col, 0.2));
  g.addColorStop(1, col);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = 2.2 * k;
  ctx.strokeStyle = dark;
  ctx.stroke();
  // The stitched inner ring keeps a per-faction shape, so teams differ without colour.
  tokenPath(ctx, owner, cx, cy, r * 0.8);
  ctx.setLineDash([2.4 * k, 2.2 * k]);
  ctx.lineWidth = 1.3 * k;
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.stroke();
  ctx.setLineDash([]);
  drawUnitIcon(ctx, type, cx, cy + k, r * 1.3);
  return c;
}

/** Polaroid portrait for the dossier: a bear agent with goggles and a team-coloured cap. */
export function drawBearPortrait(ctx: CanvasRenderingContext2D, owner: number, w: number, h: number): void {
  const col = FACTION_COLORS[owner] ?? NEUTRAL_COLOR;
  const bg = ctx.createRadialGradient(w / 2, h * 0.4, 2, w / 2, h / 2, w * 0.7);
  bg.addColorStop(0, '#bfe3f5');
  bg.addColorStop(1, '#6fa9d4');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  const cx = w / 2;
  const cy = h * 0.58;
  const s = Math.min(w, h) / 100;
  const fur = '#b07a4a';
  const furDark = '#7d5230';
  ctx.lineWidth = 2.5 * s;
  ctx.strokeStyle = furDark;
  for (const ex of [-27, 27]) {
    ctx.beginPath();
    ctx.arc(cx + ex * s, cy - 26 * s, 13 * s, 0, Math.PI * 2);
    ctx.fillStyle = fur;
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + ex * s, cy - 26 * s, 6 * s, 0, Math.PI * 2);
    ctx.fillStyle = '#e8b48a';
    ctx.fill();
  }
  ctx.beginPath();
  ctx.ellipse(cx, cy, 34 * s, 31 * s, 0, 0, Math.PI * 2);
  ctx.fillStyle = fur;
  ctx.fill();
  ctx.stroke();
  // Cap in team colour.
  ctx.beginPath();
  ctx.ellipse(cx, cy - 17 * s, 30 * s, 15 * s, 0, Math.PI, 0);
  ctx.fillStyle = col;
  ctx.fill();
  ctx.fillRect(cx - 30 * s, cy - 18 * s, 60 * s, 5 * s);
  // Goggles.
  ctx.fillStyle = '#1d1a24';
  ctx.beginPath();
  ctx.roundRect(cx - 26 * s, cy - 8 * s, 52 * s, 14 * s, 7 * s);
  ctx.fill();
  ctx.fillStyle = '#49c6b6';
  for (const ex of [-12, 12]) {
    ctx.beginPath();
    ctx.ellipse(cx + ex * s, cy - s, 8 * s, 4.5 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // Muzzle.
  ctx.beginPath();
  ctx.ellipse(cx, cy + 15 * s, 14 * s, 10 * s, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#e8b48a';
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, cy + 11 * s, 5 * s, 3.5 * s, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#2b2433';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - 5 * s, cy + 18 * s);
  ctx.quadraticCurveTo(cx, cy + 22 * s, cx + 5 * s, cy + 18 * s);
  ctx.strokeStyle = '#2b2433';
  ctx.lineWidth = 2 * s;
  ctx.stroke();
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
  // Felt hex badge with bear ears, a stitched seam and a little rocket.
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="24" cy="20" r="13" fill="#ff6b3d" stroke="#c94a24" stroke-width="3"/><circle cx="24" cy="20" r="6" fill="#ffd9b8"/><circle cx="76" cy="20" r="13" fill="#ff6b3d" stroke="#c94a24" stroke-width="3"/><circle cx="76" cy="20" r="6" fill="#ffd9b8"/><polygon points="50,8 88,30 88,72 50,94 12,72 12,30" fill="#ff6b3d" stroke="#c94a24" stroke-width="4" stroke-linejoin="round"/><polygon points="50,17 80,34 80,68 50,85 20,68 20,34" fill="none" stroke="#f3e6c8" stroke-width="2.5" stroke-dasharray="5 4"/><path d="M50 30 C58 38 58 54 55 62 L45 62 C42 54 42 38 50 30Z" fill="#f3e6c8"/><circle cx="50" cy="45" r="4" fill="#49c6b6"/><path d="M45 56 L38 66 L45 63Z M55 56 L62 66 L55 63Z" fill="#f7b733"/><path d="M47 63 L50 72 L53 63Z" fill="#f7b733"/></svg>`;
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
