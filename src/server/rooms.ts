// Transport-independent room and game management. The server is authoritative:
// every action is validated by the engine and each seat only receives its view.

import { randomBytes, randomInt } from 'node:crypto';
import { aiPlayersToAct, aiStep } from '../engine/ai.js';
import { MAP_LIST, getMap } from '../engine/maps.js';
import { applyAction, createGame, eventsFor, viewFor } from '../engine/rules.js';
import { DEFAULT_RULES, type AiLevel, type GameEvent, type GameRules, type GameState } from '../engine/types.js';
import type { ClientMessage, LobbyInfo, ServerMessage, SlotKind } from '../shared/protocol.js';

export interface Connection {
  readonly id: number;
  send(msg: ServerMessage): void;
}

interface Slot {
  kind: SlotKind;
  name: string;
  aiLevel: AiLevel;
  token: string | null;
  conn: Connection | null;
}

interface Room {
  code: string;
  hostSeat: number;
  mapId: string;
  fog: boolean;
  rules: GameRules;
  seed: number;
  slots: Slot[];
  /** Round-robin pointer over AI players in simultaneous mode. */
  aiTurn: number;
  state: GameState | null;
  aiTimer: ReturnType<typeof setTimeout> | null;
  lastActivity: number;
}

export interface RoomManagerOptions {
  /** Delay between AI actions so humans can follow them (ms). */
  aiDelay?: number;
  /** Remove rooms without connected humans after this time (ms). */
  idleTimeout?: number;
  now?: () => number;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly seatOf = new Map<number, { room: Room; seat: number }>();
  private readonly aiDelay: number;
  private readonly idleTimeout: number;
  private readonly now: () => number;

  constructor(opts: RoomManagerOptions = {}) {
    this.aiDelay = opts.aiDelay ?? 450;
    this.idleTimeout = opts.idleTimeout ?? 30 * 60 * 1000;
    this.now = opts.now ?? Date.now;
  }

  get roomCount(): number {
    return this.rooms.size;
  }

  getState(code: string): GameState | null {
    return this.rooms.get(code)?.state ?? null;
  }

  handle(conn: Connection, msg: ClientMessage): void {
    try {
      this.dispatch(conn, msg);
    } catch (err) {
      conn.send({ t: 'error', message: err instanceof UserError ? err.message : 'Interner Fehler.' });
      if (!(err instanceof UserError)) console.error(err);
    }
  }

  disconnect(conn: Connection): void {
    const entry = this.seatOf.get(conn.id);
    if (!entry) return;
    this.seatOf.delete(conn.id);
    const slot = entry.room.slots[entry.seat];
    if (slot?.conn?.id === conn.id) slot.conn = null;
    entry.room.lastActivity = this.now();
    this.broadcastLobby(entry.room);
  }

  /** Removes rooms whose human players have all been gone for longer than the idle timeout. */
  sweep(): void {
    const now = this.now();
    for (const room of this.rooms.values()) {
      const anyone = room.slots.some((s) => s.conn !== null);
      if (!anyone && now - room.lastActivity > this.idleTimeout) {
        if (room.aiTimer) clearTimeout(room.aiTimer);
        this.rooms.delete(room.code);
      }
    }
  }

  dispose(): void {
    for (const room of this.rooms.values()) if (room.aiTimer) clearTimeout(room.aiTimer);
    this.rooms.clear();
    this.seatOf.clear();
  }

  // -------------------------------------------------------------------------

