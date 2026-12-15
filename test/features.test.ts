import { describe, expect, it } from 'vitest';
import { aiPlayersToAct, aiStep } from '../src/engine/ai.js';
import { UNITS } from '../src/engine/data.js';
import { getMap } from '../src/engine/maps.js';
import {
  applyAction, canAct, createGame, reachable, readyUnits, tileIndex, unitById, viewFor,
} from '../src/engine/rules.js';
import type { Action, GameEvent, GameState } from '../src/engine/types.js';
import { addUnit, emptyGame } from './helpers.js';

function act(state: GameState, player: number, action: Action): GameState {
  const r = applyAction(state, player, action);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** Ends both phases for the given players in order (sequential mode). */
function passTurns(state: GameState, players: number[]): GameState {
  let g = state;
  for (const p of players) g = act(act(g, p, { type: 'endPhase' }), p, { type: 'endPhase' });
  return g;
}

describe('ammunition', () => {
  it('attacks and counterattacks consume ammo; no ammo means no attack or counter', () => {
    let g = emptyGame();
    const a = addUnit(g, 'ranger', 0, 3, 3, { ammo: 1 });
    const d = addUnit(g, 'ranger', 1, 4, 3, { ammo: 0 });
    g = act(g, 0, { type: 'endPhase' });
    g = act(g, 0, { type: 'attack', unitId: a.id, target: { x: 4, y: 3 } });
    expect(unitById(g, a.id)!.ammo).toBe(0);
    expect(unitById(g, a.id)!.hp).toBe(10); // defender had no ammo to strike back
    expect(unitById(g, d.id)!.ammo).toBe(0);
    g = act(g, 0, { type: 'endPhase' });
    g = passTurns(g, [1]);
    g = act(g, 0, { type: 'endPhase' });
    const r = applyAction(g, 0, { type: 'attack', unitId: a.id, target: { x: 4, y: 3 } });
    expect(r.ok).toBe(false);
    expect(r.error).toBe('err.noAmmo');
  });
  it('infinite ammo never runs out', () => {
    let g = emptyGame({ rules: { infiniteAmmo: true } });
    const a = addUnit(g, 'lynx', 0, 3, 3, { ammo: 0 });
    addUnit(g, 'ranger', 1, 4, 3);
    g = act(g, 0, { type: 'endPhase' });
    g = act(g, 0, { type: 'attack', unitId: a.id, target: { x: 4, y: 3 } });
    expect(unitById(g, a.id)!.attacked).toBe(true);
  });
});

describe('fuel', () => {
  it('moving costs fuel and fuel limits the range', () => {
    let g = emptyGame();
    const s = addUnit(g, 'scout', 0, 2, 3, { fuel: 2 });
    addUnit(g, 'ranger', 1, 8, 1);
    const nodes = reachable(g, s);
    for (const n of nodes.values()) expect(n.cost).toBeLessThanOrEqual(2);
    g = act(g, 0, { type: 'move', unitId: s.id, to: { x: 4, y: 3 } });
    expect(unitById(g, s.id)!.fuel).toBe(0);
    expect(readyUnits(passTurns(g, [0, 1]), 0).some((u) => u.id === s.id)).toBe(false);
  });
  it('aircraft burn fuel each turn and crash when empty', () => {
    let g = emptyGame();
    const heli = addUnit(g, 'dragonfly', 0, 4, 3, { fuel: UNITS.dragonfly.fuelUpkeep });
    addUnit(g, 'ranger', 0, 3, 1);
    addUnit(g, 'ranger', 1, 8, 1);
    g = passTurns(g, [0, 1]);
    expect(unitById(g, heli.id)).toBeUndefined();
  });
  it('infinite fuel ignores fuel entirely', () => {
    let g = emptyGame({ rules: { infiniteFuel: true } });
    const heli = addUnit(g, 'dragonfly', 0, 4, 3, { fuel: 0 });
    addUnit(g, 'ranger', 1, 8, 1);
    expect(reachable(g, heli).size).toBeGreaterThan(1);
    g = passTurns(g, [0, 1]);
    expect(unitById(g, heli.id)).toBeDefined();
  });
});

describe('resupply', () => {
  it('own buildings and supply vehicles refill ammo and fuel', () => {
    let g = emptyGame();
    const onFactory = addUnit(g, 'lynx', 0, 1, 0, { ammo: 1, fuel: 3 });
    addUnit(g, 'supply', 0, 4, 3);
    const nextToTruck = addUnit(g, 'bastion', 0, 5, 3, { ammo: 0, fuel: 1 });
    const alone = addUnit(g, 'mortar', 0, 3, 5, { ammo: 0 });
    addUnit(g, 'ranger', 1, 8, 1);
    g = passTurns(g, [0, 1]);
    expect(unitById(g, onFactory.id)).toMatchObject({ ammo: UNITS.lynx.ammo, fuel: UNITS.lynx.fuel });
    expect(unitById(g, nextToTruck.id)).toMatchObject({ ammo: UNITS.bastion.ammo, fuel: UNITS.bastion.fuel });
    expect(unitById(g, alone.id)!.ammo).toBe(0);
  });
});

describe('transport', () => {
  const coast = ['..~~~~~~..', '..~~~~~~..', '..~~~~~~..', '..~~~~~~..', '..~~~~~~..', '..~~~~~~..'];
  it('loads by moving onto a ferry, carries and unloads on the far shore', () => {
    let g = emptyGame({ rows: coast });
    const ferry = addUnit(g, 'ferry', 0, 2, 3);
    const tank = addUnit(g, 'lynx', 0, 1, 3);
    addUnit(g, 'ranger', 1, 9, 0);
    const nodes = reachable(g, tank);
    expect(nodes.get(tileIndex(g.map, { x: 2, y: 3 }))).toMatchObject({ load: true, canStop: true });
    g = act(g, 0, { type: 'move', unitId: tank.id, to: { x: 2, y: 3 } });
    expect(g.units.some((u) => u.id === tank.id)).toBe(false);
    expect(unitById(g, ferry.id)!.cargo!.map((c) => c.id)).toEqual([tank.id]);
    // Loaded this turn: cannot unload yet.
    expect(applyAction(g, 0, { type: 'unload', transportId: ferry.id, unitId: tank.id, to: { x: 1, y: 3 } }).ok).toBe(false);
    g = act(g, 0, { type: 'move', unitId: ferry.id, to: { x: 7, y: 3 } });
    expect(unitById(g, tank.id)).toMatchObject({ x: 7, y: 3 });
    g = passTurns(g, [0, 1]);
    // Water is not a valid drop point, the shore is.
    expect(applyAction(g, 0, { type: 'unload', transportId: ferry.id, unitId: tank.id, to: { x: 6, y: 3 } }).ok).toBe(false);
    g = act(g, 0, { type: 'unload', transportId: ferry.id, unitId: tank.id, to: { x: 8, y: 3 } });
    expect(g.units.find((u) => u.id === tank.id)).toMatchObject({ x: 8, y: 3, moved: true, attacked: false });
  });
  it('hides enemy cargo and loses cargo with the transport', () => {
    let g = emptyGame({ rows: coast });
    const ferry = addUnit(g, 'ferry', 1, 3, 3);
    ferry.cargo = [{ ...addUnit(g, 'ranger', 1, 3, 3) }];
    g.units = g.units.filter((u) => u.id !== ferry.cargo![0]!.id);
    const frigate = addUnit(g, 'frigate', 0, 5, 3);
    addUnit(g, 'ranger', 1, 9, 0);
    expect(viewFor(g, 0).units.find((u) => u.id === ferry.id)!.cargo).toEqual([]);
    expect(viewFor(g, 1).units.find((u) => u.id === ferry.id)!.cargo).toHaveLength(1);
    ferry.hp = 1;
    g = act(g, 0, { type: 'endPhase' });
    g = act(g, 0, { type: 'attack', unitId: frigate.id, target: { x: 3, y: 3 } });
    expect(unitById(g, ferry.id)).toBeUndefined();
    expect(g.units.some((u) => u.owner === 1 && u.type === 'ranger' && u.x === 3)).toBe(false);
  });
  it('a helicopter only takes foot and wheel units', () => {
    const g = emptyGame();
    addUnit(g, 'crane', 0, 4, 3);
    const tank = addUnit(g, 'lynx', 0, 3, 3);
    const ranger = addUnit(g, 'ranger', 0, 5, 3);
    expect(reachable(g, tank).get(tileIndex(g.map, { x: 4, y: 3 }))?.load).toBeUndefined();
    expect(reachable(g, ranger).get(tileIndex(g.map, { x: 4, y: 3 }))?.load).toBe(true);
  });
});

describe('simultaneous mode', () => {
  it('lets all players act in the same phase and advances when everyone is ready', () => {
    let g = emptyGame({ rules: { turnMode: 'simultaneous' } });
    const a = addUnit(g, 'scout', 0, 2, 2);
    const b = addUnit(g, 'scout', 1, 7, 3);
    expect(canAct(g, 0) && canAct(g, 1)).toBe(true);
    g = act(g, 1, { type: 'move', unitId: b.id, to: { x: 6, y: 3 } });
    g = act(g, 0, { type: 'move', unitId: a.id, to: { x: 4, y: 3 } });
    g = act(g, 0, { type: 'endPhase' });
    expect(canAct(g, 0)).toBe(false);
    expect(applyAction(g, 0, { type: 'endPhase' }).ok).toBe(false);
    expect(g.phase).toBe('move');
    g = act(g, 1, { type: 'endPhase' });
    expect(g.phase).toBe('attack');
    expect(canAct(g, 0) && canAct(g, 1)).toBe(true);
    g = act(act(g, 0, { type: 'endPhase' }), 1, { type: 'endPhase' });
    expect(g.round).toBe(2);
    expect(g.phase).toBe('move');
    expect(unitById(g, a.id)!.moved).toBe(false);
  });
  it('AI-only simultaneous games run to completion', () => {
    let g = createGame({
      map: getMap('four-winds', 4, 2), seed: 2, fog: true, turnLimit: 12,
      rules: { turnMode: 'simultaneous' },
      players: [0, 1, 2, 3].map((i) => ({ name: `AI${i}`, kind: 'ai' as const, aiLevel: 'normal' as const })),
    });
    let steps = 0;
    while (g.winner === null && steps < 20000) {
      const actors = aiPlayersToAct(g);
      expect(actors.length).toBeGreaterThan(0);
      g = aiStep(g, actors[steps % actors.length]).state;
      steps++;
    }
    expect(g.winner).not.toBeNull();
  }, 120_000);
});

describe('AI logistics', () => {
  it('ferries troops across on "Getrennte Ufer"', () => {
    let g = createGame({
      map: getMap('split-isles', 2, 1), seed: 3, fog: false, turnLimit: 30,
      players: [{ name: 'A', kind: 'ai', aiLevel: 'hard' }, { name: 'B', kind: 'ai', aiLevel: 'normal' }],
    });
    const seen: GameEvent['type'][] = [];
    let steps = 0;
    while (g.winner === null && steps < 15000) {
      const r = aiStep(g);
      for (const e of r.events) seen.push(e.type);
      g = r.state;
      steps++;
    }
    expect(seen).toContain('unloaded');
  }, 120_000);
  it('builds supply vehicles when supplies are finite', () => {
    let g = createGame({
      map: getMap('twin-reef', 2, 1), seed: 4, fog: false, turnLimit: 15,
      players: [{ name: 'A', kind: 'ai', aiLevel: 'hard' }, { name: 'B', kind: 'ai', aiLevel: 'hard' }],
    });
    let built = false;
    for (let i = 0; i < 8000 && g.winner === null && !built; i++) {
      const r = aiStep(g);
      built = r.events.some((e) => e.type === 'produced' && e.unitType === 'supply');
      g = r.state;
    }
    expect(built).toBe(true);
  }, 120_000);
});

describe('campaign', () => {
  it('every mission starts a valid game', async () => {
    const { MISSIONS, isUnlocked, nextMissionIndex } = await import('../src/engine/campaign.js');
    for (const m of MISSIONS) {
      const g = createGame({
        map: getMap(m.mapId, m.opponents.length + 1, m.seed), seed: m.seed, fog: m.fog, turnLimit: m.turnLimit, rules: m.rules,
        players: [
          { name: 'Du', kind: 'human', startEnergy: m.playerEnergy },
          ...m.opponents.map((o, i) => ({ name: `AI ${i}`, kind: 'ai' as const, aiLevel: o.aiLevel, startEnergy: o.startEnergy })),
        ],
      });
      expect(g.players).toHaveLength(m.opponents.length + 1);
    }
    expect(isUnlocked(0, new Set())).toBe(true);
    expect(isUnlocked(1, new Set())).toBe(false);
    expect(nextMissionIndex(new Set(['m1', 'm2']))).toBe(2);
  });
});
