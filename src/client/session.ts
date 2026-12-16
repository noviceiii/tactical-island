// Game sessions: a local session (solo vs AI / hotseat) running the engine in the
// browser, and an online session talking to the authoritative server.

import { aiPlayersToAct, aiStep } from '../engine/ai.js';
import { getMap } from '../engine/maps.js';
import { applyAction, canAct, createGame, eventsFor, viewFor } from '../engine/rules.js';
import type { Action, GameEvent, GameRules, GameState, PlayerSetup } from '../engine/types.js';
import type { ClientMessage, LobbyInfo, ServerMessage } from '../shared/protocol.js';

export interface GameUpdate {
  view: GameState;
  events: GameEvent[];
  /** Seat whose perspective the view shows (null = everything). */
  viewer: number | null;
}

export interface Session {
  readonly online: boolean;
  /** Whether the local user may act for `player` right now. */
  canControl(player: number): boolean;
  send(action: Action): void;
  onUpdate: ((u: GameUpdate) => void) | null;
  onError: ((message: string) => void) | null;
  /** Called in hotseat games with fog before a different human takes over. */
  onHandover: ((player: number, proceed: () => void) => void) | null;
  onChat: ((from: string, text: string) => void) | null;
  chat(text: string): void;
  dispose(): void;
}

export interface LocalConfig {
  mapId: string;
  players: PlayerSetup[];
  fog: boolean;
  seed: number;
  rules: GameRules;
  turnLimit?: number;
}

export class LocalSession implements Session {
  readonly online = false;
  onUpdate: ((u: GameUpdate) => void) | null = null;
  onError: ((message: string) => void) | null = null;
  onHandover: ((player: number, proceed: () => void) => void) | null = null;
  onChat: ((from: string, text: string) => void) | null = null;
  private state: GameState;
  private viewer: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private handoverPending = false;
  private aiTurn = 0;
  private readonly humans: number[];

  constructor(cfg: LocalConfig, private readonly aiDelay = 380) {
    this.state = createGame({
      map: getMap(cfg.mapId, cfg.players.length, cfg.seed), players: cfg.players, seed: cfg.seed, fog: cfg.fog,
      rules: cfg.rules, turnLimit: cfg.turnLimit,
    });
    this.humans = cfg.players.map((p, i) => (p.kind === 'human' ? i : -1)).filter((i) => i >= 0);
    this.viewer = this.humans[0] ?? 0;
  }

  start(): void {
    this.publish(null, []);
    this.afterChange();
  }

  canControl(player: number): boolean {
    return this.state.players[player]?.kind === 'human' && this.viewer === player && !this.handoverPending
      && canAct(this.state, player);
  }

  send(action: Action): void {
    const player = this.viewer;
    const before = this.state;
    const r = applyAction(before, player, action);
    if (!r.ok) {
      this.onError?.(r.error ?? 'err.invalidAction');
      return;
    }
    this.state = r.state;
    this.publish(before, r.events);
    this.afterChange();
  }

  chat(): void {}

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private publish(before: GameState | null, events: GameEvent[]): void {
    const viewer = this.humans.length === 0 ? null : this.viewer;
    this.onUpdate?.({
      view: viewFor(this.state, viewer),
      events: before && viewer !== null ? eventsFor(events, before, this.state, viewer) : events,
      viewer,
    });
  }

  /** Runs AI players and hands the device to the next human who has to act. */
  private afterChange(): void {
    if (this.disposed || this.state.winner !== null) return;
    if (!this.timer && aiPlayersToAct(this.state).length > 0) {
      this.timer = setTimeout(() => {
        this.timer = null;
        if (this.disposed || this.state.winner !== null) return;
        const actors = aiPlayersToAct(this.state);
        if (actors.length === 0) return;
        const before = this.state;
        const r = aiStep(before, actors[this.aiTurn++ % actors.length]);
        this.state = r.state;
        this.publish(before, r.events);
        this.afterChange();
      }, this.aiDelay);
    }
    if (this.handoverPending) return;
    const waiting = this.humans.filter((h) => canAct(this.state, h));
    if (waiting.length === 0 || waiting.includes(this.viewer)) return;
    const next = waiting[0]!;
    const switchTo = (): void => {
      this.handoverPending = false;
      this.viewer = next;
      this.publish(null, []);
      this.afterChange();
    };
    if (this.state.fog && this.onHandover && this.humans.length > 1) {
      this.handoverPending = true;
      this.onHandover(next, switchTo);
    } else switchTo();
  }
}

