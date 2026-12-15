import { describe, expect, it } from 'vitest';
import { aiStep, chooseAction } from '../src/engine/ai.js';
import { getMap } from '../src/engine/maps.js';
import { applyAction, createGame, viewFor } from '../src/engine/rules.js';
import type { AiLevel, GameState } from '../src/engine/types.js';
import { addUnit, emptyGame } from './helpers.js';

function playOut(state: GameState, maxActions: number): { state: GameState; actions: number; illegal: number; slowest: number } {
  let s = state;
  let actions = 0;
  let illegal = 0;
  let slowest = 0;
  while (s.winner === null && actions < maxActions) {
    const p = s.current;
    const view = viewFor(s, p);
    const t0 = performance.now();
    const action = chooseAction(view, p, s.players[p]!.aiLevel, s.rng);
    slowest = Math.max(slowest, performance.now() - t0);
    const r = applyAction(s, p, action);
    if (!r.ok) {
      illegal++;
      s = aiStep(s).state;
    } else s = r.state;
    actions++;
  }
  return { state: s, actions, illegal, slowest };
}

describe('AI', () => {
  it('attacks a weak adjacent enemy', () => {
    let g = emptyGame();
    const a = addUnit(g, 'lynx', 0, 3, 3);
    addUnit(g, 'ranger', 1, 4, 3, { hp: 2 });
    g = applyAction(g, 0, { type: 'endPhase' }).state;
    const action = chooseAction(viewFor(g, 0), 0, 'hard', 1);
    expect(action).toEqual({ type: 'attack', unitId: a.id, target: { x: 4, y: 3 } });
  });
  it('moves a ranger onto a capturable building', () => {
    const g = emptyGame();
    const r = addUnit(g, 'ranger', 0, 6, 5);
    addUnit(g, 'ranger', 1, 0, 5);
    const action = chooseAction(viewFor(g, 0), 0, 'hard', 1);
    expect(action.type).toBe('move');
    if (action.type === 'move') {
      expect(action.unitId).toBe(r.id);
      expect([{ x: 8, y: 5 }, { x: 9, y: 5 }]).toContainEqual(action.to);
    }
  });
  it('produces units when it has energy and free factories', () => {
    const g = emptyGame();
    addUnit(g, 'ranger', 1, 6, 3);
    const action = chooseAction(viewFor(g, 0), 0, 'hard', 1);
    expect(action.type).toBe('produce');
  });
  it('ends the phase when nothing is left to do', () => {
    let g = emptyGame();
    addUnit(g, 'ranger', 1, 8, 3);
    g = applyAction(g, 0, { type: 'endPhase' }).state;
    expect(chooseAction(viewFor(g, 0), 0, 'normal', 1)).toEqual({ type: 'endPhase' });
  });

  const matchups: Array<{ map: string; players: number; levels: AiLevel[] }> = [
    { map: 'twin-reef', players: 2, levels: ['hard', 'easy'] },
    { map: 'four-winds', players: 4, levels: ['normal', 'hard', 'easy', 'normal'] },
    { map: 'random', players: 3, levels: ['hard', 'normal', 'normal'] },
  ];
  it.each(matchups)('plays $map with $players AIs legally and quickly', ({ map, players, levels }) => {
    const state = createGame({
      map: getMap(map, players, 5), seed: 5, fog: true, turnLimit: 25,
      players: levels.map((aiLevel, i) => ({ name: `AI${i}`, kind: 'ai' as const, aiLevel })),
    });
    const result = playOut(state, 6000);
    expect(result.illegal).toBe(0);
    expect(result.slowest).toBeLessThan(1000);
    // The game ends by victory or the turn limit.
    expect(result.state.winner).not.toBeNull();
  }, 120_000);
  it('hard AI beats easy AI on Zwillingsriff', () => {
    const state = createGame({
      map: getMap('twin-reef', 2, 1), seed: 11, fog: true, turnLimit: 40,
      players: [
        { name: 'Hard', kind: 'ai', aiLevel: 'hard' },
        { name: 'Easy', kind: 'ai', aiLevel: 'easy' },
      ],
    });
    expect(playOut(state, 8000).state.winner).toBe(0);
  }, 120_000);
});
