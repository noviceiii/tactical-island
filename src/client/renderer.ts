// Canvas renderer: camera, map, units, overlays, animations and minimap.

import { MAX_HP, UNITS, veteranLevel } from '../engine/data.js';
import { hexToPixel, neighbours, pixelToHex, type Coord } from '../engine/hex.js';
import { inBounds, tileAt } from '../engine/maps.js';
import { canAct, capturable, indexToCoord, lowOnSupplies, tileIndex, unitById } from '../engine/rules.js';
import type { GameState, Unit } from '../engine/types.js';
import { MINIMAP_COLORS, SPRITE_R, SpriteCache, factionColor, hexPath } from './sprites.js';

const BASE_R = 34;
const SQ3 = Math.sqrt(3);

interface MoveAnim {
  path: Coord[];
  start: number;
  duration: number;
}

interface Effect {
  kind: 'text' | 'boom' | 'shot';
  at: Coord;
  from?: Coord;
  text?: string;
  color?: string;
  start: number;
  duration: number;
}

export interface Overlays {
  reach: Set<number>;
  targets: Set<number>;
  path: Coord[];
  hover: Coord | null;
  selected: Coord | null;
  production: Set<number>;
}

export const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly sprites = new SpriteCache();
  private state: GameState | null = null;
  private viewer: number | null = null;
  private vis: Uint8Array | null = null;
  private dpr = 1;
  private dirty = true;
  private frame = 0;
  private readonly anims = new Map<number, MoveAnim>();
  private effects: Effect[] = [];
  camera = { x: 0, y: 0, zoom: 1 };
  overlays: Overlays = { reach: new Set(), targets: new Set(), path: [], hover: null, selected: null, production: new Set() };
  onFrame: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.resize();
    const loop = (): void => {
      this.frame = requestAnimationFrame(loop);
      const animating = this.anims.size > 0 || this.effects.length > 0 || this.overlays.targets.size > 0;
      if (this.dirty || animating) {
        this.dirty = false;
        this.draw(performance.now());
        this.onFrame?.();
      }
    };
    this.frame = requestAnimationFrame(loop);
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
  }

  get hexR(): number {
    return BASE_R * this.camera.zoom;
  }

  resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(rect.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * this.dpr));
    this.clampCamera();
    this.invalidate();
  }

  invalidate(): void {
    this.dirty = true;
  }

  setState(state: GameState, viewer: number | null, vis: Uint8Array): void {
    const first = this.state === null;
    this.state = state;
    this.viewer = viewer;
    this.vis = vis;
    if (first) this.focusStart();
    this.invalidate();
  }

  // ---------------------------------------------------------------- camera

  private get viewW(): number {
    return this.canvas.width / this.dpr;
  }

  private get viewH(): number {
    return this.canvas.height / this.dpr;
  }

  worldSize(): { w: number; h: number } {
    if (!this.state) return { w: 0, h: 0 };
    const r = this.hexR;
    return { w: SQ3 * r * (this.state.map.width + 0.5), h: r * (1.5 * this.state.map.height + 0.5) };
  }

  clampCamera(): void {
    const { w, h } = this.worldSize();
    const margin = 120;
    const clamp = (v: number, size: number, view: number): number =>
      size + 2 * margin < view ? (size - view) / 2 : Math.min(Math.max(v, -margin), size - view + margin);
    this.camera.x = clamp(this.camera.x, w, this.viewW);
    this.camera.y = clamp(this.camera.y, h, this.viewH);
  }

  pan(dx: number, dy: number): void {
    this.camera.x -= dx;
    this.camera.y -= dy;
    this.clampCamera();
    this.invalidate();
  }

  zoomAt(factor: number, sx: number, sy: number): void {
    const before = this.camera.zoom;
    const after = Math.min(2.2, Math.max(0.45, before * factor));
    if (after === before) return;
    const wx = (this.camera.x + sx) / before;
    const wy = (this.camera.y + sy) / before;
    this.camera.zoom = after;
    this.camera.x = wx * after - sx;
    this.camera.y = wy * after - sy;
    this.clampCamera();
    this.invalidate();
  }

  centerOn(c: Coord): void {
    const { px, py } = hexToPixel(c, this.hexR);
    this.camera.x = px - this.viewW / 2;
    this.camera.y = py - this.viewH / 2;
    this.clampCamera();
    this.invalidate();
  }

  /** Centres on c only if it is near or beyond the screen edge. */
  ensureVisible(c: Coord): void {
    const { px, py } = hexToPixel(c, this.hexR);
    const sx = px - this.camera.x;
    const sy = py - this.camera.y;
    const m = 80;
    if (sx < m || sy < m || sx > this.viewW - m || sy > this.viewH - m) this.centerOn(c);
  }

  private focusStart(): void {
    const s = this.state!;
    const p = this.viewer ?? s.current;
    const hq = s.map.tiles.findIndex((t) => t.building?.type === 'hq' && t.building.owner === p);
    if (hq >= 0) this.centerOn(indexToCoord(s.map, hq));
    else this.centerOn({ x: Math.floor(s.map.width / 2), y: Math.floor(s.map.height / 2) });
  }

  toScreen(c: Coord): { x: number; y: number } {
    const { px, py } = hexToPixel(c, this.hexR);
    return { x: px - this.camera.x, y: py - this.camera.y };
  }

  screenToHex(sx: number, sy: number): Coord | null {
    if (!this.state) return null;
    const c = pixelToHex(sx + this.camera.x, sy + this.camera.y, this.hexR);
    return inBounds(this.state.map, c) ? c : null;
  }

  // ------------------------------------------------------------ animations

  animateMove(unitId: number, path: Coord[]): number {
    if (path.length < 2 || reducedMotion()) return 0;
    const duration = Math.min(110 * (path.length - 1), 900);
    this.anims.set(unitId, { path, start: performance.now(), duration });
    return duration;
  }

  effect(kind: Effect['kind'], at: Coord, opts: { from?: Coord; text?: string; color?: string; delay?: number } = {}): void {
    if (reducedMotion() && kind !== 'text') return;
    const duration = kind === 'text' ? 1100 : kind === 'boom' ? 650 : 260;
    this.effects.push({ kind, at, from: opts.from, text: opts.text, color: opts.color, start: performance.now() + (opts.delay ?? 0), duration });
  }

  private unitPos(u: Unit, now: number): { px: number; py: number } {
    const r = this.hexR;
    const anim = this.anims.get(u.id);
    if (anim) {
      const t = (now - anim.start) / anim.duration;
      if (t >= 1) this.anims.delete(u.id);
      else {
        const f = Math.max(0, t) * (anim.path.length - 1);
        const i = Math.floor(f);
        const a = hexToPixel(anim.path[i]!, r);
        const b = hexToPixel(anim.path[Math.min(i + 1, anim.path.length - 1)]!, r);
        const k = f - i;
        return { px: a.px + (b.px - a.px) * k, py: a.py + (b.py - a.py) * k };
      }
    }
    return hexToPixel(u, r);
  }

  // ----------------------------------------------------------------- draw

  private draw(now: number): void {
    const ctx = this.ctx;
    const s = this.state;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const bg = ctx.createLinearGradient(0, 0, 0, this.viewH);
    bg.addColorStop(0, '#0c2238');
    bg.addColorStop(1, '#061220');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.viewW, this.viewH);
    if (!s) return;
    const map = s.map;
    const r = this.hexR;
    const scale = r / SPRITE_R;
    ctx.translate(-Math.round(this.camera.x), -Math.round(this.camera.y));

    const x0 = Math.max(0, Math.floor(this.camera.x / (SQ3 * r)) - 1);
    const x1 = Math.min(map.width - 1, Math.ceil((this.camera.x + this.viewW) / (SQ3 * r)) + 1);
    const y0 = Math.max(0, Math.floor(this.camera.y / (1.5 * r)) - 1);
    const y1 = Math.min(map.height - 1, Math.ceil((this.camera.y + this.viewH) / (1.5 * r)) + 1);

    // Terrain.
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * map.width + x;
        const t = map.tiles[i]!;
        const { px, py } = hexToPixel({ x, y }, r);
        const sprite = this.sprites.terrain(t.terrain === 'road' ? 'plain' : t.terrain, (i * 2654435761) % 3 >>> 0);
        ctx.drawImage(sprite, px - (sprite.width * scale) / 2, py - (sprite.height * scale) / 2, sprite.width * scale, sprite.height * scale);
      }
    }
    // Roads connect to neighbouring roads and buildings.
    ctx.lineCap = 'round';
    for (const pass of [0, 1]) {
      ctx.strokeStyle = pass === 0 ? '#8c7548' : '#d9c48e';
      ctx.lineWidth = r * (pass === 0 ? 0.34 : 0.24);
      ctx.beginPath();
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const t = map.tiles[y * map.width + x]!;
          if (t.terrain !== 'road') continue;
          const a = hexToPixel({ x, y }, r);
          let linked = false;
          for (const n of neighbours({ x, y })) {
            const nt = tileAt(map, n);
            if (!nt || (nt.terrain !== 'road' && !nt.building)) continue;
            const b = hexToPixel(n, r);
            ctx.moveTo(a.px, a.py);
            ctx.lineTo((a.px + b.px) / 2, (a.py + b.py) / 2);
            linked = true;
          }
          if (!linked) {
            ctx.moveTo(a.px - r * 0.3, a.py);
            ctx.lineTo(a.px + r * 0.3, a.py);
          }
        }
      }
      ctx.stroke();
    }
    // Grid and buildings.
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(0,0,0,0.16)';
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const t = map.tiles[y * map.width + x]!;
        const { px, py } = hexToPixel({ x, y }, r);
        hexPath(ctx, px, py, r);
        ctx.stroke();
        if (t.building) {
          const sp = this.sprites.building(t.building.type, t.building.owner);
          ctx.drawImage(sp, px - (sp.width * scale) / 2, py - (sp.height * scale) / 2, sp.width * scale, sp.height * scale);
        }
      }
    }
    // Fog.
    if (this.vis && s.fog) {
      ctx.fillStyle = 'rgba(4,10,20,0.5)';
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          if (this.vis[y * map.width + x]) continue;
          const { px, py } = hexToPixel({ x, y }, r);
          hexPath(ctx, px, py, r + 0.5);
          ctx.fill();
        }
      }
    }
    // Overlays.
    const o = this.overlays;
    const fillSet = (set: Set<number>, fill: string, stroke: string): void => {
      for (const i of set) {
        const { px, py } = hexToPixel(indexToCoord(map, i), r);
        hexPath(ctx, px, py, r - 1.5);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    };
    fillSet(o.reach, 'rgba(34,195,181,0.22)', 'rgba(120,255,240,0.45)');
    fillSet(o.production, 'rgba(242,184,75,0.2)', 'rgba(242,184,75,0.8)');
    if (o.path.length > 1) {
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = Math.max(2, r * 0.09);
      ctx.setLineDash([r * 0.18, r * 0.14]);
      ctx.beginPath();
      o.path.forEach((c, i) => {
        const { px, py } = hexToPixel(c, r);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      const end = hexToPixel(o.path[o.path.length - 1]!, r);
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(end.px, end.py, r * 0.14, 0, Math.PI * 2);
      ctx.fill();
    }

    // Units.
    const units = [...s.units].sort((a, b) => a.y - b.y || a.x - b.x);
    const unitScale = (r * 1.32) / (SPRITE_R * 1.24);
    for (const u of units) {
      const { px, py } = this.unitPos(u, now);
      const def = UNITS[u.type];
      const sp = this.sprites.unit(u.type, u.owner);
      const done = canAct(s, u.owner) && (s.phase === 'move' ? u.moved && !u.cargo?.some((c) => !c.moved) : u.attacked || (def.indirect && u.moved));
      const bob = def.domain === 'air' && !reducedMotion() ? Math.sin(now / 400 + u.id) * r * 0.04 - r * 0.08 : 0;
      ctx.globalAlpha = done ? 0.55 : 1;
      const w = sp.width * unitScale;
      const h = sp.height * unitScale;
      ctx.drawImage(sp, px - w / 2, py - h / 2 + bob, w, h);
      ctx.globalAlpha = 1;
      // HP bar.
      if (u.hp < MAX_HP) {
        const bw = r * 0.9;
        const by = py + r * 0.55;
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillRect(px - bw / 2 - 1, by - 1, bw + 2, r * 0.14 + 2);
        ctx.fillStyle = u.hp > 6 ? '#5fd68a' : u.hp > 3 ? '#f2b84b' : '#ef5d5d';
        ctx.fillRect(px - bw / 2, by, (bw * u.hp) / MAX_HP, r * 0.14);
      }
      if (u.hp < MAX_HP || r > 30) {
        ctx.font = `700 ${Math.round(r * 0.32)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(0,0,0,0.8)';
        const tx = px + r * 0.5;
        const ty = py + r * 0.35;
        if (u.hp < MAX_HP) {
          ctx.strokeText(String(u.hp), tx, ty);
          ctx.fillStyle = '#fff';
          ctx.fillText(String(u.hp), tx, ty);
        }
      }
      // Cargo counter on transports.
      if (u.cargo && u.cargo.length > 0) {
        const bx = px + r * 0.5;
        const by = py - r * 0.5;
        ctx.fillStyle = '#0b1524';
        ctx.strokeStyle = '#7cf2e6';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(bx, by, r * 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#7cf2e6';
        ctx.font = `700 ${Math.round(r * 0.26)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(u.cargo.length), bx, by + 0.5);
      }
      // Low on ammunition or fuel.
      if (u.owner === this.viewer && lowOnSupplies(s, u)) {
        const wx = px - r * 0.5;
        const wy = py + r * 0.42;
        ctx.fillStyle = '#f2b84b';
        ctx.beginPath();
        ctx.moveTo(wx, wy - r * 0.18);
        ctx.lineTo(wx + r * 0.17, wy + r * 0.12);
        ctx.lineTo(wx - r * 0.17, wy + r * 0.12);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#0b1524';
        ctx.fillRect(wx - r * 0.02, wy - r * 0.07, r * 0.04, r * 0.1);
      }
      const lvl = veteranLevel(u.xp);
      for (let k = 0; k < lvl; k++) {
        const cx = px - r * 0.52;
        const cy = py - r * 0.45 + k * r * 0.15;
        ctx.strokeStyle = '#f2b84b';
        ctx.lineWidth = Math.max(1.5, r * 0.07);
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.12, cy);
        ctx.lineTo(cx, cy - r * 0.1);
        ctx.lineTo(cx + r * 0.12, cy);
        ctx.stroke();
      }
      if (u.capturing || (def.canCapture && capturable(s, u.owner, tileAt(map, u)?.building))) {
        ctx.fillStyle = factionColor(u.owner);
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(px + r * 0.35, py - r * 0.75);
        ctx.lineTo(px + r * 0.35, py - r * 0.35);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(px + r * 0.35, py - r * 0.75);
        ctx.lineTo(px + r * 0.7, py - r * 0.65);
        ctx.lineTo(px + r * 0.35, py - r * 0.55);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Capture-the-flag banners: at home on the HQ, or above the carrier.
    for (const f of s.flags) {
      const carrier = f.carrier === null ? undefined : unitById(s, f.carrier);
      if (f.carrier !== null && !carrier) continue;
      const { px, py } = carrier ? this.unitPos(carrier, now) : hexToPixel(f.home, r);
      const wave = reducedMotion() ? 0 : Math.sin(now / 250 + f.owner) * r * 0.05;
      const x = px - r * 0.05;
      const top = py - r * (carrier ? 1.25 : 0.95);
      ctx.strokeStyle = '#f4f7fb';
      ctx.lineWidth = Math.max(2, r * 0.07);
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, top + r * 0.75);
      ctx.stroke();
      ctx.fillStyle = factionColor(f.owner);
      ctx.strokeStyle = '#0b1420';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.quadraticCurveTo(x + r * 0.3, top + wave, x + r * 0.6, top + r * 0.12);
      ctx.lineTo(x + r * 0.6, top + r * 0.12);
      ctx.quadraticCurveTo(x + r * 0.3, top + r * 0.4 + wave, x, top + r * 0.36);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Attack targets pulse.
    const pulse = reducedMotion() ? 0.5 : (Math.sin(now / 180) + 1) / 2;
    for (const i of o.targets) {
      const { px, py } = hexToPixel(indexToCoord(map, i), r);
      hexPath(ctx, px, py, r - 2);
      ctx.strokeStyle = `rgba(255,${80 + pulse * 60},${80 + pulse * 40},${0.7 + pulse * 0.3})`;
      ctx.lineWidth = Math.max(2.5, r * 0.1);
      ctx.stroke();
    }
    if (o.selected) {
      const { px, py } = hexToPixel(o.selected, r);
      hexPath(ctx, px, py, r - 1);
      ctx.strokeStyle = '#3fe3d4';
      ctx.lineWidth = Math.max(2.5, r * 0.1);
      ctx.shadowColor = '#3fe3d4';
      ctx.shadowBlur = 12;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    if (o.hover) {
      const { px, py } = hexToPixel(o.hover, r);
      hexPath(ctx, px, py, r - 1);
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Effects.
    this.effects = this.effects.filter((e) => now < e.start + e.duration);
    for (const e of this.effects) {
      const t = (now - e.start) / e.duration;
      if (t < 0) continue;
      const { px, py } = hexToPixel(e.at, r);
      if (e.kind === 'text') {
        ctx.globalAlpha = 1 - t * t;
        ctx.font = `800 ${Math.round(r * 0.5)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        ctx.strokeText(e.text ?? '', px, py - r * 0.4 - t * r * 0.8);
        ctx.fillStyle = e.color ?? '#fff';
        ctx.fillText(e.text ?? '', px, py - r * 0.4 - t * r * 0.8);
        ctx.globalAlpha = 1;
      } else if (e.kind === 'boom') {
        const rad = r * (0.3 + t * 0.9);
        const g = ctx.createRadialGradient(px, py, 0, px, py, rad);
        g.addColorStop(0, `rgba(255,240,180,${1 - t})`);
        g.addColorStop(0.5, `rgba(255,140,40,${0.8 * (1 - t)})`);
        g.addColorStop(1, 'rgba(120,40,10,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.fill();
      } else if (e.kind === 'shot' && e.from) {
        const a = hexToPixel(e.from, r);
        const x = a.px + (px - a.px) * t;
        const y = a.py + (py - a.py) * t - Math.sin(t * Math.PI) * r * 0.6;
        ctx.fillStyle = '#ffe9a8';
        ctx.shadowColor = '#ffb347';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(x, y, r * 0.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    }
  }

  // --------------------------------------------------------------- minimap

  drawMinimap(canvas: HTMLCanvasElement): void {
    const s = this.state;
    if (!s) return;
    const ctx = canvas.getContext('2d')!;
    const cell = Math.max(3, Math.floor(Math.min(200 / s.map.width, 150 / s.map.height)));
    const w = Math.ceil(cell * (s.map.width + 0.5));
    const h = cell * s.map.height;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    ctx.clearRect(0, 0, w, h);
    s.map.tiles.forEach((t, i) => {
      const x = i % s.map.width;
      const y = Math.floor(i / s.map.width);
      const ox = (y & 1) * cell * 0.5;
      ctx.fillStyle = t.building ? factionColor(t.building.owner) : MINIMAP_COLORS[t.terrain];
      ctx.fillRect(x * cell + ox, y * cell, cell, cell);
      if (s.fog && this.vis && !this.vis[i]) {
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.fillRect(x * cell + ox, y * cell, cell, cell);
      }
    });
    for (const u of s.units) {
      ctx.fillStyle = factionColor(u.owner);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1;
      const ox = (u.y & 1) * cell * 0.5;
      ctx.beginPath();
      ctx.arc(u.x * cell + ox + cell / 2, u.y * cell + cell / 2, Math.max(1.5, cell * 0.45), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    // Camera rectangle.
    const ws = this.worldSize();
    const fx = w / ws.w;
    const fy = h / ws.h;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(this.camera.x * fx, this.camera.y * fy, this.viewW * fx, this.viewH * fy);
  }

  minimapToWorld(canvas: HTMLCanvasElement, mx: number, my: number): void {
    const ws = this.worldSize();
    this.camera.x = (mx / canvas.width) * ws.w - this.viewW / 2;
    this.camera.y = (my / canvas.height) * ws.h - this.viewH / 2;
    this.clampCamera();
    this.invalidate();
  }

  tileIndexOf(c: Coord): number {
    return tileIndex(this.state!.map, c);
  }
}
