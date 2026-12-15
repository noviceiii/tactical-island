import { describe, expect, it } from 'vitest';
import { distance, hexToPixel, neighbours, pixelToHex, ring } from '../src/engine/hex.js';
import { BUILDINGS, MAX_HP, START_ENERGY, UNITS } from '../src/engine/data.js';
import { MAP_LIST, getMap, tileAt } from '../src/engine/maps.js';
import {
  applyAction, createGame, eventsFor, forecastDamage, moveCost, reachable, tileIndex, unitById,
  viewFor, visibility, STARTING_ARMY,
} from '../src/engine/rules.js';
import type { GameMap, GameState } from '../src/engine/types.js';
import { addUnit, emptyGame } from './helpers.js';

function act(state: GameState, player: number, action: Parameters<typeof applyAction>[2]): GameState {
  const r = applyAction(state, player, action);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function landConnected(map: GameMap, a: number, b: number): boolean {
  const def = UNITS.ranger;
  const seen = new Set<number>([a]);
  const queue = [a];
  while (queue.length) {
    const i = queue.shift()!;
    if (i === b) return true;
    for (const n of neighbours({ x: i % map.width, y: Math.floor(i / map.width) })) {
      if (n.x < 0 || n.y < 0 || n.x >= map.width || n.y >= map.height) continue;
      const ni = n.y * map.width + n.x;
      if (seen.has(ni) || moveCost(map.tiles[ni]!, def) === Infinity) continue;
      seen.add(ni);
      queue.push(ni);
    }
  }
  return false;
}

describe('hex', () => {
  it('has six neighbours at distance 1', () => {
    for (const c of [{ x: 4, y: 4 }, { x: 4, y: 5 }]) {
      const ns = neighbours(c);
      expect(ns).toHaveLength(6);
      for (const n of ns) expect(distance(c, n)).toBe(1);
    }
  });
  it('rings contain the expected number of tiles', () => {
    expect(ring({ x: 5, y: 5 }, 0, 2)).toHaveLength(19);
    expect(ring({ x: 5, y: 5 }, 2, 2)).toHaveLength(12);
  });
  it('round-trips pixel coordinates', () => {
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const { px, py } = hexToPixel({ x, y }, 32);
        expect(pixelToHex(px + 3, py - 4, 32)).toEqual({ x, y });
      }
    }
  });
});

describe('maps', () => {
  const variants: Array<{ id: string; players: number; seed: number }> = [];
  for (const m of MAP_LIST) {
    for (let p = m.minPlayers; p <= m.maxPlayers; p++) {
      const seeds = m.id === 'random' ? Array.from({ length: 25 }, (_, i) => i + 1) : [1];
      for (const seed of seeds) variants.push({ id: m.id, players: p, seed });
    }
  }
  it.each(variants)('$id with $players players (seed $seed) is playable', ({ id, players, seed }) => {
    const map = getMap(id, players, seed);
    const game = createGame({
      map, seed, players: Array.from({ length: players }, (_, i) => ({ name: `P${i}`, kind: 'ai' as const })),
    });
    const hqs = game.map.tiles
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => t.building?.type === 'hq' && t.building.owner !== null);
    expect(hqs).toHaveLength(players);
    for (let p = 0; p < players; p++) {
      expect(game.units.filter((u) => u.owner === p)).toHaveLength(STARTING_ARMY.length);
      // Every player owns at least one land factory.
      expect(game.map.tiles.some((t) => t.building?.owner === p && t.building.type === 'factory')).toBe(true);
    }
    // Islands on "Getrennte Ufer" are separated on purpose.
    for (let i = 1; i < hqs.length; i++) expect(landConnected(game.map, hqs[0]!.i, hqs[i]!.i)).toBe(id !== 'split-isles');
    // Shipyards must touch water.
    game.map.tiles.forEach((t, i) => {
      if (t.building?.type !== 'shipyard') return;
      const c = { x: i % game.map.width, y: Math.floor(i / game.map.width) };
      const wet = neighbours(c).some((n) => {
        const nt = tileAt(game.map, n);
        return nt && !nt.building && UNITS.cutter && moveCost(nt, UNITS.cutter) !== Infinity;
      });
      expect(wet).toBe(true);
    });
  });
  it('generator is deterministic', () => {
    expect(getMap('random', 4, 7)).toEqual(getMap('random', 4, 7));
    expect(getMap('random', 2, 7)).not.toEqual(getMap('random', 2, 8));
  });
  it('unused start positions become neutral depots', () => {
    const game = createGame({
      map: getMap('four-winds', 3, 1), seed: 1,
      players: [0, 1, 2].map((i) => ({ name: `P${i}`, kind: 'ai' as const })),
    });
    expect(game.map.tiles.filter((t) => t.building?.type === 'hq')).toHaveLength(3);
    expect(game.map.tiles.some((t) => t.building?.owner === 3)).toBe(false);
  });
});