  private dispatch(conn: Connection, msg: ClientMessage): void {
    switch (msg.t) {
      case 'create':
        return this.create(conn, msg.name, msg.players);
      case 'join':
        return this.join(conn, msg.code, msg.name);
      case 'resume':
        return this.resume(conn, msg.code, msg.token);
      case 'leave': {
        const entry = this.seatOf.get(conn.id);
        if (entry && !entry.room.state) {
          const slot = entry.room.slots[entry.seat]!;
          if (entry.seat !== entry.room.hostSeat) Object.assign(slot, { kind: 'open', token: null, name: '' });
        }
        this.disconnect(conn);
        conn.send({ t: 'left' });
        return;
      }
    }
    const { room, seat } = this.requireSeat(conn);
    room.lastActivity = this.now();
    switch (msg.t) {
      case 'setSlot': {
        this.requireHostLobby(room, seat);
        if (msg.seat >= room.slots.length) throw new UserError('Ungültiger Platz.');
        if (msg.seat === room.hostSeat) throw new UserError('Der eigene Platz kann nicht geändert werden.');
        const slot = room.slots[msg.seat]!;
        if (slot.conn) {
          this.seatOf.delete(slot.conn.id);
          slot.conn.send({ t: 'error', message: 'Du wurdest vom Gastgeber entfernt.' });
          slot.conn.send({ t: 'left' });
        }
        Object.assign(slot, {
          kind: msg.kind, aiLevel: msg.aiLevel, token: null, conn: null,
          name: msg.kind === 'ai' ? aiName(msg.seat, msg.aiLevel) : '',
        });
        this.broadcastLobby(room);
        return;
      }
      case 'setOptions': {
        this.requireHostLobby(room, seat);
        const info = MAP_LIST.find((m) => m.id === msg.mapId);
        if (!info) throw new UserError('Unbekannte Karte.');
        const players = Math.min(Math.max(msg.players, info.minPlayers), info.maxPlayers);
        if (room.slots.slice(players).some((s) => s.kind === 'human')) {
          throw new UserError('Zuerst Mitspieler auf den entfernten Plätzen entfernen.');
        }
        while (room.slots.length > players) room.slots.pop();
        while (room.slots.length < players) {
          const seatNo = room.slots.length;
          room.slots.push({ kind: 'ai', name: aiName(seatNo, 'normal'), aiLevel: 'normal', token: null, conn: null });
        }
        room.mapId = info.id;
        room.fog = msg.fog;
        room.rules = { ...msg.rules };
        this.broadcastLobby(room);
        return;
      }
      case 'start': {
        this.requireHostLobby(room, seat);
        if (room.slots.some((s) => s.kind === 'open')) throw new UserError('Alle Plätze müssen besetzt sein.');
        room.seed = randomInt(1, 2 ** 31 - 1);
        const map = getMap(room.mapId, room.slots.length, room.seed);
        room.state = createGame({
          map,
          seed: room.seed,
          fog: room.fog,
          rules: room.rules,
          players: room.slots.map((s) => ({ name: s.name, kind: s.kind === 'ai' ? 'ai' : 'human', aiLevel: s.aiLevel })),
        });
        this.broadcastGame(room, null, []);
        this.scheduleAi(room);
        return;
      }
      case 'action': {
        if (!room.state) throw new UserError('Das Spiel hat noch nicht begonnen.');
        const before = room.state;
        const result = applyAction(before, seat, msg.action);
        if (!result.ok) throw new UserError(result.error ?? 'Ungültige Aktion.');
        room.state = result.state;
        this.broadcastGame(room, before, result.events);
        this.scheduleAi(room);
        return;
      }
      case 'chat': {
        const from = room.slots[seat]!.name;
        for (const s of room.slots) s.conn?.send({ t: 'chat', from, text: msg.text });
        return;
      }
    }
  }

  private create(conn: Connection, name: string, players: number): void {
    this.detach(conn);
    let code: string;
    do {
      code = Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    } while (this.rooms.has(code));
    const token = newToken();
    const slots: Slot[] = Array.from({ length: players }, (_, seat) =>
      seat === 0
        ? { kind: 'human' as const, name, aiLevel: 'normal' as const, token, conn }
        : { kind: 'ai' as const, name: aiName(seat, 'normal'), aiLevel: 'normal' as const, token: null, conn: null });
    const mapId = players === 2 ? 'twin-reef' : 'four-winds';
    const room: Room = {
      code, hostSeat: 0, mapId, fog: true, rules: { ...DEFAULT_RULES }, seed: 0, slots, state: null, aiTimer: null,
      aiTurn: 0, lastActivity: this.now(),
    };
    this.rooms.set(code, room);
    this.seatOf.set(conn.id, { room, seat: 0 });
    conn.send({ t: 'welcome', code, token, seat: 0 });
    this.broadcastLobby(room);
  }

