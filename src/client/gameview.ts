// In-game screen: input handling, HUD, side panel, log and modals.

import {
  BUILDINGS, MAX_HP, TERRAIN, UNITS, UNIT_TYPES, XP_LEVELS, veteranLevel, type BuildingType, type UnitType,
} from '../engine/data.js';
import { sameCoord, type Coord } from '../engine/hex.js';
import { tileAt } from '../engine/maps.js';
import {
  allied, attackTargets, canAct, canCounter, flagOf, forecastDamage, incomeOf, lowOnSupplies, pathTo, reachable, readyUnits, tileIndex,
  unitAt, unitById, unitCanAttackNow, unloadTargets, visibility, indexToCoord, type ReachNode,
} from '../engine/rules.js';
import type { GameEvent, GameState, Unit } from '../engine/types.js';
import { Renderer } from './renderer.js';
import type { GameUpdate, Session } from './session.js';
import { drawBearPortrait, drawUnitIcon, factionColor } from './sprites.js';
import { audio, type Scene } from './audio.js';
import { t, tr, type MessageKey } from './i18n/index.js';
import { el, toast } from './ui.js';
import { TutorialCoach, type TutorialSignal } from './tutorial.js';
import { TRACKS, TRACK_ORDER } from './music.js';
import { APP_VERSION } from './version.js';

export interface GameViewOptions {
  onExit: () => void;
  /** Optional extra action on the game-over dialog (e.g. next campaign mission). */
  onGameOver?: (won: boolean) => { label: string; run: () => void } | null;
  /** Text shown in a dialog when the game starts (campaign briefing). */
  intro?: { title: string; text: string; tip?: string };
  /** Shows the guided tutorial coach. */
  tutorial?: boolean;
}

export class GameView {
  readonly root: HTMLDivElement;
  private readonly renderer: Renderer;
  private readonly side = el('div', { class: 'side', 'aria-live': 'polite' });
  private readonly sideTab = el('span', { class: 'side-tab-label' });
  private readonly sideWrap = el('div', { class: 'side-wrap' });
  private readonly logPanel = el('div', { class: 'log' });
  private coach: TutorialCoach | null = null;
  private readonly hudTop = el('div', { class: 'hud-top' });
  private readonly logBox = el('div', { class: 'log-lines' }, el('div', { class: 'muted' }, t('log.waiting')));
  private readonly minimap = el('canvas', { class: 'minimap', 'aria-label': t('game.minimap') });
  /** Round radar scope around the minimap canvas (sweep, rings and cross are pure CSS). */
  private readonly radar = el('div', { class: 'radar' },
    this.minimap, el('span', { class: 'rings' }), el('span', { class: 'cross' }), el('span', { class: 'sweep' }));
  private readonly banner = el('div', { class: 'turn-banner' });
  private readonly endBtn = el('button', { class: 'btn primary' });
  private readonly nextBtn = el('button', { class: 'btn', title: t('game.nextTitle') });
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
  private unloading: { transportId: number; unitId: number } | null = null;

  constructor(private readonly session: Session, private readonly opts: GameViewOptions) {
    const canvas = el('canvas', { class: 'board', 'aria-label': t('game.board') });
    this.root = el('div', { class: 'game' });
    this.renderer = new Renderer(canvas);
    this.renderer.onFrame = () => this.renderer.drawMinimap(this.minimap);

    this.endBtn.addEventListener('click', () => this.endPhase());
    this.nextBtn.addEventListener('click', () => this.selectNext());
    const helpBtn = el('button', { class: 'btn small', title: t('game.helpTitle'), onclick: () => this.showHelp() }, '?');
    const resignBtn = el('button', {
      class: 'btn small resign', title: t('gm.resignTitle'), 'aria-label': t('gm.resign'), onclick: () => this.confirmResign(),
    }, '🏳');
    const menuBtn = el('button', { class: 'btn small', title: t('game.menu'), onclick: () => this.showMenu() }, `☰ ${t('game.menu')}`);
    const zoomIn = el('button', { class: 'btn small', title: t('game.zoomIn'), onclick: () => this.zoom(1.2) }, '+');
    const zoomOut = el('button', { class: 'btn small', title: t('game.zoomOut'), onclick: () => this.zoom(1 / 1.2) }, '−');

    this.root.append(
      canvas,
      this.hudTop,
      el('div', { class: 'hud-menu' }, zoomOut, zoomIn, helpBtn, resignBtn, menuBtn),
      this.sideWrap,
      el('div', { class: 'bottom-bar' }, this.nextBtn, this.endBtn),
      this.radar,
      this.logPanel,
      this.banner,
    );
    this.buildPanels();
    if (opts.tutorial) {
      // Keep the start area visible beside the coach on wide screens.
      if (window.innerWidth > 820) this.renderer.insetLeft = 370;
      this.coach = new TutorialCoach(() => {
        this.coach = null;
        this.renderer.insetLeft = 0;
        this.renderer.clampCamera();
        this.renderer.invalidate();
      });
      this.root.append(this.coach.root);
    }

    this.bindInput(canvas);
    session.onUpdate = (u) => this.update(u);
    // Canvas text uses the web fonts: repaint once they have arrived.
    void document.fonts?.ready.then(() => this.renderer.invalidate());
    session.onError = (m) => {
      audio.sfx('error');
      toast(tr(m), 'error');
    };
    session.onHandover = (player, proceed) => this.handover(player, proceed);
  }