describe('game setup', () => {
  it('starts in round 1, move phase, with income applied', () => {
    const g = createGame({
      map: getMap('twin-reef', 2, 1), seed: 1,
      players: [{ name: 'A', kind: 'human' }, { name: 'B', kind: 'ai' }],
    });
    expect(g.round).toBe(1);
    expect(g.phase).toBe('move');
    expect(g.current).toBe(0);
    let income = 0;
    for (const t of g.map.tiles) if (t.building?.owner === 0) income += BUILDINGS[t.building.type].income;
    expect(g.players[0]!.energy).toBe(START_ENERGY + income);
    expect(g.players[1]!.energy).toBe(START_ENERGY);
  });
  it('rejects invalid player counts', () => {
    expect(() => createGame({ map: getMap('twin-reef', 2, 1), seed: 1, players: [{ name: 'A', kind: 'human' }] })).toThrow();
    expect(() => createGame({
      map: getMap('twin-reef', 2, 1), seed: 1,
      players: [0, 1, 2].map((i) => ({ name: `P${i}`, kind: 'human' as const })),
    })).toThrow();
  });
});

describe('movement', () => {
  it('respects movement points and terrain costs', () => {
    const g = emptyGame({ rows: ['..........', '.MMMMMMMM.', '..........', '..........', '..........', '..........'] });
    const u = addUnit(g, 'lynx', 0, 4, 3);
    const nodes = reachable(g, u);
    expect(nodes.has(tileIndex(g.map, { x: 4, y: 1 }))).toBe(false); // mountains block tracks
    for (const n of nodes.values()) expect(n.cost).toBeLessThanOrEqual(UNITS.lynx.move);
  });
  it('enemies block, friends can be passed but not occupied', () => {
    const g = emptyGame({ rows: ['wwwwwwwwww', 'w........w', 'wwwwwwwwww', 'wwwwwwwwww', 'wwwwwwwwww', 'wwwwwwwwww'] });
    // Re-add land at HQ positions is unnecessary: buildings sit on water tiles but are walkable.
    const a = addUnit(g, 'ranger', 0, 1, 1);
    addUnit(g, 'ranger', 0, 2, 1);
    addUnit(g, 'ranger', 1, 4, 1);
    const nodes = reachable(g, a);
    expect(nodes.get(tileIndex(g.map, { x: 2, y: 1 }))?.canStop).toBe(false);
    expect(nodes.get(tileIndex(g.map, { x: 3, y: 1 }))?.canStop).toBe(true);
    expect(nodes.has(tileIndex(g.map, { x: 5, y: 1 }))).toBe(false);
    expect(applyAction(g, 0, { type: 'move', unitId: a.id, to: { x: 2, y: 1 } }).ok).toBe(false);
  });
  it('moves a unit once per turn and only in the move phase', () => {
    const g = emptyGame();
    const u = addUnit(g, 'scout', 0, 3, 3);
    const g2 = act(g, 0, { type: 'move', unitId: u.id, to: { x: 5, y: 3 } });
    expect(unitById(g2, u.id)).toMatchObject({ x: 5, y: 3, moved: true });
    expect(applyAction(g2, 0, { type: 'move', unitId: u.id, to: { x: 6, y: 3 } }).ok).toBe(false);
    expect(applyAction(g, 1, { type: 'move', unitId: u.id, to: { x: 5, y: 3 } }).ok).toBe(false);
    const g3 = act(g, 0, { type: 'endPhase' });
    expect(applyAction(g3, 0, { type: 'move', unitId: u.id, to: { x: 5, y: 3 } }).ok).toBe(false);
  });
  it('stops at a hidden enemy (ambush) under fog of war', () => {
    // Single corridor so the planned path is unique.
    const g = emptyGame({ fog: true, rows: ['MMMMMMMMMM', 'MMMMMMMMMM', 'MMMMMMMMMM', '..........', 'MMMMMMMMMM', 'MMMMMMMMMM'] });
    const tank = addUnit(g, 'bastion', 0, 2, 3); // vision 2, move 4
    const hidden = addUnit(g, 'ranger', 1, 5, 3);
    expect(viewFor(g, 0).units.some((u) => u.id === hidden.id)).toBe(false);
    const r = applyAction(g, 0, { type: 'move', unitId: tank.id, to: { x: 6, y: 3 } });
    expect(r.ok).toBe(true);
    const moved = r.events.find((e) => e.type === 'moved');
    expect(moved?.type === 'moved' && moved.ambushed).toBe(true);
    expect(unitById(r.state, tank.id)).toMatchObject({ x: 4, y: 3, moved: true });
  });
});

