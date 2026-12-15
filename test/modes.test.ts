import { describe, expect, it } from 'vitest';
import { aiStep } from '../src/engine/ai.js';
import { getMap } from '../src/engine/maps.js';
import {
  allied, applyAction, attackTargets, createGame, reachable, tileIndex, unitById, viewFor,
} from '../src/engine/rules.js';
import type { Action, GameEvent, GameRules, GameState } from '../src/engine/types.js';
import { addUnit, emptyGame } from './helpers.js';

function act(state: GameState, player: number, action: Action): { state: GameState; events: GameEvent[] } {
  const r = applyAction(state, player, action);
  if (!r.ok) throw new Error(r.error);
  return { state: r.state, events: r.events };
}

function fourPlayers(rules: Partial<GameRules>, kind: 'human' | 'ai' = 'human', fog = false): GameState {
  return createGame({
    map: getMap('four-winds', 4, 1), seed: 5, fog, turnLimit: 40, rules,
    players: [0, 1, 2, 3].map((i) => ({ name: `P${i}`, kind, aiLevel: 'normal' as const })),
  });
}

function runAi(g: GameState, maxSteps: number): { state: GameState; events: GameEvent[] } {
  const events: GameEvent[] = [];
  for (let i = 0; i < maxSteps && g.winner === null; i++) {
    const r = aiStep(g);
    events.push(...r.events);
    g = r.state;
  }
  return { state: g, events };
}

describe('teams', () => {
  it('pairs seats 1+2 against 3+4 and keeps free-for-all with two players', () => {
    expect(fourPlayers({ alliance: 'teams' }).players.map((p) => p.team)).toEqual([0, 0, 1, 1]);
    expect(fourPlayers({ alliance: 'ffa' }).players.map((p) => p.team)).toEqual([0, 1, 2, 3]);
    expect(emptyGame({ rules: { alliance: 'teams' } }).players.map((p) => p.team)).toEqual([0, 1]);
  });

  it('allies cannot attack each other but may pass through each other', () => {
    const g = fourPlayers({ alliance: 'teams' });
    g.units = [];
    const a = addUnit(g, 'lynx', 0, 5, 5);
    addUnit(g, 'ranger', 1, 6, 5);
    addUnit(g, 'ranger', 2, 4, 5);
    expect(attackTargets(g, a).map((u) => u.owner)).toEqual([2]);
    const nodes = reachable(g, a);
    expect(nodes.get(tileIndex(g.map, { x: 6, y: 5 }))?.canStop).toBe(false);
    expect(nodes.has(tileIndex(g.map, { x: 7, y: 5 }))).toBe(true);
  });

  it('shares vision inside the team', () => {
    const g = fourPlayers({ alliance: 'teams' }, 'human', true);
    const allyUnits = g.units.filter((u) => u.owner === 1).map((u) => u.id);
    const enemyUnits = g.units.filter((u) => u.owner === 2).map((u) => u.id);
    const view = viewFor(g, 0);
    expect(allyUnits.every((id) => view.units.some((u) => u.id === id))).toBe(true);
    expect(enemyUnits.some((id) => view.units.some((u) => u.id === id))).toBe(false);
  });

  it('ends the game when only one team is left', () => {
    let g = fourPlayers({ alliance: 'teams' });
    g = act(g, 2, { type: 'resign' }).state;
    expect(g.winner).toBeNull();
    const r = act(g, 3, { type: 'resign' });
    expect(r.state.winner).not.toBeNull();
    expect(allied(r.state, r.state.winner, 0)).toBe(true);
    expect(r.events.some((e) => e.type === 'gameOver')).toBe(true);
  });

  it('AI teams never attack allies and finish a game', () => {
    let g = fourPlayers({ alliance: 'teams' }, 'ai');
    let allyHits = 0;
    for (let i = 0; i < 30000 && g.winner === null; i++) {
      const before = g;
      const r = aiStep(g);
      for (const e of r.events) {
        if (e.type !== 'attacked') continue;
        const a = unitById(before, e.attackerId)!;
        const d = unitById(before, e.defenderId)!;
        if (allied(before, a.owner, d.owner)) allyHits++;
      }
      g = r.state;
    }
    expect(allyHits).toBe(0);
    expect(g.winner).not.toBeNull();
  }, 180_000);
});

describe('capture the flag', () => {
  it('places one flag per HQ and protects HQs from capture', () => {
    let g = emptyGame({ rules: { objective: 'flag' } });
    expect(g.flags.map((f) => f.owner).sort()).toEqual([0, 1]);
    const r = addUnit(g, 'ranger', 0, 8, 5);
    const moved = act(g, 0, { type: 'move', unitId: r.id, to: { x: 9, y: 5 } });
    expect(moved.events.some((e) => e.type === 'flagTaken' && e.owner === 1)).toBe(true);
    g = act(act(moved.state, 0, { type: 'endPhase' }).state, 0, { type: 'endPhase' }).state;
    expect(unitById(g, r.id)!.capturing).toBe(false);
    expect(g.flags.find((f) => f.owner === 1)!.carrier).toBe(r.id);
  });

  it('returns the flag home when the carrier is destroyed', () => {
    let g = emptyGame({ rules: { objective: 'flag' } });
    const r = addUnit(g, 'ranger', 0, 8, 5);
    g = act(g, 0, { type: 'move', unitId: r.id, to: { x: 9, y: 5 } }).state;
    g = act(act(g, 0, { type: 'endPhase' }).state, 0, { type: 'endPhase' }).state;
    unitById(g, r.id)!.hp = 1;
    addUnit(g, 'lynx', 1, 9, 4);
    const lynx = g.units[g.units.length - 1]!;
    g = act(g, 1, { type: 'endPhase' }).state;
    const hit = act(g, 1, { type: 'attack', unitId: lynx.id, target: { x: 9, y: 5 } });
    expect(hit.events.some((e) => e.type === 'flagReturned' && e.owner === 1)).toBe(true);
    expect(hit.state.flags.find((f) => f.owner === 1)!.carrier).toBeNull();
  });

  it('wins by carrying the enemy flag to the own HQ', () => {
    const g = emptyGame({ rules: { objective: 'flag' } });
    const r = addUnit(g, 'ranger', 0, 0, 1);
    addUnit(g, 'ranger', 1, 5, 3);
    g.flags.find((f) => f.owner === 1)!.carrier = r.id;
    const res = act(g, 0, { type: 'move', unitId: r.id, to: { x: 0, y: 0 } });
    expect(res.events.some((e) => e.type === 'flagCaptured' && e.owner === 1 && e.by === 0)).toBe(true);
    expect(res.state.winner).toBe(0);
  });

  it('AI goes for the flag', () => {
    const g = createGame({
      map: getMap('four-winds', 2, 1), seed: 7, fog: false, turnLimit: 40, rules: { objective: 'flag' },
      players: [{ name: 'A', kind: 'ai', aiLevel: 'hard' }, { name: 'B', kind: 'ai', aiLevel: 'normal' }],
    });
    const { events } = runAi(g, 30000);
    expect(events.some((e) => e.type === 'flagTaken')).toBe(true);
  }, 180_000);
});