  /** Dossier and radio log, each with a button to minimize it to its title bar. */
  private buildPanels(): void {
    const state = loadPanelState();
    const dossierBtn = panelButton(() => this.togglePanel('dossier'));
    const logBtn = panelButton(() => this.togglePanel('log'));
    this.sideWrap.append(
      el('div', { class: 'side-tab' }, this.sideTab, dossierBtn),
      el('span', { class: 'clip', 'aria-hidden': 'true' }),
      this.side,
    );
    this.logPanel.setAttribute('aria-label', t('game.log'));
    this.logPanel.append(el('div', { class: 'log-head' }, el('h4', {}, t('log.title')), logBtn), this.logBox);
    this.panelButtons = { dossier: dossierBtn, log: logBtn };
    this.setPanel('dossier', state.dossier);
    this.setPanel('log', state.log);
  }

  private panelButtons: Record<PanelId, HTMLButtonElement> | null = null;

  private panelEl(id: PanelId): HTMLElement {
    return id === 'dossier' ? this.sideWrap : this.logPanel;
  }

  private togglePanel(id: PanelId): void {
    const minimized = !this.panelEl(id).classList.contains('min');
    this.setPanel(id, minimized);
    savePanelState({ ...loadPanelState(), [id]: minimized });
  }

  private setPanel(id: PanelId, minimized: boolean): void {
    this.panelEl(id).classList.toggle('min', minimized);
    const btn = this.panelButtons?.[id];
    if (!btn) return;
    btn.textContent = minimized ? '▢' : '–';
    const label = t(minimized ? 'panel.restore' : 'panel.minimize');
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-expanded', String(!minimized));
  }

  mount(parent: HTMLElement): void {
    parent.replaceChildren(this.root);
    this.renderer.resize();
    audio.scene('battle');
    const intro = this.opts.intro;
    if (intro) {
      this.openModal(el('div', { class: 'modal stack' },
        el('h2', {}, intro.title),
        el('p', {}, intro.text),
        intro.tip ? el('p', { class: 'muted' }, t('game.tip', { tip: intro.tip })) : null,
        el('button', { class: 'btn primary', onclick: () => this.closeModal() }, t('game.letsGo'))));
    }
  }

  dispose(): void {
    this.renderer.dispose();
    for (const c of this.cleanup) c();
    this.session.dispose();
  }

  // ---------------------------------------------------------------- updates

  private update(u: GameUpdate): void {
    const prev = this.view;
    if (!prev) this.log(t('log.started', { map: `<b>${escapeHtml(mapName(u.view.map.id, u.view.map.name))}</b>`, n: u.view.players.length }));
    this.view = u.view;
    this.viewer = u.viewer;
    this.vis = u.viewer === null ? visibility({ ...u.view, fog: false }, 0) : visibility(u.view, u.viewer);
    this.renderer.setState(u.view, u.viewer, this.vis);
    this.handleEvents(u.events, prev);

    // Drop selections that no longer make sense.
    const sel = this.selectedId !== null ? unitById(u.view, this.selectedId) : undefined;
    if (!sel) this.selectedId = null;
    if (this.unloading && (!this.myTurn() || u.view.phase !== 'move'
      || !unitById(u.view, this.unloading.transportId)?.cargo?.some((c) => c.id === this.unloading!.unitId && !c.moved))) {
      this.unloading = null;
    }
    if (this.productionAt && (!this.myTurn() || u.view.phase !== 'move' || unitAt(u.view, this.productionAt))) {
      this.productionAt = null;
    }
    this.refreshSelection();
    this.renderHud();
    this.renderSide();
  }

  /** The player the local user acts for (the viewer; in spectator mode the current player). */
  private actor(): number {
    return this.viewer ?? this.view?.current ?? 0;
  }

  private simultaneous(): boolean {
    return this.view?.rules.turnMode === 'simultaneous';
  }

  private myTurn(): boolean {
    return !!this.view && this.view.winner === null && this.session.canControl(this.actor());
  }

  private name(player: number): string {
    return this.view?.players[player]?.name ?? t('common.player', { n: player + 1 });
  }

  private log(html: string): void {
    const line = el('div');
    line.innerHTML = html;
    if (this.logBox.firstElementChild?.classList.contains('muted')) this.logBox.replaceChildren();
    this.logBox.prepend(line);
    while (this.logBox.childElementCount > 80) this.logBox.lastElementChild?.remove();
  }

