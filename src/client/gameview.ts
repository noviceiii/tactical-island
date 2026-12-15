// In-game screen: input handling, HUD, side panel, log and modals.

import {
  BUILDINGS, MAX_HP, TERRAIN, UNITS, UNIT_TYPES, veteranLevel, type UnitType,
} from '../engine/data.js';
import { sameCoord, type Coord } from '../engine/hex.js';
import { tileAt } from '../engine/maps.js';
import {
  attackTargets, canCounter, forecastDamage, incomeOf, pathTo, reachable, readyUnits, tileIndex, unitAt,
  unitById, unitCanAttackNow, visibility, indexToCoord, type ReachNode,
} from '../engine/rules.js';
import type { GameEvent, GameState, Unit } from '../engine/types.js';
import { Renderer } from './renderer.js';
import type { GameUpdate, Session } from './session.js';
import { drawUnitIcon, factionColor } from './sprites.js';
import { el, toast } from './ui.js';

export interface GameViewOptions {
  onExit: () => void;
}

export class GameView {
  readonly root: HTMLDivElement;
  private readonly renderer: Renderer;
  private readonly side = el('div', { class: 'side', 'aria-live': 'polite' });
  private readonly hudTop = el('div', { class: 'hud-top' });
  private readonly logBox = el('div', { class: 'log', 'aria-label': 'Ereignisprotokoll' });
  private readonly minimap = el('canvas', { class: 'minimap', 'aria-label': 'Minikarte' });
  private readonly banner = el('div', { class: 'turn-banner' });
  private readonly endBtn = el('button', { class: 'btn primary' });
  private readonly nextBtn = el('button', { class: 'btn', title: 'Nächste bereite Einheit (N)' });
  private view: GameState | null = null;
  private viewer: number | null = null;
  private vis: Uint8Array | null = null;
  private selectedId: number | null = null;
  private selectedTile: Coord | null = null;
  private reach: Map<number, ReachNode> | null = null;
  private hover: Coord | null = null;
  private productionAt: Coord | null = null;
  private modal: HTMLElement | null = null;
  private readonly cleanup: Array<() => void> = [];
  private bannerTimer: ReturnType<typeof setTimeout> | null = null;
  private gameOverShown = false;

  constructor(private readonly session: Session, private readonly opts: GameViewOptions) {
    const canvas = el('canvas', { class: 'board', 'aria-label': 'Spielfeld' });
    this.root = el('div', { class: 'game' });
    this.renderer = new Renderer(canvas);
    this.renderer.onFrame = () => this.renderer.drawMinimap(this.minimap);

    this.endBtn.addEventListener('click', () => this.endPhase());
    this.nextBtn.addEventListener('click', () => this.selectNext());
    const helpBtn = el('button', { class: 'btn small', title: 'Hilfe (?)', onclick: () => this.showHelp() }, '?');
    const menuBtn = el('button', { class: 'btn small', title: 'Menü', onclick: () => this.showMenu() }, '☰ Menü');
    const zoomIn = el('button', { class: 'btn small', title: 'Hineinzoomen (+)', onclick: () => this.zoom(1.2) }, '+');
    const zoomOut = el('button', { class: 'btn small', title: 'Herauszoomen (−)', onclick: () => this.zoom(1 / 1.2) }, '−');

    this.root.append(
      canvas,
      this.hudTop,
      el('div', { class: 'hud-menu' }, zoomOut, zoomIn, helpBtn, menuBtn),
      this.side,
      el('div', { class: 'bottom-bar' }, this.nextBtn, this.endBtn),
      this.minimap,
      this.logBox,
      this.banner,
    );

    this.bindInput(canvas);
    session.onUpdate = (u) => this.update(u);
    session.onError = (m) => toast(m, 'error');
    session.onHandover = (player, proceed) => this.handover(player, proceed);
  }

  mount(parent: HTMLElement): void {
    parent.replaceChildren(this.root);
    this.renderer.resize();
  }

  dispose(): void {
    this.renderer.dispose();
    for (const c of this.cleanup) c();
    this.session.dispose();
  }

  // ---------------------------------------------------------------- updates