describe('combat', () => {
  it('applies damage within the forecast and counterattacks', () => {
    const g = emptyGame();
    const a = addUnit(g, 'ranger', 0, 3, 3);
    const d = addUnit(g, 'ranger', 1, 4, 3);
    const forecast = forecastDamage(g, a, d);
    const g2 = act(act(g, 0, { type: 'endPhase' }), 0, { type: 'attack', unitId: a.id, target: { x: 4, y: 3 } });
    const d2 = unitById(g2, d.id)!;
    const dealt = MAX_HP - d2.hp;
    expect(dealt).toBeGreaterThanOrEqual(forecast.min);
    expect(dealt).toBeLessThanOrEqual(forecast.max);
    expect(unitById(g2, a.id)!.hp).toBeLessThan(MAX_HP); // counterattack
    expect(unitById(g2, a.id)!.attacked).toBe(true);
  });
  it('is deterministic for the same seed', () => {
    const run = (): GameState => {
      const g = emptyGame();
      const a = addUnit(g, 'bastion', 0, 3, 3);
      addUnit(g, 'lynx', 1, 4, 3);
      return act(act(g, 0, { type: 'endPhase' }), 0, { type: 'attack', unitId: a.id, target: { x: 4, y: 3 } });
    };
    expect(run().units).toEqual(run().units);
  });
  it('ranged units cannot fire after moving and get no counter', () => {
    const g = emptyGame();
    const m = addUnit(g, 'mortar', 0, 2, 3);
    addUnit(g, 'lynx', 1, 5, 3);
    const moved = act(g, 0, { type: 'move', unitId: m.id, to: { x: 2, y: 2 } });
    const attackPhase = act(moved, 0, { type: 'endPhase' });
    expect(applyAction(attackPhase, 0, { type: 'attack', unitId: m.id, target: { x: 5, y: 3 } }).ok).toBe(false);
    const still = act(g, 0, { type: 'endPhase' });
    const r = act(still, 0, { type: 'attack', unitId: m.id, target: { x: 5, y: 3 } });
    expect(unitById(r, m.id)!.hp).toBe(MAX_HP);
  });
  it('enforces range and target class', () => {
    const g = emptyGame();
    const f = addUnit(g, 'falcon', 0, 3, 3);
    addUnit(g, 'ranger', 1, 4, 3);
    const m = addUnit(g, 'mortar', 0, 6, 1);
    addUnit(g, 'ranger', 1, 7, 1);
    const ap = act(g, 0, { type: 'endPhase' });
    expect(applyAction(ap, 0, { type: 'attack', unitId: f.id, target: { x: 4, y: 3 } }).ok).toBe(false);
    expect(applyAction(ap, 0, { type: 'attack', unitId: m.id, target: { x: 7, y: 1 } }).ok).toBe(false);
  });
  it('destroys units and grants experience', () => {
    const g = emptyGame();
    const a = addUnit(g, 'bastion', 0, 3, 3);
    const d = addUnit(g, 'ranger', 1, 4, 3, { hp: 1 });
    const r = act(act(g, 0, { type: 'endPhase' }), 0, { type: 'attack', unitId: a.id, target: { x: 4, y: 3 } });
    expect(unitById(r, d.id)).toBeUndefined();
    expect(unitById(r, a.id)!.xp).toBe(3);
  });
  it('cover reduces damage', () => {
    const plain = emptyGame();
    const forest = emptyGame({ rows: ['..........', '..........', '..........', '....f.....', '..........', '..........'] });
    const f1 = forecastDamage(plain, addUnit(plain, 'lynx', 0, 3, 3), addUnit(plain, 'ranger', 1, 4, 3));
    const f2 = forecastDamage(forest, addUnit(forest, 'lynx', 0, 3, 3), addUnit(forest, 'ranger', 1, 4, 3));
    expect(f2.expected).toBeLessThan(f1.expected);
  });
});