  private coachSignal(s: TutorialSignal): void {
    this.coach?.signal(s);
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
          if (e.owner === this.viewer) this.coachSignal('move');
          audio.sfx(e.loadedInto ? 'load' : 'move');
          if (e.loadedInto) this.log(t('log.loaded', { who: this.who(e.owner) }));
          if (e.owner !== this.viewer) this.renderer.ensureVisible(e.path[e.path.length - 1]!);
          if (e.ambushed) {
            this.renderer.effect('text', e.path[e.path.length - 1]!, { text: t('fx.ambush'), color: '#f2b84b', delay });
            this.log(t('log.ambush', { who: this.who(e.owner) }));
          }
          break;
        }
        case 'unloaded':
          audio.sfx('load');
          this.renderer.effect('text', e.to, { text: t('fx.unloaded'), color: '#7cf2e6' });
          this.log(t('log.unloaded', { who: this.who(e.owner) }));
          break;
        case 'crashed':
          audio.sfx('explosion');
          this.renderer.effect('boom', e.at);
          this.log(t('log.crashed', { who: this.who(e.owner) }));
          break;
        case 'ready':
          if (e.player !== this.viewer) this.log(t('log.ready', { who: this.who(e.player) }));
          break;
        case 'attacked': {
          const attacker = unitById(prev ?? v, e.attackerId) ?? unitById(v, e.attackerId);
          const defender = unitById(prev ?? v, e.defenderId) ?? unitById(v, e.defenderId);
          this.renderer.effect('shot', e.to, { from: e.from, delay });
          audio.sfx(attacker && UNITS[attacker.type].indirect ? 'cannon' : 'shot');
          if (e.defenderDestroyed || e.attackerDestroyed) setTimeout(() => audio.sfx('explosion'), 250);
          this.renderer.effect('text', e.to, { text: `−${e.damage}`, color: '#ff8a8a', delay: delay + 200 });
          if (e.counter > 0) {
            this.renderer.effect('shot', e.from, { from: e.to, delay: delay + 350 });
            this.renderer.effect('text', e.from, { text: `−${e.counter}`, color: '#ff8a8a', delay: delay + 550 });
          }
          if (e.defenderDestroyed) this.renderer.effect('boom', e.to, { delay: delay + 220 });
          if (e.attackerDestroyed) this.renderer.effect('boom', e.from, { delay: delay + 560 });
          if (attacker && defender) {
            this.log(
              t('log.attack', { who: this.who(attacker.owner), attacker: unitName(attacker.type), defender: unitName(defender.type), damage: e.damage })
              + (e.defenderDestroyed ? t('log.destroyed') : '')
              + (e.counter ? t('log.counter', { n: e.counter }) : '')
              + (e.attackerDestroyed ? t('log.attackerDestroyed') : ''),
            );
          }
          if (attacker && attacker.owner !== this.viewer) this.renderer.ensureVisible(e.to);
          if (attacker && attacker.owner === this.viewer) this.coachSignal('attack');
          break;
        }
        case 'produced':
          this.renderer.effect('text', e.at, { text: t('fx.new'), color: '#7cf2e6' });
          if (e.owner === this.viewer) {
            audio.sfx('produce');
            this.coachSignal('build');
          }
          this.log(t('log.produced', { who: this.who(e.owner), unit: unitName(e.unitType) }));
          break;
        case 'captured':
          this.renderer.effect('text', e.at, { text: t('fx.captured'), color: factionColor(e.owner) });
          audio.sfx('capture');
          this.log(e.previousOwner !== null
            ? t('log.capturedFrom', { who: this.who(e.owner), building: buildingName(e.building), previous: this.who(e.previousOwner) })
            : t('log.captured', { who: this.who(e.owner), building: buildingName(e.building) }));
          break;
        case 'repaired':
          this.renderer.effect('text', e.at, { text: `+${e.hp}`, color: '#5fd68a' });
          break;
        case 'turn':
          if (e.player < 0) {
            this.showBanner(t('banner.roundAll', { round: e.round }), this.actor());
            this.log(t('log.roundAll', { round: e.round }));
            audio.sfx('turn');
            break;
          }
          this.showBanner(t('banner.round', { round: e.round, name: this.name(e.player) }), e.player);
          this.log(t('log.round', { round: e.round, who: this.who(e.player) }));
          if (e.player === this.viewer) {
            audio.sfx('turn');
            if (e.round > 1) this.coachSignal('newTurn');
          }
          if (e.player === this.viewer && this.selectedId === null) this.renderer.invalidate();
          break;
        case 'phase':
          if (e.phase === 'attack' && (e.player === this.viewer || e.player < 0)) {
            this.showBanner(t('banner.attack'), this.actor());
            this.coachSignal('attackPhase');
          }
          break;
        case 'eliminated':
          this.log(t('log.eliminated', { who: this.who(e.player) }));
          toast(t('log.eliminated', { who: this.name(e.player) }));
          break;
        case 'flagTaken':
          this.renderer.effect('text', e.at, { text: t('fx.flag'), color: factionColor(e.by) });
          audio.sfx('capture');
          this.log(t('log.flagTaken', { who: this.who(e.by), owner: this.who(e.owner) }));
          if (this.viewer !== null && allied(v, e.owner, this.viewer)) toast(t('hud.flagStolen'), 'error');
          break;
        case 'flagReturned':
          this.log(t('log.flagReturned', { owner: this.who(e.owner) }));
          break;
        case 'flagCaptured':
          this.renderer.effect('text', e.at, { text: t('fx.flag'), color: factionColor(e.by) });
          this.log(t('log.flagCaptured', { who: this.who(e.by), owner: this.who(e.owner) }));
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
    this.banner.textContent = t('banner.radio', { text });
    this.banner.style.setProperty('--who', factionColor(player));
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
      const mine = this.myTurn() && unit.owner === this.actor();
      if (this.unloading && mine && unit.id === this.unloading.transportId) {
        const passenger = unit.cargo?.find((c) => c.id === this.unloading!.unitId);
        if (passenger) for (const c of unloadTargets(v, unit, passenger)) o.production.add(tileIndex(v.map, c));
      } else if (v.phase === 'move' && mine && !unit.moved) {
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

    if (mine && this.unloading && selected && selected.id === this.unloading.transportId) {
      const u = this.unloading;
      this.unloading = null;
      if (this.renderer.overlays.production.has(idx)) {
        this.session.send({ type: 'unload', transportId: u.transportId, unitId: u.unitId, to: c });
        return;
      }
    }
    if (mine && selected && selected.owner === this.actor()) {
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
      if (unit.id !== this.selectedId) audio.sfx('select');
      this.selectedId = unit.id;
      this.selectedTile = null;
    } else {
      this.selectedId = null;
      this.selectedTile = c;
      if (
        mine && v.phase === 'move' && tile.building?.owner === this.actor() &&
        BUILDINGS[tile.building.type].produces !== null
      ) {
        this.productionAt = c;
      }
    }
    this.refreshSelection();
    this.renderSide();
  }

