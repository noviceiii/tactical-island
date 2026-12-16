import { describe, expect, it } from 'vitest';
import { UNITS } from '../src/engine/data.js';
import { applyAction, forecastDamage, ironMike, unitById } from '../src/engine/rules.js';
import type { Action, GameState } from '../src/engine/types.js';
import { addUnit, emptyGame } from './helpers.js';

function act(state: GameState, player: number, action: Action): GameState {
  const r = applyAction(state, player, action);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** Player 0 is called "IronMike" (case and spaces do not matter). */
function mikeGame(): GameState {
  const g = emptyGame();
  g.players[0]!.name = '  IronMike ';
  return g;
}

describe('cheat "ironmike"', () => {
  it('is bound to the player name only', () => {
    const g = mikeGame();
    expect(ironMike(g, 0)).toBe(true);
    expect(ironMike(g, 1)).toBe(false);
    expect(ironMike(emptyGame(), 0)).toBe(false);
  });

  it('own units take no damage, neither in attacks nor in counterattacks', () => {
    let g = mikeGame();
    const mine = addUnit(g, 'ranger', 0, 3, 3);
    const enemy = addUnit(g, 'bastion', 1, 4, 3);
    expect(forecastDamage(g, enemy, mine)).toEqual({ min: 0, max: 0, expected: 0 });
    // Our attack: the enemy strikes back for nothing.
    g = act(g, 0, { type: 'endPhase' });
    g = act(g, 0, { type: 'attack', unitId: mine.id, target: { x: 4, y: 3 } });
    expect(unitById(g, mine.id)!.hp).toBe(10);
    g = act(act(g, 0, { type: 'endPhase' }), 1, { type: 'endPhase' });
    // Enemy attack: no damage either.
    g = act(g, 1, { type: 'attack', unitId: enemy.id, target: { x: 3, y: 3 } });
    expect(unitById(g, mine.id)!.hp).toBe(10);
    expect(unitById(g, enemy.id)!.hp).toBeLessThan(10);
  });

  it('ammunition and fuel never go down', () => {
    let g = mikeGame();
    const tank = addUnit(g, 'lynx', 0, 2, 3);
    addUnit(g, 'ranger', 1, 6, 3);
    const { ammo, fuel } = unitById(g, tank.id)!;
    g = act(g, 0, { type: 'move', unitId: tank.id, to: { x: 5, y: 3 } });
    g = act(g, 0, { type: 'endPhase' });
    g = act(g, 0, { type: 'attack', unitId: tank.id, target: { x: 6, y: 3 } });
    expect(unitById(g, tank.id)!.ammo).toBe(ammo);
    expect(unitById(g, tank.id)!.fuel).toBe(fuel);
  });

  it('aircraft burn no fuel per turn', () => {
    let g = mikeGame();
    const jet = addUnit(g, 'falcon', 0, 4, 4);
    addUnit(g, 'ranger', 1, 8, 1);
    const fuel = unitById(g, jet.id)!.fuel;
    for (let i = 0; i < 2; i++) {
      for (const p of [0, 1]) g = act(act(g, p, { type: 'endPhase' }), p, { type: 'endPhase' });
    }
    expect(unitById(g, jet.id)!.fuel).toBe(fuel);
  });

  it('building costs no energy', () => {
    const g = mikeGame();
    addUnit(g, 'ranger', 1, 8, 1);
    const before = g.players[0]!.energy;
    const after = act(g, 0, { type: 'produce', at: { x: 1, y: 0 }, unitType: 'ranger' });
    expect(after.players[0]!.energy).toBe(before);
    expect(after.units.some((u) => u.owner === 0 && u.type === 'ranger')).toBe(true);
    expect(UNITS.ranger.cost).toBeGreaterThan(0);
  });

  it('other players play by the normal rules', () => {
    let g = mikeGame();
    const enemy = addUnit(g, 'lynx', 1, 4, 3);
    addUnit(g, 'ranger', 0, 3, 3);
    const ammo = unitById(g, enemy.id)!.ammo;
    g = act(act(g, 0, { type: 'endPhase' }), 0, { type: 'endPhase' });
    g = act(g, 1, { type: 'endPhase' });
    g = act(g, 1, { type: 'attack', unitId: enemy.id, target: { x: 3, y: 3 } });
    expect(unitById(g, enemy.id)!.ammo).toBe(ammo - 1);
  });
});