  private update(u: GameUpdate): void {
    const prev = this.view;
    if (!prev) this.log(`Spiel gestartet: <b>${escapeHtml(u.view.map.name)}</b>, ${u.view.players.length} Spieler.`);
    this.view = u.view;
    this.viewer = u.viewer;
    this.vis = u.viewer === null ? visibility({ ...u.view, fog: false }, 0) : visibility(u.view, u.viewer);
    this.renderer.setState(u.view, u.viewer, this.vis);
    this.handleEvents(u.events, prev);

    // Drop selections that no longer make sense.
    const sel = this.selectedId !== null ? unitById(u.view, this.selectedId) : undefined;
    if (!sel) this.selectedId = null;
    if (this.productionAt && (!this.myTurn() || u.view.phase !== 'move' || unitAt(u.view, this.productionAt))) {
      this.productionAt = null;
    }
    this.refreshSelection();
    this.renderHud();
    this.renderSide();
  }

  private myTurn(): boolean {
    return !!this.view && this.view.winner === null && this.session.canControl(this.view.current);
  }

  private name(player: number): string {
    return this.view?.players[player]?.name ?? `Spieler ${player + 1}`;
  }

  private log(html: string): void {
    const line = el('div');
    line.innerHTML = html;
    this.logBox.prepend(line);
    while (this.logBox.childElementCount > 80) this.logBox.lastElementChild?.remove();
  }

  private who(player: number): string {
    return `<b style="color:${factionColor(player)}">${escapeHtml(this.name(player))}</b>`;
  }

  private handleEvents(events: GameEvent[], prev: GameState | null): void {
    const v = this.view!;
    let delay = 0;
    for (const e of events) {
      switch (e.type) {
        case 'moved': {
          delay = this.renderer.animateMove(e.unitId, e.path);
          if (e.owner !== this.viewer) this.renderer.ensureVisible(e.path[e.path.length - 1]!);
          if (e.ambushed) {
            this.renderer.effect('text', e.path[e.path.length - 1]!, { text: 'Hinterhalt!', color: '#f2b84b', delay });
            this.log(`${this.who(e.owner)}: Hinterhalt! Bewegung gestoppt.`);
          }
          break;
        }
        case 'attacked': {
          const attacker = unitById(prev ?? v, e.attackerId) ?? unitById(v, e.attackerId);
          const defender = unitById(prev ?? v, e.defenderId) ?? unitById(v, e.defenderId);
          this.renderer.effect('shot', e.to, { from: e.from, delay });
          this.renderer.effect('text', e.to, { text: `−${e.damage}`, color: '#ff8a8a', delay: delay + 200 });
          if (e.counter > 0) {
            this.renderer.effect('shot', e.from, { from: e.to, delay: delay + 350 });
            this.renderer.effect('text', e.from, { text: `−${e.counter}`, color: '#ff8a8a', delay: delay + 550 });
          }
          if (e.defenderDestroyed) this.renderer.effect('boom', e.to, { delay: delay + 220 });
          if (e.attackerDestroyed) this.renderer.effect('boom', e.from, { delay: delay + 560 });
          if (attacker && defender) {
            this.log(
              `${this.who(attacker.owner)} ${UNITS[attacker.type].name} → ${UNITS[defender.type].name}: ` +
              `${e.damage} Schaden${e.defenderDestroyed ? ', zerstört' : ''}` +
              `${e.counter ? `, Gegenschlag ${e.counter}` : ''}${e.attackerDestroyed ? ', Angreifer zerstört' : ''}.`,
            );
          }
          if (attacker && attacker.owner !== this.viewer) this.renderer.ensureVisible(e.to);
          break;
        }
        case 'produced':
          this.renderer.effect('text', e.at, { text: 'Neu', color: '#7cf2e6' });
          this.log(`${this.who(e.owner)} baut ${UNITS[e.unitType].name}.`);
          break;
        case 'captured':
          this.renderer.effect('text', e.at, { text: 'Erobert!', color: factionColor(e.owner) });
          this.log(
            `${this.who(e.owner)} erobert ${BUILDINGS[e.building].name}` +
            `${e.previousOwner !== null ? ` von ${this.who(e.previousOwner)}` : ''}.`,
          );
          break;
        case 'repaired':
          this.renderer.effect('text', e.at, { text: `+${e.hp}`, color: '#5fd68a' });
          break;
        case 'turn':
          this.showBanner(`Runde ${e.round} · ${this.name(e.player)} ist am Zug`, e.player);
          this.log(`— Runde ${e.round}: ${this.who(e.player)} ist am Zug —`);
          if (e.player === this.viewer && this.selectedId === null) this.renderer.invalidate();
          break;
        case 'phase':
          if (e.phase === 'attack' && e.player === this.viewer) this.showBanner('Angriffsphase', e.player);
          break;
        case 'eliminated':
          this.log(`${this.who(e.player)} ist ausgeschieden.`);
          toast(`${this.name(e.player)} ist ausgeschieden.`);
          break;
        case 'gameOver':
          setTimeout(() => this.showGameOver(), 900);
          break;
        case 'income':
          break;
      }
    }
    if (v.winner !== null && !this.gameOverShown && events.length === 0) this.showGameOver();
  }

