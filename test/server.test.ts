import { afterEach, describe, expect, it } from 'vitest';
import { RoomManager, type Connection } from '../src/server/rooms.js';
import { parseClientMessage, type ClientMessage, type ServerMessage } from '../src/shared/protocol.js';

class FakeConn implements Connection {
  static next = 1;
  readonly id = FakeConn.next++;
  readonly inbox: ServerMessage[] = [];
  send(msg: ServerMessage): void {
    this.inbox.push(msg);
  }
  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    for (let i = this.inbox.length - 1; i >= 0; i--) {
      const m = this.inbox[i]!;
      if (m.t === t) return m as Extract<ServerMessage, { t: T }>;
    }
    return undefined;
  }
}

const tick = (ms = 5): Promise<void> => new Promise((r) => setTimeout(r, ms));

let manager: RoomManager;
afterEach(() => manager?.dispose());

function setupTwoHumans(): { host: FakeConn; guest: FakeConn; code: string } {
  manager = new RoomManager({ aiDelay: 0 });
  const host = new FakeConn();
  manager.handle(host, { t: 'create', name: 'Host', players: 2 });
  const code = host.last('welcome')!.code;
  manager.handle(host, { t: 'setSlot', seat: 1, kind: 'open', aiLevel: 'normal' });
  const guest = new FakeConn();
  manager.handle(guest, { t: 'join', code, name: 'Gast' });
  return { host, guest, code };
}

describe('protocol validation', () => {
  it('accepts valid and rejects malformed messages', () => {
    expect(parseClientMessage('{"t":"setOptions","mapId":"x","fog":true,"players":2,"rules":{"turnMode":"now","infiniteAmmo":true,"infiniteFuel":true}}')).toBeNull();
    expect(parseClientMessage('{"t":"create","name":"Ada","players":3}')).toEqual({ t: 'create', name: 'Ada', players: 3 });
    expect(parseClientMessage('{"t":"create","name":"Ada","players":9}')).toBeNull();
    expect(parseClientMessage('not json')).toBeNull();
    expect(parseClientMessage('{"t":"action","action":{"type":"move","unitId":1,"to":{"x":-1,"y":0}}}')).toBeNull();
    expect(parseClientMessage('{"t":"action","action":{"type":"produce","at":{"x":1,"y":1},"unitType":"nuke"}}')).toBeNull();
    expect(parseClientMessage('{"t":"join","code":"abc","name":"\\u0000Eve  "}')).toEqual({ t: 'join', code: 'ABC', name: 'Eve' });
    expect(parseClientMessage('x'.repeat(10_000))).toBeNull();
  });
});