  private cancel(): void {
    this.unloading = null;
    this.selectedId = null;
    this.selectedTile = null;
    this.productionAt = null;
    this.refreshSelection();
    this.renderSide();
  }

  private selectNext(): void {
    const v = this.view;
    if (!v || !this.myTurn()) return;
    const ready = readyUnits(v, this.actor()).sort((a, b) => a.id - b.id);
    if (ready.length === 0) {
      toast(v.phase === 'move' ? t('toast.allMoved') : t('toast.noAttack'));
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
        case 'm': case 'M': this.radar.classList.toggle('hidden'); break;
        case 'i': case 'I': this.togglePanel('dossier'); break;
        case 'l': case 'L': this.togglePanel('log'); break;
        case '?': case 'h': case 'H': this.showHelp(); break;
        case 'g': case 'G': this.confirmResign(); break;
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
    const me = this.actor();
    const player = v.players[me]!;
    const simul = this.simultaneous();
    const who = simul
      ? el('div', { class: 'who', title: t('hud.simulTitle') },
        ...v.players.filter((p) => p.alive).map((p) =>
          el('span', { class: 'dot', style: `background:${factionColor(p.index)};${p.ready ? '' : 'opacity:.45'}`, title: p.ready ? t('hud.readyName', { name: p.name }) : p.name })),
        t('hud.allAtOnce'))
      : el('div', { class: 'who' }, el('span', { class: 'dot', style: `background:${factionColor(cur)}` }), this.name(cur),
        v.rules.alliance === 'teams' ? el('span', { class: 'muted' }, ` · ${t('common.team', { team: teamLetter(v.players[cur]!.team) })}`) : null);
    this.hudTop.replaceChildren(
      who,
      el('div', { class: 'stat' }, t('hud.round', { round: v.round, limit: v.turnLimit })),
      el('div', { class: 'phases', role: 'status' },
        el('span', { class: v.phase === 'move' ? 'on' : '' }, t('hud.phaseMove')),
        el('span', { class: v.phase === 'attack' ? 'on' : '' }, t('hud.phaseAttack'))),
      el('div', { class: 'stat energy', title: t('hud.energy') },
        '⚡ ', el('b', {}, `${player.energy}`), ` +${incomeOf(v, me)}`),
      el('button', {
        class: 'btn small', title: audio.settings.muted ? t('audio.on') : t('audio.off'), 'aria-label': t('audio.toggle'),
        onclick: () => {
          audio.unlock();
          audio.update({ muted: !audio.settings.muted });
          this.renderHud();
        },
      }, audio.settings.muted ? '🔇' : '🔊'),
      nextTrackButton(true),
    );
    const mine = this.myTurn();
    const ready = mine ? readyUnits(v, me).length : 0;
    this.endBtn.disabled = !mine;
    this.nextBtn.disabled = !mine;
    const label = simul
      ? (v.phase === 'move' ? t('hud.moveDone') : t('hud.attackDone'))
      : (v.phase === 'move' ? t('hud.toAttack') : t('hud.endTurn'));
    this.endBtn.replaceChildren(label, ' ', el('kbd', {}, t('hud.space')));
    this.nextBtn.replaceChildren(mine ? t('hud.nextCount', { n: ready }) : t('hud.next'), ' ', el('kbd', {}, 'N'));
    if (!mine && v.winner === null) {
      if (simul) this.endBtn.replaceChildren(t('hud.waitOthers'));
      else this.endBtn.replaceChildren(t(v.players[cur]?.kind === 'ai' ? 'hud.aiThinking' : 'hud.waiting', { name: this.name(cur) }));
    }
  }

  private renderSide(): void {
    const v = this.view;
    if (!v) return;
    const parts: Node[] = [];
    if (this.productionAt) {
      this.coachSignal('factory');
      parts.push(this.productionPanel(this.productionAt));
    } else {
      const unit = this.selectedId !== null ? unitById(v, this.selectedId) : undefined;
      const focus = unit ?? (this.hover ? unitAt(v, this.hover) : undefined);
      if (focus) parts.push(this.unitPanel(focus));
      if (unit && unit.owner === this.viewer) this.coachSignal('select');
      // Attack forecast when hovering a target.
      if (unit && this.hover && this.renderer.overlays.targets.has(tileIndex(v.map, this.hover))) {
        const target = unitAt(v, this.hover);
        if (target) parts.push(this.forecastPanel(unit, target));
      }
      const tileCoord = this.hover ?? this.selectedTile ?? (unit ? { x: unit.x, y: unit.y } : null);
      if (tileCoord) parts.push(this.tilePanel(tileCoord));
      if (parts.length === 0) parts.push(this.hintPanel());
      this.sideTab.textContent = focus ? t('dossier.tab', { id: dossierId(focus) }) : t('dossier.intel');
    }
    if (this.productionAt) this.sideTab.textContent = t('dossier.intel');
    this.side.replaceChildren(...parts);
  }

  private hintPanel(): HTMLElement {
    const v = this.view!;
    const mine = this.myTurn();
    let text: string;
    if (v.winner !== null) text = t('hint.over');
    else if (!mine) text = this.simultaneous() ? t('hint.readyWait') : t('hint.otherTurn', { name: this.name(v.current) });
    else text = t(v.phase === 'move' ? 'hint.move' : 'hint.attack');
    return el('div', {}, el('h3', {}, mine ? t('hint.yourTurn') : t('hint.overview')), el('p', { class: 'muted' }, text),
      v.rules.objective === 'flag' ? el('p', { class: 'muted' }, t('hint.flag')) : null,
      v.rules.alliance === 'teams' ? el('p', { class: 'muted' }, t('hint.teams')) : null);
  }

  private unitPanel(u: Unit): HTMLElement {
    const v = this.view!;
    const def = UNITS[u.type];
    const status: string[] = [];
    if (canAct(v, u.owner)) {
      if (u.moved) status.push(t('unit.moved'));
      if (u.attacked) status.push(t('unit.attacked'));
    }
    if (u.capturing) status.push(t('unit.capturing'));
    if (flagOf(v, u.id)) status.push(t('unit.carriesFlag'));
    const strong = (Object.entries(def.attack) as Array<[string, number]>)
      .filter(([, val]) => val > 0)
      .map(([k, val]) => `${t(`armor.${k}` as MessageKey)} ${val}`)
      .join(' · ');
    const showAmmo = def.ammo > 0 && !v.rules.infiniteAmmo;
    const showFuel = !v.rules.infiniteFuel;
    const vet = veteranLevel(u.xp);
    const nextXp: number = XP_LEVELS[vet] ?? Math.max(1, u.xp); // full gauge at the top rank
    return el('div', { class: 'dossier' },
      el('div', { class: 'd-head' },
        el('figure', { class: 'polaroid' }, portraitCanvas(u.owner), el('figcaption', {}, `#${dossierId(u)}`)),
        el('div', {},
          el('h3', { class: 'd-name' }, unitName(u.type)),
          el('div', { class: 'd-sub' }, this.name(u.owner)),
          el('div', { class: 'd-sub' }, '★'.repeat(vet) || t('unit.xp', { stars: '–', n: u.xp })))),
      el('span', { class: 'stamp', 'aria-hidden': 'true' }, t('dossier.stamp')),
      el('div', { class: 'gauges' },
        gauge(t('unit.strength'), u.hp, MAX_HP, '#49c6b6', `${u.hp}/${MAX_HP}`, t('unit.hp')),
        showAmmo ? gauge(t('unit.ammo'), u.ammo, def.ammo, '#f7b733', `${u.ammo}/${def.ammo}`) : null,
        showFuel ? gauge(t('unit.fuel'), u.fuel, def.fuel, lowOnSupplies(v, u) && u.fuel <= def.fuel * 0.3 ? '#ff6b3d' : '#7fb0ff', `${u.fuel}/${def.fuel}`,
          def.fuelUpkeep ? t('unit.perTurn', { n: def.fuelUpkeep }) : undefined) : null,
        gauge(t('unit.experience'), Math.min(u.xp, nextXp), nextXp, '#c98aff', `${u.xp}`, t('unit.xp', { stars: '★'.repeat(vet) || '–', n: u.xp }))),
      el('div', { class: 'kv' },
        el('span', {}, t('unit.move')), el('span', {}, `${def.move} (${t(`move.${def.moveType}`)})`),
        el('span', {}, t('unit.vision')), el('span', {}, `${def.vision}`),
        el('span', {}, t('unit.range')), el('span', {}, def.minRange === def.maxRange ? `${def.maxRange}` : `${def.minRange}–${def.maxRange}`),
        el('span', {}, t('unit.attack')), el('span', {}, strong || '–'),
        status.length ? el('span', {}, t('unit.status')) : null, status.length ? el('span', {}, status.join(', ')) : null,
        def.transport ? el('span', {}, t('unit.cargo')) : null,
        def.transport ? el('span', {}, `${u.cargo?.length ?? 0} / ${def.transport.capacity}`) : null,
      ),
      this.cargoPanel(u),
      el('p', { class: 'muted', style: 'margin:.3rem 0 0' }, unitDesc(u.type)),
    );
  }

  private cargoPanel(u: Unit): HTMLElement | null {
    const v = this.view!;
    if (!u.cargo || u.cargo.length === 0 || u.owner !== this.actor()) return null;
    const canUnload = this.myTurn() && v.phase === 'move';
    return el('div', { class: 'prod-list' }, ...u.cargo.map((c) => {
      const btn = el('button', {
        class: 'btn prod-item',
        title: c.moved ? t('cargo.later') : t('cargo.choose'),
        onclick: () => {
          this.unloading = { transportId: u.id, unitId: c.id };
          this.selectedId = u.id;
          this.refreshSelection();
          this.renderSide();
          toast(t('cargo.pick'));
        },
      }, iconCanvas(c.type, c.owner, 34), el('span', {}, unitName(c.type), el('small', {}, t('unit.hpShort', { n: c.hp }))),
      el('span', { class: 'cost' }, t('cargo.unload')));
      btn.disabled = !canUnload || c.moved || unloadTargets(v, u, c).length === 0;
      return btn;
    }));
  }

  private forecastPanel(attacker: Unit, target: Unit): HTMLElement {
    const v = this.view!;
    const f = forecastDamage(v, attacker, target);
    let counter = '';
    if (f.min < target.hp && canCounter(v, attacker, target)) {
      const hurt = { ...target, hp: target.hp - f.expected };
      const c = forecastDamage(v, hurt, attacker);
      counter = t('fc.counter', { min: c.min, max: c.max });
    } else counter = f.min >= target.hp ? t('fc.sure') : t('fc.noCounter');
    return el('div', { class: 'forecast' },
      el('b', {}, t('fc.forecast', { min: f.min, max: f.max })), el('br'),
      el('span', { class: 'muted' }, t('fc.target', { unit: unitName(target.type), hp: target.hp, counter })));
  }

  private tilePanel(c: Coord): HTMLElement {
    const v = this.view!;
    const tile = tileAt(v.map, c)!;
    const terrain = TERRAIN[tile.terrain];
    const rows: Array<Node | null> = [];
    if (tile.building) {
      const b = BUILDINGS[tile.building.type];
      rows.push(
        el('span', {}, t('tile.building')), el('span', {}, `${buildingName(tile.building.type)} (${tile.building.owner === null ? t('tile.neutral') : this.name(tile.building.owner)})`),
        el('span', {}, t('tile.income')), el('span', {}, `+${b.income} ⚡`),
        el('span', {}, t('tile.cover')), el('span', {}, `${Math.round(b.cover * 100)} %`),
      );
      if (b.produces) rows.push(el('span', {}, t('tile.produces')), el('span', {}, t(`domain.${b.produces}`)));
      rows.push(el('span', {}, t('tile.repairs')), el('span', {}, b.repairs.map((d) => t(`domain.${d}`)).join(', ')));
      const flag = v.flags.find((f) => f.carrier === null && sameCoord(f.home, c));
      if (flag) rows.push(el('span', {}, t('tile.flag')), el('span', {}, t('tile.flagOf', { name: this.name(flag.owner) })));
    } else {
      rows.push(el('span', {}, t('tile.cover')), el('span', {}, `${Math.round(terrain.cover * 100)} %`));
      const costs = (['foot', 'wheel', 'track', 'sea'] as const)
        .map((m) => `${t(`move.${m}`)} ${Number.isFinite(terrain.moveCost[m]) ? terrain.moveCost[m] : '✕'}`)
        .join(' · ');
      rows.push(el('span', {}, t('tile.costs')), el('span', {}, costs));
      if (terrain.visionBonus) rows.push(el('span', {}, t('tile.vision')), el('span', {}, `+${terrain.visionBonus}`));
    }
    const hidden = v.fog && this.vis && !this.vis[tileIndex(v.map, c)];
    return el('div', { style: 'margin-top:.6rem' },
      el('h3', {}, tile.building ? buildingName(tile.building.type) : t(`terrain.${tile.terrain}`),
        hidden ? el('span', { class: 'muted', style: 'font-weight:400;font-size:.8rem' }, t('tile.hidden')) : null),
      el('div', { class: 'kv' }, ...rows.filter((r): r is Node => r !== null)));
  }

  private productionPanel(at: Coord): HTMLElement {
    const v = this.view!;
    const b = tileAt(v.map, at)!.building!;
    const domain = BUILDINGS[b.type].produces!;
    const energy = v.players[this.actor()]!.energy;
    const list = el('div', { class: 'prod-list' });
    for (const type of UNIT_TYPES) {
      const def = UNITS[type];
      if (def.domain !== domain) continue;
      const btn = el('button', {
        class: 'btn prod-item',
        title: unitDesc(type),
        onclick: () => {
          this.session.send({ type: 'produce', at, unitType: type });
          this.productionAt = null;
          this.selectedTile = null;
          this.refreshSelection();
          this.renderSide();
        },
      },
      iconCanvas(type, this.actor(), 34),
      el('span', {}, unitName(type), el('small', {}, t('prod.stats', {
        move: def.move, vision: def.vision, range: def.minRange === def.maxRange ? def.maxRange : `${def.minRange}–${def.maxRange}`,
      }))),
      el('span', { class: 'cost' }, `${def.cost}`));
      btn.disabled = energy < def.cost;
      list.append(btn);
    }
    return el('div', {},
      el('h3', {}, t('prod.title', { building: buildingName(b.type) })),
      el('p', { class: 'muted', style: 'margin:0' }, t('prod.available', { energy })),
      list,
      el('button', { class: 'btn small', style: 'margin-top:.5rem', onclick: () => this.cancel() }, t('common.close')));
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
    this.openModal(el('div', { class: 'modal stack' },
      el('h2', {}, t('game.menu')),
      el('button', { class: 'btn', onclick: () => this.closeModal() }, t('gm.continue')),
      el('button', { class: 'btn', onclick: () => this.showHelp() }, t('gm.help')),
      audioControls(),
      this.canResign() ? el('button', { class: 'btn danger', onclick: () => this.confirmResign() }, t('gm.resign')) : null,
      el('button', { class: 'btn', onclick: () => this.opts.onExit() }, this.session.online ? t('gm.leaveOnline') : t('common.mainMenu')),
    ));
  }

  private canResign(): boolean {
    const v = this.view;
    return !!v && v.winner === null && this.viewer !== null && !!v.players[this.viewer]?.alive;
  }

  /** Surrender cannot be undone, so it always asks first. */
  private confirmResign(): void {
    if (!this.canResign()) return;
    this.openModal(el('div', { class: 'modal stack' },
      el('h2', {}, t('gm.resignConfirm')),
      el('p', {}, t('gm.resignText')),
      el('div', { class: 'row' },
        el('button', { class: 'btn', onclick: () => this.closeModal() }, t('gm.resignCancel')),
        el('button', {
          class: 'btn danger',
          onclick: () => {
            this.closeModal();
            this.session.send({ type: 'resign' });
          },
        }, `🏳 ${t('gm.resign')}`))));
  }

  private showHelp(): void {
    const unitRows: Node[] = [];
    for (const type of UNIT_TYPES) {
      unitRows.push(el('span', {}, el('b', {}, unitName(type))), el('span', { class: 'muted' }, `${UNITS[type].cost} ⚡ · ${unitDesc(type)}`));
    }
    this.openModal(el('div', { class: 'modal' },
      el('h2', {}, t('help.title'), el('span', { class: 'version' }, `v${APP_VERSION}`)),
      el('h3', {}, t('help.flow')),
      el('p', {}, t('help.p1')),
      el('p', {}, t('help.p2')),
      el('p', {}, t('help.p3')),
      el('h3', {}, t('help.controls')),
      el('div', { class: 'help-grid' },
        el('span', {}, t('help.click')), el('span', {}, t('help.clickDo')),
        el('span', {}, t('help.rclick')), el('span', {}, t('help.rclickDo')),
        el('span', {}, t('help.drag')), el('span', {}, t('help.dragDo')),
        el('span', {}, t('help.wheel')), el('span', {}, t('help.wheelDo')),
        el('span', {}, el('kbd', {}, t('hud.space'))), el('span', {}, t('help.endPhase')),
        el('span', {}, el('kbd', {}, 'N')), el('span', {}, t('help.nextUnit')),
        el('span', {}, el('kbd', {}, 'M')), el('span', {}, t('help.minimap')),
        el('span', {}, el('kbd', {}, 'I')), el('span', {}, t('help.dossier')),
        el('span', {}, el('kbd', {}, 'L')), el('span', {}, t('help.log')),
        el('span', {}, el('kbd', {}, 'G')), el('span', {}, t('gm.resignTitle')),
      ),
      el('h3', {}, t('help.units')),
      el('div', { class: 'help-grid' }, ...unitRows),
      el('p', {}, el('button', { class: 'btn primary', onclick: () => this.closeModal() }, t('help.ok'))),
    ));
  }

  private showGameOver(): void {
    const v = this.view;
    if (!v || v.winner === null || this.gameOverShown) return;
    this.gameOverShown = true;
    const won = v.winner >= 0 && this.viewer !== null && allied(v, v.winner, this.viewer);
    const teams = v.rules.alliance === 'teams' && v.winner >= 0;
    const title = v.winner === -1 ? t('go.draw') : won ? t('go.victory')
      : teams ? t('go.teamWins', { team: teamLetter(v.players[v.winner]!.team) }) : t('go.wins', { name: this.name(v.winner) });
    audio.sfx(won ? 'victory' : 'defeat');
    const extra = this.opts.onGameOver?.(won) ?? null;
    this.openModal(el('div', { class: 'modal stack', style: 'text-align:center' },
      el('h2', { style: `color:${v.winner >= 0 ? factionColor(v.winner) : 'inherit'}` }, title),
      el('p', { class: 'muted' }, t('go.after', { n: v.round })),
      el('div', { class: 'row', style: 'justify-content:center' },
        el('button', { class: 'btn', onclick: () => this.closeModal() }, t('go.viewMap')),
        el('button', { class: extra ? 'btn' : 'btn primary', onclick: () => this.opts.onExit() }, t('common.mainMenu')),
        extra ? el('button', { class: 'btn primary', onclick: () => extra.run() }, extra.label) : null),
    ), true);
  }

  private handover(player: number, proceed: () => void): void {
    this.openModal(el('div', { class: 'modal stack', style: 'text-align:center' },
      el('h2', { style: `color:${factionColor(player)}` }, t('ho.turn', { name: this.name(player) })),
      el('p', { class: 'muted' }, t('ho.text')),
      el('button', {
        class: 'btn primary',
        onclick: () => {
          this.closeModal();
          proceed();
        },
      }, t('ho.ready')),
    ), false);
  }
}

export const unitName = (type: UnitType): string => t(`unitName.${type}`);
const unitDesc = (type: UnitType): string => t(`unitDesc.${type}`);
const buildingName = (type: BuildingType): string => t(`building.${type}`);
/** Teams are shown as letters A, B, … */
export const teamLetter = (team: number): string => String.fromCharCode(65 + team);
export function mapName(id: string, fallback: string): string {
  return tr(`map.${id}`) === `map.${id}` ? fallback : tr(`map.${id}`);
}

type PanelId = 'dossier' | 'log';
const PANEL_KEY = 'tactical-island.panels';

/** Minimized state of the dossier and the radio log, kept across matches. */
function loadPanelState(): Record<PanelId, boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(PANEL_KEY) ?? '{}') as Partial<Record<PanelId, unknown>>;
    return { dossier: v.dossier === true, log: v.log === true };
  } catch {
    return { dossier: false, log: false };
  }
}