  private showBanner(text: string, player: number): void {
    this.banner.textContent = text;
    this.banner.style.borderColor = factionColor(player);
    this.banner.classList.add('show');
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => this.banner.classList.remove('show'), 1800);
  }

  // -------------------------------------------------------------- selection

  private refreshSelection(): void {
    const v = this.view;
    const o = this.renderer.overlays;
    o.reach = new Set();
    o.targets = new Set();
    o.path = [];
    o.production = new Set();
    o.selected = null;
    this.reach = null;
    if (!v) return;
    const unit = this.selectedId !== null ? unitById(v, this.selectedId) : undefined;
    if (unit) {
      o.selected = { x: unit.x, y: unit.y };
      const mine = this.myTurn() && unit.owner === v.current;
      if (v.phase === 'move' && mine && !unit.moved) {
        this.reach = reachable(v, unit);
        for (const [i, n] of this.reach) if (n.canStop && i !== tileIndex(v.map, unit)) o.reach.add(i);
        // Screen position of one reachable tile, used by the browser smoke test.
        const first = o.reach.values().next().value;
        if (first !== undefined) {
          const p = this.renderer.toScreen(indexToCoord(v.map, first));
          this.root.dataset.reachSample = `${Math.round(p.x)},${Math.round(p.y)}`;
        }
        if (this.hover) {
          const hi = tileIndex(v.map, this.hover);
          if (o.reach.has(hi)) o.path = pathTo(v.map, this.reach, hi);
        }
      } else if (v.phase === 'attack' && mine && unitCanAttackNow(v, unit)) {
        for (const t of attackTargets(v, unit)) o.targets.add(tileIndex(v.map, t));
      }
    } else if (this.selectedTile) {
      o.selected = this.selectedTile;
    }
    if (this.productionAt) o.production.add(tileIndex(v.map, this.productionAt));
    o.hover = this.hover;
    this.renderer.invalidate();
  }

  private click(c: Coord): void {
    const v = this.view;
    if (!v || this.modal) return;
    const mine = this.myTurn();
    const unit = unitAt(v, c);
    const selected = this.selectedId !== null ? unitById(v, this.selectedId) : undefined;
    const idx = tileIndex(v.map, c);
    this.productionAt = null;

    if (mine && selected && selected.owner === v.current) {
      if (v.phase === 'move' && this.renderer.overlays.reach.has(idx)) {
        this.session.send({ type: 'move', unitId: selected.id, to: c });
        this.selectedId = null;
        this.selectedTile = null;
        this.hover = null;
        return;
      }
      if (v.phase === 'attack' && this.renderer.overlays.targets.has(idx)) {
        this.session.send({ type: 'attack', unitId: selected.id, target: c });
        this.selectedId = null;
        return;
      }
      if (unit && unit.id === selected.id) {
        this.selectedId = null;
        this.selectedTile = null;
        this.refreshSelection();
        this.renderSide();
        return;
      }
    }

    const tile = tileAt(v.map, c)!;
    if (unit) {
      this.selectedId = unit.id;
      this.selectedTile = null;
    } else {
      this.selectedId = null;
      this.selectedTile = c;
      if (
        mine && v.phase === 'move' && tile.building?.owner === v.current &&
        BUILDINGS[tile.building.type].produces !== null
      ) {
        this.productionAt = c;
      }
    }
    this.refreshSelection();
    this.renderSide();
  }

  private cancel(): void {
    this.selectedId = null;
    this.selectedTile = null;
    this.productionAt = null;
    this.refreshSelection();
    this.renderSide();
  }

  private selectNext(): void {
    const v = this.view;
    if (!v || !this.myTurn()) return;
    const ready = readyUnits(v, v.current).sort((a, b) => a.id - b.id);
    if (ready.length === 0) {
      toast(v.phase === 'move' ? 'Alle Einheiten wurden bewegt.' : 'Keine Einheit kann mehr angreifen.');
      return;
    }
    const i = ready.findIndex((u) => u.id === this.selectedId);
    const next = ready[(i + 1) % ready.length]!;
    this.selectedId = next.id;
    this.selectedTile = null;
    this.productionAt = null;
    this.renderer.centerOn(next);
    this.refreshSelection();
    this.renderSide();
  }

  private endPhase(): void {
    if (!this.myTurn()) return;
    this.cancel();
    this.session.send({ type: 'endPhase' });
  }

  private zoom(f: number): void {
    const rect = this.renderer.canvas.getBoundingClientRect();
    this.renderer.zoomAt(f, rect.width / 2, rect.height / 2);
  }

  // ------------------------------------------------------------------ input

  private bindInput(canvas: HTMLCanvasElement): void {
    const pointers = new Map<number, { x: number; y: number }>();
    let downAt: { x: number; y: number } | null = null;
    let dragged = false;
    let pinchDist = 0;
    const local = (e: PointerEvent | WheelEvent): { x: number; y: number } => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, local(e));
      if (pointers.size === 1) {
        downAt = local(e);
        dragged = false;
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinchDist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        dragged = true;
      }
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = local(e);
      const last = pointers.get(e.pointerId);
      if (last) {
        if (pointers.size === 2) {
          pointers.set(e.pointerId, p);
          const [a, b] = [...pointers.values()];
          const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
          if (pinchDist > 0) this.renderer.zoomAt(d / pinchDist, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
          pinchDist = d;
          return;
        }
        if (downAt && Math.hypot(p.x - downAt.x, p.y - downAt.y) > 6) dragged = true;
        if (dragged) this.renderer.pan(p.x - last.x, p.y - last.y);
        pointers.set(e.pointerId, p);
        if (dragged) return;
      }
      const c = this.renderer.screenToHex(p.x, p.y);
      if ((c && this.hover && sameCoord(c, this.hover)) || (!c && !this.hover)) return;
      this.hover = c;
      this.refreshSelection();
      this.renderSide();
    });
    const up = (e: PointerEvent): void => {
      const wasSingle = pointers.size === 1;
      pointers.delete(e.pointerId);
      if (e.type === 'pointerup' && wasSingle && !dragged && e.button === 0) {
        const p = local(e);
        const c = this.renderer.screenToHex(p.x, p.y);
        if (c) this.click(c);
      }
      if (pointers.size === 0) downAt = null;
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', () => {
      if (pointers.size > 0) return;
      this.hover = null;
      this.refreshSelection();
    });
    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.cancel();
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = local(e);
      this.renderer.zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, p.x, p.y);
    }, { passive: false });

    this.minimap.addEventListener('pointerdown', (e) => {
      const r = this.minimap.getBoundingClientRect();
      this.renderer.minimapToWorld(this.minimap, e.clientX - r.left, e.clientY - r.top);
    });

    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA') return;
      const step = 60;
      switch (e.key) {
        case ' ':
          e.preventDefault();
          if (!this.modal) this.endPhase();
          break;
        case 'n': case 'N': this.selectNext(); break;
        case 'Escape':
          if (this.modal) this.closeModal();
          else this.cancel();
          break;
        case 'm': case 'M': this.minimap.classList.toggle('hidden'); break;
        case '?': case 'h': case 'H': this.showHelp(); break;
        case '+': case '=': this.zoom(1.2); break;
        case '-': case '_': this.zoom(1 / 1.2); break;
        case 'ArrowLeft': case 'a': case 'A': this.renderer.pan(step, 0); break;
        case 'ArrowRight': case 'd': case 'D': this.renderer.pan(-step, 0); break;
        case 'ArrowUp': case 'w': case 'W': this.renderer.pan(0, step); break;
        case 'ArrowDown': case 's': case 'S': this.renderer.pan(0, -step); break;
        default: return;
      }
    };
    window.addEventListener('keydown', onKey);
    const onResize = (): void => this.renderer.resize();
    window.addEventListener('resize', onResize);
    this.cleanup.push(() => window.removeEventListener('keydown', onKey), () => window.removeEventListener('resize', onResize));
  }

  // -------------------------------------------------------------------- HUD

  private renderHud(): void {
    const v = this.view;
    if (!v) return;
    const cur = v.current;
    const me = this.viewer ?? cur;
    const player = v.players[me]!;
    this.hudTop.replaceChildren(
      el('div', { class: 'who' }, el('span', { class: 'dot', style: `background:${factionColor(cur)}` }), this.name(cur)),
      el('div', { class: 'stat' }, 'Runde ', el('b', {}, `${v.round}`), ` / ${v.turnLimit}`),
      el('div', { class: 'phases', role: 'status' },
        el('span', { class: v.phase === 'move' ? 'on' : '' }, '1 Bewegung'),
        el('span', { class: v.phase === 'attack' ? 'on' : '' }, '2 Angriff')),
      el('div', { class: 'stat energy', title: 'Energie (Einkommen pro Runde)' },
        '⚡ ', el('b', {}, `${player.energy}`), ` +${incomeOf(v, me)}`),
    );
    const mine = this.myTurn();
    const ready = mine ? readyUnits(v, cur).length : 0;
    this.endBtn.disabled = !mine;
    this.nextBtn.disabled = !mine;
    this.endBtn.replaceChildren(
      v.phase === 'move' ? 'Zur Angriffsphase' : 'Zug beenden', ' ', el('kbd', {}, 'Leertaste'),
    );
    this.nextBtn.replaceChildren(`Nächste Einheit${mine ? ` (${ready})` : ''} `, el('kbd', {}, 'N'));
    if (!mine && v.winner === null) {
      const kind = v.players[cur]?.kind === 'ai' ? 'KI denkt …' : 'wartet …';
      this.endBtn.replaceChildren(`${this.name(cur)} ${kind}`);
    }
  }

  private renderSide(): void {
    const v = this.view;
    if (!v) return;
    const parts: Node[] = [];
    if (this.productionAt) {
      parts.push(this.productionPanel(this.productionAt));
    } else {
      const unit = this.selectedId !== null ? unitById(v, this.selectedId) : undefined;
      const focus = unit ?? (this.hover ? unitAt(v, this.hover) : undefined);
      if (focus) parts.push(this.unitPanel(focus));
      // Attack forecast when hovering a target.
      if (unit && this.hover && this.renderer.overlays.targets.has(tileIndex(v.map, this.hover))) {
        const target = unitAt(v, this.hover);
        if (target) parts.push(this.forecastPanel(unit, target));
      }
      const tileCoord = this.hover ?? this.selectedTile ?? (unit ? { x: unit.x, y: unit.y } : null);
      if (tileCoord) parts.push(this.tilePanel(tileCoord));
      if (parts.length === 0) parts.push(this.hintPanel());
    }
    this.side.replaceChildren(...parts);
  }

  private hintPanel(): HTMLElement {
    const v = this.view!;
    const mine = this.myTurn();
    let text: string;
    if (v.winner !== null) text = 'Das Spiel ist beendet.';
    else if (!mine) text = `${this.name(v.current)} ist am Zug. Du kannst die Karte erkunden.`;
    else if (v.phase === 'move') text = 'Bewegungsphase: Einheit anklicken und Ziel wählen. Eigene Fabrik, Werft oder Flugfeld anklicken, um zu bauen.';
    else text = 'Angriffsphase: Einheit anklicken und ein rot markiertes Ziel wählen. Mörser und Fregatten feuern nur, wenn sie sich nicht bewegt haben.';
    return el('div', {}, el('h3', {}, mine ? 'Dein Zug' : 'Übersicht'), el('p', { class: 'muted' }, text));
  }

  private unitPanel(u: Unit): HTMLElement {
    const v = this.view!;
    const def = UNITS[u.type];
    const status: string[] = [];
    if (u.owner === v.current) {
      if (u.moved) status.push('bewegt');
      if (u.attacked) status.push('hat angegriffen');
    }
    if (u.capturing) status.push('erobert gerade');
    const strong = (Object.entries(def.attack) as Array<[string, number]>)
      .filter(([, val]) => val > 0)
      .map(([k, val]) => `${ARMOR_NAMES[k] ?? k} ${val}`)
      .join(' · ');
    return el('div', {},
      el('h3', {}, iconCanvas(u.type, u.owner, 28), def.name,
        el('span', { class: 'muted', style: 'font-weight:400;font-size:.85rem' }, `· ${this.name(u.owner)}`)),
      el('div', { class: 'hpbar', title: `${u.hp}/${MAX_HP} TP` }, el('i', { style: `width:${(u.hp / MAX_HP) * 100}%` })),
      el('div', { class: 'kv' },
        el('span', {}, 'Trefferpunkte'), el('span', {}, `${u.hp} / ${MAX_HP}`),
        el('span', {}, 'Veteran'), el('span', {}, `${'★'.repeat(veteranLevel(u.xp)) || '–'} (${u.xp} EP)`),
        el('span', {}, 'Bewegung'), el('span', {}, `${def.move} (${MOVE_NAMES[def.moveType]})`),
        el('span', {}, 'Sicht'), el('span', {}, `${def.vision}`),
        el('span', {}, 'Reichweite'), el('span', {}, def.minRange === def.maxRange ? `${def.maxRange}` : `${def.minRange}–${def.maxRange}`),
        el('span', {}, 'Angriff'), el('span', {}, strong || '–'),
        status.length ? el('span', {}, 'Status') : null, status.length ? el('span', {}, status.join(', ')) : null,
      ),
      el('p', { class: 'muted', style: 'margin:.3rem 0 0' }, def.description),
    );
  }

  private forecastPanel(attacker: Unit, target: Unit): HTMLElement {
    const v = this.view!;
    const f = forecastDamage(v, attacker, target);
    let counter = '';
    if (f.min < target.hp && canCounter(attacker, target)) {
      const hurt = { ...target, hp: target.hp - f.expected };
      const c = forecastDamage(v, hurt, attacker);
      counter = `Gegenschlag ca. ${c.min}–${c.max}`;
    } else counter = f.min >= target.hp ? 'Ziel wird sicher zerstört' : 'Kein Gegenschlag';
    return el('div', { class: 'forecast' },
      el('b', {}, `Prognose: ${f.min}–${f.max} Schaden`), el('br'),
      el('span', { class: 'muted' }, `${UNITS[target.type].name} hat ${target.hp} TP · ${counter}`));
  }

  private tilePanel(c: Coord): HTMLElement {
    const v = this.view!;
    const t = tileAt(v.map, c)!;
    const terrain = TERRAIN[t.terrain];
    const rows: Array<Node | null> = [];
    if (t.building) {
      const b = BUILDINGS[t.building.type];
      rows.push(
        el('span', {}, 'Gebäude'), el('span', {}, `${b.name} (${t.building.owner === null ? 'neutral' : this.name(t.building.owner)})`),
        el('span', {}, 'Einkommen'), el('span', {}, `+${b.income} ⚡`),
        el('span', {}, 'Deckung'), el('span', {}, `${Math.round(b.cover * 100)} %`),
      );
      if (b.produces) rows.push(el('span', {}, 'Produziert'), el('span', {}, DOMAIN_NAMES[b.produces]));
      rows.push(el('span', {}, 'Repariert'), el('span', {}, b.repairs.map((d) => DOMAIN_NAMES[d]).join(', ')));
    } else {
      rows.push(el('span', {}, 'Deckung'), el('span', {}, `${Math.round(terrain.cover * 100)} %`));
      const costs = (['foot', 'wheel', 'track', 'sea'] as const)
        .map((m) => `${MOVE_NAMES[m]} ${Number.isFinite(terrain.moveCost[m]) ? terrain.moveCost[m] : '✕'}`)
        .join(' · ');
      rows.push(el('span', {}, 'Kosten'), el('span', {}, costs));
      if (terrain.visionBonus) rows.push(el('span', {}, 'Sicht'), el('span', {}, `+${terrain.visionBonus}`));
    }
    const hidden = v.fog && this.vis && !this.vis[tileIndex(v.map, c)];
    return el('div', { style: 'margin-top:.6rem' },
      el('h3', {}, t.building ? BUILDINGS[t.building.type].name : terrain.name,
        hidden ? el('span', { class: 'muted', style: 'font-weight:400;font-size:.8rem' }, '· nicht sichtbar') : null),
      el('div', { class: 'kv' }, ...rows.filter((r): r is Node => r !== null)));
  }

  private productionPanel(at: Coord): HTMLElement {
    const v = this.view!;
    const b = tileAt(v.map, at)!.building!;
    const domain = BUILDINGS[b.type].produces!;
    const energy = v.players[v.current]!.energy;
    const list = el('div', { class: 'prod-list' });
    for (const type of UNIT_TYPES) {
      const def = UNITS[type];
      if (def.domain !== domain) continue;
      const btn = el('button', {
        class: 'btn prod-item',
        title: def.description,
        onclick: () => {
          this.session.send({ type: 'produce', at, unitType: type });
          this.productionAt = null;
          this.selectedTile = null;
          this.refreshSelection();
          this.renderSide();
        },
      },
      iconCanvas(type, v.current, 34),
      el('span', {}, def.name, el('small', {}, `Bew ${def.move} · Sicht ${def.vision} · RW ${def.minRange === def.maxRange ? def.maxRange : `${def.minRange}–${def.maxRange}`}`)),
      el('span', { class: 'cost' }, `${def.cost}`));
      btn.disabled = energy < def.cost;
      list.append(btn);
    }
    return el('div', {},
      el('h3', {}, `${BUILDINGS[b.type].name}: Produktion`),
      el('p', { class: 'muted', style: 'margin:0' }, `Verfügbar: ${energy} ⚡. Neue Einheiten handeln ab dem nächsten Zug.`),
      list,
      el('button', { class: 'btn small', style: 'margin-top:.5rem', onclick: () => this.cancel() }, 'Schliessen'));
  }

  // ----------------------------------------------------------------- modals

  private openModal(content: HTMLElement, dismissable = true): void {
    this.closeModal();
    const overlay = el('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true' }, content);
    if (dismissable) overlay.addEventListener('click', (e) => e.target === overlay && this.closeModal());
    this.modal = overlay;
    this.root.append(overlay);
    (content.querySelector('button') as HTMLButtonElement | null)?.focus();
  }

  private closeModal(): void {
    this.modal?.remove();
    this.modal = null;
  }

  private showMenu(): void {
    const v = this.view;
    const canResign = !!v && v.winner === null && this.viewer !== null && v.players[this.viewer]?.alive;
    this.openModal(el('div', { class: 'modal stack' },
      el('h2', {}, 'Menü'),
      el('button', { class: 'btn', onclick: () => this.closeModal() }, 'Weiterspielen'),
      el('button', { class: 'btn', onclick: () => this.showHelp() }, 'Hilfe und Regeln'),
      canResign ? el('button', {
        class: 'btn danger',
        onclick: () => {
          this.closeModal();
          this.session.send({ type: 'resign' });
        },
      }, 'Aufgeben') : null,
      el('button', { class: 'btn', onclick: () => this.opts.onExit() }, this.session.online ? 'Spiel verlassen (Rückkehr möglich)' : 'Zum Hauptmenü'),
    ));
  }

  private showHelp(): void {
    const unitRows: Node[] = [];
    for (const t of UNIT_TYPES) {
      const d = UNITS[t];
      unitRows.push(el('span', {}, el('b', {}, d.name)), el('span', { class: 'muted' }, `${d.cost} ⚡ · ${d.description}`));
    }
    this.openModal(el('div', { class: 'modal' },
      el('h2', {}, 'Hilfe'),
      el('h3', {}, 'Ablauf'),
      el('p', {}, 'Jeder Zug hat zwei Phasen. In der Bewegungsphase ziehst du Einheiten und baust neue in Fabrik, Werft oder Flugfeld. '
        + 'In der Angriffsphase greift jede Einheit einmal an. Ranger erobern Gebäude: Bleibt ein Ranger bis zu deinem nächsten Zug auf einem fremden Gebäude, gehört es dir. '
        + 'Wer sein Hauptquartier verliert, scheidet aus. Gelände gibt Deckung, Veteranen kämpfen besser, eigene Gebäude reparieren.'),
      el('h3', {}, 'Steuerung'),
      el('div', { class: 'help-grid' },
        el('span', {}, 'Klick'), el('span', {}, 'Einheit wählen, bewegen, angreifen'),
        el('span', {}, 'Rechtsklick / Esc'), el('span', {}, 'Auswahl aufheben'),
        el('span', {}, 'Ziehen / WASD / Pfeile'), el('span', {}, 'Karte verschieben'),
        el('span', {}, 'Mausrad / Pinch / + −'), el('span', {}, 'Zoomen'),
        el('span', {}, el('kbd', {}, 'Leertaste')), el('span', {}, 'Phase beenden'),
        el('span', {}, el('kbd', {}, 'N')), el('span', {}, 'Nächste bereite Einheit'),
        el('span', {}, el('kbd', {}, 'M')), el('span', {}, 'Minikarte ein/aus'),
      ),
      el('h3', {}, 'Einheiten'),
      el('div', { class: 'help-grid' }, ...unitRows),
      el('p', {}, el('button', { class: 'btn primary', onclick: () => this.closeModal() }, 'Verstanden')),
    ));
  }

  private showGameOver(): void {
    const v = this.view;
    if (!v || v.winner === null || this.gameOverShown) return;
    this.gameOverShown = true;
    const won = v.winner === this.viewer;
    const title = v.winner === -1 ? 'Unentschieden' : won ? 'Sieg!' : `${this.name(v.winner)} gewinnt`;
    this.openModal(el('div', { class: 'modal stack', style: 'text-align:center' },
      el('h2', { style: `color:${v.winner >= 0 ? factionColor(v.winner) : 'inherit'}` }, title),
      el('p', { class: 'muted' }, `Nach ${v.round} Runden.`),
      el('div', { class: 'row', style: 'justify-content:center' },
        el('button', { class: 'btn', onclick: () => this.closeModal() }, 'Karte ansehen'),
        el('button', { class: 'btn primary', onclick: () => this.opts.onExit() }, 'Zum Hauptmenü')),
    ), true);
  }

  private handover(player: number, proceed: () => void): void {
    this.openModal(el('div', { class: 'modal stack', style: 'text-align:center' },
      el('h2', { style: `color:${factionColor(player)}` }, `${this.name(player)} ist am Zug`),
      el('p', { class: 'muted' }, 'Gib das Gerät weiter. Die Karte bleibt verdeckt, bis du bereit bist.'),
      el('button', {
        class: 'btn primary',
        onclick: () => {
          this.closeModal();
          proceed();
        },
      }, 'Bereit'),
    ), false);
  }
}

const ARMOR_NAMES: Record<string, string> = { infantry: 'Inf', light: 'Leicht', armor: 'Panzer', air: 'Luft', naval: 'See' };
const MOVE_NAMES: Record<string, string> = { foot: 'Fuss', wheel: 'Rad', track: 'Kette', air: 'Luft', sea: 'See' };
const DOMAIN_NAMES: Record<string, string> = { land: 'Land', air: 'Luft', sea: 'See' };

function iconCanvas(type: UnitType, owner: number, size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  c.width = size * dpr;
  c.height = size * dpr;
  c.style.width = `${size}px`;
  c.style.height = `${size}px`;
  const ctx = c.getContext('2d')!;
  ctx.scale(dpr, dpr);
  ctx.fillStyle = factionColor(owner);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();
  drawUnitIcon(ctx, type, size / 2, size / 2 + 1, size * 0.75);
  return c;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}