  private join(conn: Connection, code: string, name: string): void {
    const room = this.rooms.get(code);
    if (!room) throw new UserError('Raum nicht gefunden.');
    if (room.state) throw new UserError('Das Spiel läuft bereits. Nur bisherige Spieler können zurückkehren.');
    const seat = room.slots.findIndex((s) => s.kind === 'open');
    if (seat < 0) throw new UserError('Kein freier Platz. Der Gastgeber muss einen Platz öffnen.');
    this.detach(conn);
    const token = newToken();
    Object.assign(room.slots[seat]!, { kind: 'human', name, token, conn });
    this.seatOf.set(conn.id, { room, seat });
    room.lastActivity = this.now();
    conn.send({ t: 'welcome', code, token, seat });
    this.broadcastLobby(room);
  }

  private resume(conn: Connection, code: string, token: string): void {
    const room = this.rooms.get(code);
    const seat = room ? room.slots.findIndex((s) => s.token !== null && s.token === token) : -1;
    if (!room || seat < 0) throw new UserError('Sitzung nicht mehr gültig.');
    this.detach(conn);
    const slot = room.slots[seat]!;
    if (slot.conn && slot.conn.id !== conn.id) {
      this.seatOf.delete(slot.conn.id);
      slot.conn.send({ t: 'error', message: 'In einem anderen Fenster geöffnet.' });
    }
    slot.conn = conn;
    this.seatOf.set(conn.id, { room, seat });
    room.lastActivity = this.now();
    conn.send({ t: 'welcome', code, token, seat });
    if (room.state) {
      conn.send({ t: 'game', view: viewFor(room.state, seat), events: [], seat, lobby: lobbyInfo(room) });
    }
    this.broadcastLobby(room);
  }

  private detach(conn: Connection): void {
    if (this.seatOf.has(conn.id)) this.disconnect(conn);
  }

  private requireSeat(conn: Connection): { room: Room; seat: number } {
    const entry = this.seatOf.get(conn.id);
    if (!entry) throw new UserError('Du bist in keinem Raum.');
    return entry;
  }

  private requireHostLobby(room: Room, seat: number): void {
    if (seat !== room.hostSeat) throw new UserError('Nur der Gastgeber kann das ändern.');
    if (room.state) throw new UserError('Das Spiel läuft bereits.');
  }

  private broadcastLobby(room: Room): void {
    const lobby = lobbyInfo(room);
    for (const s of room.slots) {
      if (!s.conn) continue;
      s.conn.send({ t: 'lobby', lobby });
    }
  }

  private broadcastGame(room: Room, before: GameState | null, events: GameEvent[]): void {
    const state = room.state!;
    const lobby = lobbyInfo(room);
    room.slots.forEach((s, seat) => {
      if (!s.conn) return;
      const filtered = before ? eventsFor(events, before, state, seat) : events;
      s.conn.send({ t: 'game', view: viewFor(state, seat), events: filtered, seat, lobby });
    });
  }

  private scheduleAi(room: Room): void {
    if (room.aiTimer || !room.state || room.state.winner !== null) return;
    if (aiPlayersToAct(room.state).length === 0) return;
    room.aiTimer = setTimeout(() => {
      room.aiTimer = null;
      if (!this.rooms.has(room.code) || !room.state || room.state.winner !== null) return;
      const actors = aiPlayersToAct(room.state);
      if (actors.length === 0) return;
      const player = actors[room.aiTurn++ % actors.length]!;
      const before = room.state;
      const result = aiStep(before, player);
      room.state = result.state;
      this.broadcastGame(room, before, result.events);
      this.scheduleAi(room);
    }, this.aiDelay);
  }
}

export class UserError extends Error {}

function newToken(): string {
  return randomBytes(18).toString('base64url');
}

function aiName(seat: number, level: AiLevel): string {
  const names = ['Admiral Kessel', 'Kommandantin Vey', 'General Orrin', 'Strategin Lune'];
  const lvl = level === 'easy' ? 'leicht' : level === 'hard' ? 'schwer' : 'normal';
  return `${names[seat % names.length]} (KI, ${lvl})`;
}

function lobbyInfo(room: Room): LobbyInfo {
  return {
    code: room.code,
    hostSeat: room.hostSeat,
    mapId: room.mapId,
    fog: room.fog,
    rules: room.rules,
    seed: room.seed,
    started: room.state !== null,
    slots: room.slots.map((s, seat) => ({
      seat, kind: s.kind, name: s.name, aiLevel: s.aiLevel, connected: s.kind === 'ai' || s.conn !== null,
    })),
  };
}