describe('turns, economy and victory', () => {
  it('cycles players and rounds', () => {
    let g = emptyGame();
    addUnit(g, 'ranger', 0, 3, 3);
    addUnit(g, 'ranger', 1, 6, 3);
    g = act(act(g, 0, { type: 'endPhase' }), 0, { type: 'endPhase' });
    expect(g.current).toBe(1);
    expect(g.round).toBe(1);
    g = act(act(g, 1, { type: 'endPhase' }), 1, { type: 'endPhase' });
    expect(g.current).toBe(0);
    expect(g.round).toBe(2);
  });
  it('produces units at own factories only', () => {
    const g = emptyGame();
    addUnit(g, 'ranger', 1, 6, 3);
    const energy = g.players[0]!.energy;
    const r = act(g, 0, { type: 'produce', at: { x: 1, y: 0 }, unitType: 'lynx' });
    expect(r.players[0]!.energy).toBe(energy - UNITS.lynx.cost);
    const made = r.units.find((u) => u.type === 'lynx')!;
    expect(made).toMatchObject({ owner: 0, moved: true, attacked: true });
    expect(applyAction(r, 0, { type: 'produce', at: { x: 1, y: 0 }, unitType: 'ranger' }).ok).toBe(false); // occupied
    expect(applyAction(g, 0, { type: 'produce', at: { x: 8, y: 5 }, unitType: 'ranger' }).ok).toBe(false); // enemy
    expect(applyAction(g, 0, { type: 'produce', at: { x: 1, y: 0 }, unitType: 'cutter' }).ok).toBe(false); // wrong domain
  });
  it('repairs units on own buildings at turn start', () => {
    let g = emptyGame();
    const u = addUnit(g, 'lynx', 0, 1, 0, { hp: 5 });
    addUnit(g, 'ranger', 1, 6, 3);
    g = act(act(g, 0, { type: 'endPhase' }), 0, { type: 'endPhase' });
    g = act(act(g, 1, { type: 'endPhase' }), 1, { type: 'endPhase' });
    expect(unitById(g, u.id)!.hp).toBe(7);
  });
  it('captures a building after holding it for a turn; HQ capture wins', () => {
    let g = emptyGame();
    const r = addUnit(g, 'ranger', 0, 9, 4);
    addUnit(g, 'ranger', 1, 5, 1);
    g = act(g, 0, { type: 'move', unitId: r.id, to: { x: 9, y: 5 } });
    g = act(act(g, 0, { type: 'endPhase' }), 0, { type: 'endPhase' });
    expect(unitById(g, r.id)!.capturing).toBe(true);
    g = act(act(g, 1, { type: 'endPhase' }), 1, { type: 'endPhase' });
    expect(g.winner).toBe(0);
    expect(g.players[1]!.alive).toBe(false);
  });
  it('captures an enemy factory', () => {
    let g = emptyGame();
    const r = addUnit(g, 'ranger', 0, 8, 4);
    addUnit(g, 'ranger', 1, 5, 1);
    g = act(g, 0, { type: 'move', unitId: r.id, to: { x: 8, y: 5 } }); // enemy factory
    g = act(act(g, 0, { type: 'endPhase' }), 0, { type: 'endPhase' });
    g = act(act(g, 1, { type: 'endPhase' }), 1, { type: 'endPhase' });
    expect(tileAt(g.map, { x: 8, y: 5 })!.building!.owner).toBe(0);
  });
  it('resigning ends a two-player game', () => {
    const g = emptyGame();
    addUnit(g, 'ranger', 0, 3, 3);
    addUnit(g, 'ranger', 1, 6, 3);
    const r = act(g, 1, { type: 'resign' });
    expect(r.winner).toBe(0);
  });
  it('turn limit decides by score', () => {
    let g = emptyGame();
    g.turnLimit = 1;
    addUnit(g, 'bastion', 0, 3, 3);
    addUnit(g, 'ranger', 1, 6, 3);
    g = act(act(g, 0, { type: 'endPhase' }), 0, { type: 'endPhase' });
    g = act(act(g, 1, { type: 'endPhase' }), 1, { type: 'endPhase' });
    expect(g.winner).toBe(0);
  });
  it('rejects actions after the game ended and from the wrong player', () => {
    const g = emptyGame();
    addUnit(g, 'ranger', 0, 3, 3);
    addUnit(g, 'ranger', 1, 6, 3);
    expect(applyAction(g, 1, { type: 'endPhase' }).ok).toBe(false);
    const over = act(g, 1, { type: 'resign' });
    expect(applyAction(over, 0, { type: 'endPhase' }).ok).toBe(false);
  });
});