function savePanelState(state: Record<PanelId, boolean>): void {
  try {
    localStorage.setItem(PANEL_KEY, JSON.stringify(state));
  } catch {
    // Storage may be unavailable (private mode); the toggle still works for this match.
  }
}

function panelButton(onClick: () => void): HTMLButtonElement {
  return el('button', { class: 'panel-toggle', type: 'button', onclick: onClick });
}

/** File number shown on the dossier tab, e.g. "07-B" for unit 7 of player 2. */
function dossierId(u: Unit): string {
  return `${String(u.id % 100).padStart(2, '0')}-${String.fromCharCode(65 + u.owner)}`;
}

/** One labelled gauge row of the dossier. */
function gauge(label: string, value: number, max: number, color: string, text: string, title?: string): HTMLElement {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return el('div', { class: 'gauge-row', title: title ?? `${label}: ${text}` },
    el('span', {}, label),
    el('span', { class: 'gauge', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': String(max), 'aria-valuenow': String(value), 'aria-label': label },
      el('i', { style: `width:${pct}%;background:${color}` })),
    el('b', {}, text));
}

/** Polaroid photo of the unit's bear commander. */
function portraitCanvas(owner: number): HTMLCanvasElement {
  const w = 96;
  const h = 84;
  const c = document.createElement('canvas');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  c.width = w * dpr;
  c.height = h * dpr;
  c.style.width = `${w}px`;
  c.style.height = `${h}px`;
  const ctx = c.getContext('2d')!;
  ctx.scale(dpr, dpr);
  drawBearPortrait(ctx, owner, w, h);
  return c;
}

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

function audioControls(chooseTracks = false): HTMLElement {
  const slider = (label: string, key: 'music' | 'sfx'): HTMLElement => {
    const input = el('input', { type: 'range', min: '0', max: '1', step: '0.05', 'aria-label': label });
    input.value = String(audio.settings[key]);
    input.addEventListener('input', () => {
      audio.unlock();
      audio.update({ [key]: Number(input.value) });
    });
    return el('label', { class: 'row', style: 'justify-content:space-between' }, label, input);
  };
  const mute = el('input', { type: 'checkbox', 'aria-label': t('audio.off') });
  mute.checked = audio.settings.muted;
  mute.addEventListener('change', () => {
    audio.unlock();
    audio.update({ muted: mute.checked });
  });
  const title = el('span', { class: 'track-title' });
  const showTitle = (): void => {
    title.textContent = t('audio.nowPlaying', { title: audio.trackTitle ?? '–' });
  };
  showTitle();
  onTrackChange(title, showTitle);
  const trackSelect = (label: string, kind: Scene): HTMLElement => {
    const select = el('select', { 'aria-label': label, class: `track-select-${kind}` },
      ...TRACK_ORDER.map((id) => el('option', { value: id }, TRACKS[id]!.title)));
    select.value = kind === 'menu' ? audio.settings.menuTrack : audio.settings.battleTrack;
    select.addEventListener('change', () => audio.chooseTrack(kind, select.value));
    return el('label', { class: 'row', style: 'justify-content:space-between' }, label, select);
  };
  return el('div', { class: 'stack', style: 'gap:.35rem' },
    chooseTracks ? trackSelect(t('audio.menuTrack'), 'menu') : null,
    chooseTracks ? trackSelect(t('audio.battleTrack'), 'battle') : null,
    playModeSelect(),
    el('div', { class: 'row', style: 'justify-content:space-between' }, title, nextTrackButton(false)),
    slider(t('audio.music'), 'music'), slider(t('audio.sfx'), 'sfx'), el('label', { class: 'row' }, mute, t('audio.muteAll')));
}

/** Chooses between looping one soundtrack and playing the whole playlist. */
function playModeSelect(): HTMLElement {
  const select = el('select', { 'aria-label': t('audio.playMode'), class: 'play-mode' },
    el('option', { value: 'repeat' }, t('audio.repeat')),
    el('option', { value: 'sequence' }, t('audio.sequence')));
  select.value = audio.settings.playMode;
  select.addEventListener('change', () => audio.update({ playMode: select.value === 'sequence' ? 'sequence' : 'repeat' }));
  return el('label', { class: 'row', style: 'justify-content:space-between' }, t('audio.playMode'), select);
}

/** Runs fn on every soundtrack change while node stays in the document. */
function onTrackChange(node: Node, fn: () => void): void {
  const listener = (): void => {
    if (!node.isConnected) {
      audio.trackListeners.delete(listener);
      return;
    }
    fn();
  };
  audio.trackListeners.add(listener);
}

/** Button that skips to the next soundtrack; compact form shows only the icon. */
function nextTrackButton(compact: boolean): HTMLButtonElement {
  const btn = el('button', {
    class: 'btn small next-track', 'aria-label': t('audio.next'),
    onclick: () => audio.nextTrack(),
  }, compact ? '⏭' : `⏭ ${t('audio.next')}`);
  const update = (): void => {
    btn.title = t('audio.nowPlaying', { title: audio.trackTitle ?? '–' });
  };
  update();
  onTrackChange(btn, update);
  return btn;
}

export { audioControls };