// ---------------------------------------------------------------------------

const STORE_KEY = 'tactical-island.session';

export interface StoredSession {
  code: string;
  token: string;
}

export function loadStoredSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as StoredSession;
    return typeof v.code === 'string' && typeof v.token === 'string' ? v : null;
  } catch {
    return null;
  }
}

export function clearStoredSession(): void {
  localStorage.removeItem(STORE_KEY);
}

export class OnlineSession implements Session {
  readonly online = true;
  onUpdate: ((u: GameUpdate) => void) | null = null;
  onError: ((message: string) => void) | null = null;
  onHandover: ((player: number, proceed: () => void) => void) | null = null;
  onChat: ((from: string, text: string) => void) | null = null;
  onLobby: ((lobby: LobbyInfo, seat: number) => void) | null = null;
  onWelcome: ((code: string, seat: number) => void) | null = null;
  onConnection: ((connected: boolean) => void) | null = null;
  onLeft: (() => void) | null = null;
  seat = -1;
  code = '';
  lobby: LobbyInfo | null = null;
  private ws: WebSocket | null = null;
  private queue: ClientMessage[] = [];
  private retry = 0;
  private closed = false;
  private view: GameState | null = null;

  constructor(private readonly first: ClientMessage) {
    this.connect();
  }

  private url(): string {
    // Relative to the page, so the game also works under a sub path (e.g. /demos/tactical-island/).
    const url = new URL('ws', document.baseURI);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.search = '';
    url.hash = '';
    return url.href;
  }

  private connect(): void {
    const ws = new WebSocket(this.url());
    this.ws = ws;
    ws.addEventListener('open', () => {
      this.retry = 0;
      this.onConnection?.(true);
      const stored = loadStoredSession();
      // First connection uses the initial request, reconnects resume the seat.
      if (this.code && stored && stored.code === this.code) ws.send(JSON.stringify({ t: 'resume', ...stored }));
      else ws.send(JSON.stringify(this.first));
      for (const m of this.queue.splice(0)) ws.send(JSON.stringify(m));
    });
    ws.addEventListener('message', (ev) => this.receive(JSON.parse(String(ev.data)) as ServerMessage));
    ws.addEventListener('close', () => {
      this.onConnection?.(false);
      if (this.closed) return;
      const delay = Math.min(10_000, 500 * 2 ** this.retry++);
      setTimeout(() => !this.closed && this.connect(), delay);
    });
  }

  private receive(msg: ServerMessage): void {
    switch (msg.t) {
      case 'welcome':
        this.code = msg.code;
        this.seat = msg.seat;
        localStorage.setItem(STORE_KEY, JSON.stringify({ code: msg.code, token: msg.token }));
        this.onWelcome?.(msg.code, msg.seat);
        break;
      case 'lobby':
        this.lobby = msg.lobby;
        this.onLobby?.(msg.lobby, this.seat);
        break;
      case 'game':
        this.lobby = msg.lobby;
        this.seat = msg.seat;
        this.view = msg.view;
        this.onUpdate?.({ view: msg.view, events: msg.events, viewer: msg.seat });
        break;
      case 'error':
        if (msg.message === 'err.sessionInvalid') {
          clearStoredSession();
          this.closed = true;
          this.ws?.close();
          this.onLeft?.();
        }
        this.onError?.(msg.message);
        break;
      case 'chat':
        this.onChat?.(msg.from, msg.text);
        break;
      case 'left':
        clearStoredSession();
        this.closed = true;
        this.ws?.close();
        this.onLeft?.();
        break;
    }
  }

  message(m: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
    else this.queue.push(m);
  }

  canControl(player: number): boolean {
    return player === this.seat && !!this.view && canAct(this.view, player);
  }

  send(action: Action): void {
    this.message({ t: 'action', action });
  }

  chat(text: string): void {
    this.message({ t: 'chat', text });
  }

  leave(): void {
    this.message({ t: 'leave' });
  }

  dispose(): void {
    this.closed = true;
    this.ws?.close();
  }
}
