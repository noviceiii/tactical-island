// Canvas renderer: camera, map, units, overlays, animations and minimap.

import { MAX_HP, UNITS, veteranLevel } from '../engine/data.js';
import { hexToPixel, neighbours, pixelToHex, type Coord } from '../engine/hex.js';
import { inBounds, tileAt } from '../engine/maps.js';
import { canAct, capturable, indexToCoord, lowOnSupplies, tileIndex, unitById } from '../engine/rules.js';
import type { GameState, Unit } from '../engine/types.js';
import { FONT_DISPLAY, MINIMAP_COLORS, SPRITE_R, SpriteCache, factionColor, hexPath } from './sprites.js';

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
  /** Screen width on the left covered by a panel (tutorial coach); the camera keeps the map clear of it. */
  insetLeft = 0;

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
    const clamp = (v: number, size: number, view: number, inset: number): number =>
      size + 2 * margin + inset < view ? (size - view - inset) / 2 : Math.min(Math.max(v, -margin - inset), size - view + margin);
    this.camera.x = clamp(this.camera.x, w, this.viewW, this.insetLeft);
    this.camera.y = clamp(this.camera.y, h, this.viewH, 0);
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
    this.camera.x = px - (this.viewW + this.insetLeft) / 2;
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
    if (sx < m + this.insetLeft || sy < m || sx > this.viewW - m || sy > this.viewH - m) this.centerOn(c);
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
    const bg = ctx.createRadialGradient(this.viewW * 0.45, this.viewH * 0.55, 0, this.viewW * 0.45, this.viewH * 0.55, Math.max(this.viewW, this.viewH) * 0.75);
    bg.addColorStop(0, '#2e2452');
    bg.addColorStop(0.62, '#14101f');
    bg.addColorStop(1, '#0c0914');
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
    // Sewn ribbon: dark edge, ribbon body, then a dashed stitch line along the middle.
    for (const pass of [0, 1, 2]) {
      ctx.strokeStyle = pass === 0 ? '#8a6436' : pass === 1 ? '#c99a5b' : '#f6e3bd';
      ctx.lineWidth = pass === 2 ? Math.max(1, r * 0.04) : r * (pass === 0 ? 0.36 : 0.28);
      ctx.setLineDash(pass === 2 ? [r * 0.1, r * 0.08] : []);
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
    ctx.setLineDash([]);
    // Buildings (the felt patches carry their own stitched seams, so no grid lines).
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const t = map.tiles[y * map.width + x]!;
        const { px, py } = hexToPixel({ x, y }, r);
        if (t.building) {
          const sp = this.sprites.building(t.building.type, t.building.owner);
          ctx.drawImage(sp, px - (sp.width * scale) / 2, py - (sp.height * scale) / 2, sp.width * scale, sp.height * scale);
        }
      }
    }
    // Fog.
    if (this.vis && s.fog) {
      // Night veil plus a diagonal pencil hatch: "not scouted yet".
      ctx.beginPath();
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          if (this.vis[y * map.width + x]) continue;
          const { px, py } = hexToPixel({ x, y }, r);
          hexPath(ctx, px, py, r + 0.5);
        }
      }
      ctx.fillStyle = 'rgba(20,16,31,0.55)';
      ctx.fill();
      ctx.fillStyle = this.hatch();
      ctx.fill();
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
    ctx.setLineDash([r * 0.16, r * 0.1]);
    fillSet(o.reach, 'rgba(247,183,51,0.2)', 'rgba(247,183,51,0.9)');
    fillSet(o.production, 'rgba(73,198,182,0.22)', 'rgba(73,198,182,0.95)');
    ctx.setLineDash([]);
    if (o.path.length > 1) {
      ctx.strokeStyle = '#ff6b3d';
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
      ctx.fillStyle = '#ff6b3d';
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
      // Strength tag: a small cream label sewn onto the badge.
      if (u.hp < MAX_HP) {
        const tx = px + r * 0.5;
        const ty = py + r * 0.4;
        const tw = r * 0.46;
        const th = r * 0.34;
        ctx.fillStyle = '#fff4dc';
        ctx.strokeStyle = u.hp > 6 ? '#2b2433' : u.hp > 3 ? '#c98a10' : '#c8323c';
        ctx.lineWidth = Math.max(1.5, r * 0.05);
        ctx.beginPath();
        ctx.roundRect(tx - tw / 2, ty - th / 2, tw, th, th * 0.35);
        ctx.fill();
        ctx.stroke();
        ctx.font = `700 ${Math.round(r * 0.28)}px ${FONT_DISPLAY}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fillText(String(u.hp), tx, ty + 0.5);
      }
      // Cargo counter on transports.
      if (u.cargo && u.cargo.length > 0) {
        const bx = px + r * 0.5;
        const by = py - r * 0.5;
        ctx.fillStyle = '#14101f';
        ctx.strokeStyle = '#49c6b6';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(bx, by, r * 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#49c6b6';
        ctx.font = `700 ${Math.round(r * 0.26)}px ${FONT_DISPLAY}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(u.cargo.length), bx, by + 0.5);
      }
      // Low on ammunition or fuel.
      if (u.owner === this.viewer && lowOnSupplies(s, u)) {
        const wx = px - r * 0.5;
        const wy = py + r * 0.42;
        ctx.fillStyle = '#f7b733';
        ctx.beginPath();
        ctx.moveTo(wx, wy - r * 0.18);
        ctx.lineTo(wx + r * 0.17, wy + r * 0.12);
        ctx.lineTo(wx - r * 0.17, wy + r * 0.12);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#2b2433';
        ctx.fillRect(wx - r * 0.02, wy - r * 0.07, r * 0.04, r * 0.1);
      }
      const lvl = veteranLevel(u.xp);
      for (let k = 0; k < lvl; k++) {
        const cx = px - r * 0.52;
        const cy = py - r * 0.45 + k * r * 0.15;
        ctx.strokeStyle = '#f7b733';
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
      ctx.strokeStyle = '#f3e6c8';
      ctx.lineWidth = Math.max(2, r * 0.07);
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, top + r * 0.75);
      ctx.stroke();
      ctx.fillStyle = factionColor(f.owner);
      ctx.strokeStyle = '#2b2433';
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
    // Attack targets: a rocket-orange dashed scope with crosshair ticks.
    const spin = reducedMotion() ? 0 : now / 1400;
    for (const i of o.targets) {
      const { px, py } = hexToPixel(indexToCoord(map, i), r);
      const rad = r * (0.62 + pulse * 0.06);
      ctx.strokeStyle = '#ff6b3d';
      ctx.lineWidth = Math.max(2, r * 0.08);
      ctx.setLineDash([r * 0.22, r * 0.12]);
      ctx.lineDashOffset = -spin * r;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
      ctx.beginPath();
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2;
        ctx.moveTo(px + Math.cos(a) * rad * 0.7, py + Math.sin(a) * rad * 0.7);
        ctx.lineTo(px + Math.cos(a) * rad * 1.22, py + Math.sin(a) * rad * 1.22);
      }
      ctx.stroke();
    }
    if (o.selected) {
      const { px, py } = hexToPixel(o.selected, r);
      hexPath(ctx, px, py, r - 1.5);
      ctx.strokeStyle = '#f7b733';
      ctx.lineWidth = Math.max(3, r * 0.11);
      ctx.shadowColor = 'rgba(247,183,51,0.8)';
      ctx.shadowBlur = 14;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    if (o.hover) {
      const { px, py } = hexToPixel(o.hover, r);
      hexPath(ctx, px, py, r - 1.5);
      ctx.strokeStyle = 'rgba(243,230,200,0.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([r * 0.12, r * 0.08]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Effects.
    this.effects = this.effects.filter((e) => now < e.start + e.duration);
    for (const e of this.effects) {
      const t = (now - e.start) / e.duration;
      if (t < 0) continue;
      const { px, py } = hexToPixel(e.at, r);
      if (e.kind === 'text') {
        ctx.globalAlpha = 1 - t * t;
        ctx.font = `700 ${Math.round(r * 0.5)}px ${FONT_DISPLAY}`;
        ctx.textAlign = 'center';
        ctx.lineWidth = 5;
        ctx.strokeStyle = '#14101f';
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

  /** Radar layout in CSS pixels: the map rectangle is centred inside the round scope. */
  private radar = { size: 0, cell: 1, ox: 0, oy: 0 };

  drawMinimap(canvas: HTMLCanvasElement): void {
    const s = this.state;
    if (!s) return;
    const size = canvas.clientWidth || 180;
    const k = 2; // fixed backing-store factor keeps blips crisp on any screen
    if (canvas.width !== size * k) {
      canvas.width = size * k;
      canvas.height = size * k;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.clearRect(0, 0, size, size);
    // Fit the map's diagonal into the scope so that every tile stays reachable.
    const mw = s.map.width + 0.5;
    const mh = s.map.height;
    const cell = (size * 0.94) / Math.hypot(mw, mh);
    const ox = (size - mw * cell) / 2;
    const oy = (size - mh * cell) / 2;
    this.radar = { size, cell, ox, oy };
    ctx.save();
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.clip();
    s.map.tiles.forEach((t, i) => {
      const x = i % s.map.width;
      const y = Math.floor(i / s.map.width);
      const sx = ox + x * cell + (y & 1) * cell * 0.5;
      const sy = oy + y * cell;
      ctx.fillStyle = t.building ? (t.building.owner === null ? '#7fd6c4' : factionColor(t.building.owner)) : MINIMAP_COLORS[t.terrain];
      ctx.fillRect(sx, sy, cell + 0.4, cell + 0.4);
      if (s.fog && this.vis && !this.vis[i]) {
        ctx.fillStyle = 'rgba(8,6,16,0.55)';
        ctx.fillRect(sx, sy, cell + 0.4, cell + 0.4);
      }
    });
    for (const u of s.units) {
      const sx = ox + u.x * cell + (u.y & 1) * cell * 0.5 + cell / 2;
      const sy = oy + u.y * cell + cell / 2;
      ctx.fillStyle = factionColor(u.owner);
      ctx.shadowColor = factionColor(u.owner);
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(2.2, cell * 0.55), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    // Camera frame.
    const ws = this.worldSize();
    const fx = (mw * cell) / ws.w;
    const fy = (mh * cell) / ws.h;
    ctx.strokeStyle = '#f3e6c8';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(ox + this.camera.x * fx, oy + this.camera.y * fy, this.viewW * fx, this.viewH * fy);
    ctx.setLineDash([]);
    ctx.restore();
  }

  /** Centres the camera on a point given in the radar's CSS pixels. */
  minimapToWorld(_canvas: HTMLCanvasElement, mx: number, my: number): void {
    const { cell, ox, oy } = this.radar;
    if (!this.state) return;
    const ws = this.worldSize();
    const mw = this.state.map.width + 0.5;
    const mh = this.state.map.height;
    this.camera.x = ((mx - ox) / (mw * cell)) * ws.w - this.viewW / 2;
    this.camera.y = ((my - oy) / (mh * cell)) * ws.h - this.viewH / 2;
    this.clampCamera();
    this.invalidate();
  }

  /** Diagonal pencil hatch used for unexplored tiles. */
  private hatchPattern: CanvasPattern | null = null;
  private hatch(): CanvasPattern {
    if (!this.hatchPattern) {
      const c = document.createElement('canvas');
      c.width = 12;
      c.height = 12;
      const g = c.getContext('2d')!;
      g.strokeStyle = 'rgba(185,194,238,0.22)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(-3, 15);
      g.lineTo(15, -3);
      g.moveTo(-3, 3);
      g.lineTo(3, -3);
      g.moveTo(9, 15);
      g.lineTo(15, 9);
      g.stroke();
      this.hatchPattern = this.ctx.createPattern(c, 'repeat')!;
    }
    return this.hatchPattern;
  }

  tileIndexOf(c: Coord): number {
    return tileIndex(this.state!.map, c);
  }
}