describe('rooms', () => {
  it('creates a room with AI opponents by default', () => {
    manager = new RoomManager({ aiDelay: 0 });
    const host = new FakeConn();
    manager.handle(host, { t: 'create', name: 'Host', players: 4 });
    const lobby = host.last('lobby')!.lobby;
    expect(lobby.slots.map((s) => s.kind)).toEqual(['human', 'ai', 'ai', 'ai']);
    expect(lobby.code).toMatch(/^[A-Z2-9]{6}$/);
  });

  it('lets a second human join an open seat and only the host configure', () => {
    const { host, guest } = setupTwoHumans();
    expect(guest.last('welcome')!.seat).toBe(1);
    expect(host.last('lobby')!.lobby.slots[1]).toMatchObject({ kind: 'human', name: 'Gast', connected: true });
    manager.handle(guest, { t: 'start' });
    expect(guest.last('error')!.message).toBe('err.hostOnly');
  });

  it('refuses to start with open seats and rejects unknown rooms', () => {
    manager = new RoomManager({ aiDelay: 0 });
    const host = new FakeConn();
    manager.handle(host, { t: 'create', name: 'Host', players: 2 });
    manager.handle(host, { t: 'setSlot', seat: 1, kind: 'open', aiLevel: 'easy' });
    manager.handle(host, { t: 'start' });
    expect(host.last('error')!.message).toBe('err.seatsOpen');
    const other = new FakeConn();
    manager.handle(other, { t: 'join', code: 'ZZZZZZ', name: 'X' });
    expect(other.last('error')!.message).toBe('err.roomNotFound');
  });

  it('runs a game: validates turns and sends each seat its own view', () => {
    const { host, guest, code } = setupTwoHumans();
    manager.handle(host, { t: 'start' });
    const hostGame = host.last('game')!;
    const guestGame = guest.last('game')!;
    expect(hostGame.seat).toBe(0);
    expect(guestGame.seat).toBe(1);
    expect(hostGame.view.rng).toBe(0);
    const truth = manager.getState(code)!;
    // Fog: the views are subsets of the real unit list.
    expect(hostGame.view.units.length).toBeLessThan(truth.units.length);
    manager.handle(guest, { t: 'action', action: { type: 'endPhase' } });
    expect(guest.last('error')!.message).toBe('err.notYourTurn');
    manager.handle(host, { t: 'action', action: { type: 'endPhase' } });
    manager.handle(host, { t: 'action', action: { type: 'endPhase' } });
    expect(manager.getState(code)!.current).toBe(1);
    expect(guest.last('game')!.view.current).toBe(1);
  });

  it('plays AI turns automatically until a human is to move', async () => {
    manager = new RoomManager({ aiDelay: 0 });
    const host = new FakeConn();
    manager.handle(host, { t: 'create', name: 'Host', players: 3 });
    manager.handle(host, { t: 'setOptions', mapId: 'random', fog: true, players: 3, rules: { turnMode: 'sequential', infiniteAmmo: false, infiniteFuel: false, alliance: 'ffa', objective: 'hq' } });
    manager.handle(host, { t: 'start' });
    const code = host.last('welcome')!.code;
    manager.handle(host, { t: 'action', action: { type: 'endPhase' } });
    manager.handle(host, { t: 'action', action: { type: 'endPhase' } });
    for (let i = 0; i < 400 && manager.getState(code)!.current !== 0; i++) await tick(1);
    const s = manager.getState(code)!;
    expect(s.current).toBe(0);
    expect(s.round).toBe(2);
  });

  it('supports simultaneous mode with AI acting alongside the human', async () => {
    manager = new RoomManager({ aiDelay: 0 });
    const host = new FakeConn();
    manager.handle(host, { t: 'create', name: 'Host', players: 2 });
    manager.handle(host, { t: 'setOptions', mapId: 'twin-reef', fog: true, players: 2, rules: { turnMode: 'simultaneous', infiniteAmmo: true, infiniteFuel: true, alliance: 'ffa', objective: 'hq' } });
    expect(host.last('lobby')!.lobby.rules).toEqual({ turnMode: 'simultaneous', infiniteAmmo: true, infiniteFuel: true, alliance: 'ffa', objective: 'hq' });
    manager.handle(host, { t: 'start' });
    const code = host.last('welcome')!.code;
    for (let i = 0; i < 400 && !manager.getState(code)!.players[1]!.ready; i++) await tick(1);
    const s = manager.getState(code)!;
    expect(s.players[1]!.ready).toBe(true);
    expect(s.phase).toBe('move');
    manager.handle(host, { t: 'action', action: { type: 'endPhase' } });
    expect(manager.getState(code)!.phase).toBe('attack');
  });

  it('lets a player resume with the token after disconnecting', () => {
    const { host, guest, code } = setupTwoHumans();
    manager.handle(host, { t: 'start' });
    const token = guest.last('welcome')!.token;
    manager.disconnect(guest);
    expect(host.last('lobby')!.lobby.slots[1]!.connected).toBe(false);
    const again = new FakeConn();
    manager.handle(again, { t: 'resume', code, token });
    expect(again.last('welcome')!.seat).toBe(1);
    expect(again.last('game')!.seat).toBe(1);
    const thief = new FakeConn();
    manager.handle(thief, { t: 'resume', code, token: 'wrong' });
    expect(thief.last('error')).toBeDefined();
  });

  it('removes idle rooms', () => {
    let now = 0;
    manager = new RoomManager({ aiDelay: 0, idleTimeout: 1000, now: () => now });
    const host = new FakeConn();
    manager.handle(host, { t: 'create', name: 'Host', players: 2 });
    manager.disconnect(host);
    now = 500;
    manager.sweep();
    expect(manager.roomCount).toBe(1);
    now = 2000;
    manager.sweep();
    expect(manager.roomCount).toBe(0);
  });

  it('relays chat to everyone in the room', () => {
    const { host, guest } = setupTwoHumans();
    manager.handle(guest, { t: 'chat', text: 'Hallo' } satisfies ClientMessage);
    expect(host.last('chat')).toEqual({ t: 'chat', from: 'Gast', text: 'Hallo' });
  });
});