describe('fog of war', () => {
  it('hides distant enemies and the PRNG state', () => {
    const g = emptyGame({ fog: true });
    addUnit(g, 'ranger', 0, 3, 3);
    const near = addUnit(g, 'ranger', 1, 4, 3);
    const far = addUnit(g, 'ranger', 1, 7, 1);
    const v = viewFor(g, 0);
    expect(v.rng).toBe(0);
    expect(v.units.some((u) => u.id === near.id)).toBe(true);
    expect(v.units.some((u) => u.id === far.id)).toBe(false);
    expect(visibility(g, 0)[tileIndex(g.map, { x: 7, y: 1 })]).toBe(0);
  });
  it('filters enemy movement events to visible tiles', () => {
    let g = emptyGame({ fog: true });
    addUnit(g, 'ranger', 0, 2, 2);
    const e = addUnit(g, 'scout', 1, 9, 1);
    g = act(act(g, 0, { type: 'endPhase' }), 0, { type: 'endPhase' });
    const r = applyAction(g, 1, { type: 'move', unitId: e.id, to: { x: 6, y: 1 } });
    expect(r.ok).toBe(true);
    expect(eventsFor(r.events, g, r.state, 0).some((ev) => ev.type === 'moved')).toBe(false);
    expect(eventsFor(r.events, g, r.state, 1).some((ev) => ev.type === 'moved')).toBe(true);
  });
  it('cannot attack unseen units', () => {
    let g = emptyGame({ fog: true });
    const m = addUnit(g, 'mortar', 0, 2, 3);
    addUnit(g, 'ranger', 1, 5, 3); // distance 3, mortar vision 2
    g = act(g, 0, { type: 'endPhase' });
    expect(applyAction(g, 0, { type: 'attack', unitId: m.id, target: { x: 5, y: 3 } }).ok).toBe(false);
  });
});
