// Heuristic computer opponent. It only ever sees the player's view (fog of war is
// respected) and returns one action at a time; callers apply it and ask again.

import { BLOCKED, BUILDINGS, MAX_HP, UNITS, type MoveType, type UnitDef, type UnitType } from './data.js';
import { distance, neighbours, type Coord } from './hex.js';
import { inBounds, tileAt } from './maps.js';
import { Rng } from './rng.js';
import {
  applyAction, attackTargets, canCounter, viewFor, coverAt, forecastDamage, indexToCoord, moveCost, reachable, tileIndex, unitAt,
} from './rules.js';
import type { Action, ActionResult, AiLevel, GameState, Unit } from './types.js';

interface LevelProfile {
  noise: number;
  dangerWeight: number;
  /** Probability to skip a production opportunity. */
  idleProduction: number;
  minAttackValue: number;
}

const PROFILES: Record<AiLevel, LevelProfile> = {
  easy: { noise: 160, dangerWeight: 0.1, idleProduction: 0.45, minAttackValue: -40 },
  normal: { noise: 25, dangerWeight: 0.45, idleProduction: 0.1, minAttackValue: -5 },
  hard: { noise: 0, dangerWeight: 0.7, idleProduction: 0, minAttackValue: 5 },
};

const STEP_WEIGHT = 18;

interface Ctx {
  view: GameState;
  player: number;
  profile: LevelProfile;
  rng: Rng;
  enemies: Unit[];
  fields: Map<string, Float64Array>;
}

function unitValue(u: Unit): number {
  return (UNITS[u.type].cost * u.hp) / MAX_HP;
}

/** Multi-source Dijkstra distance field for a move type (units ignored). */
function distanceField(view: GameState, moveType: MoveType, sources: Coord[]): Float64Array {
  const map = view.map;
  const dist = new Float64Array(map.width * map.height).fill(Number.POSITIVE_INFINITY);
  const fakeDef = { moveType } as UnitDef;
  const open: number[] = [];
  for (const s of sources) {
    const i = tileIndex(map, s);
    dist[i] = 0;
    open.push(i);
  }
  while (open.length > 0) {
    let bestI = 0;
    for (let k = 1; k < open.length; k++) if (dist[open[k]!]! < dist[open[bestI]!]!) bestI = k;
    const cur = open.splice(bestI, 1)[0]!;
    for (const n of neighbours(indexToCoord(map, cur))) {
      if (!inBounds(map, n)) continue;
      const ni = tileIndex(map, n);
      // Cost of entering a tile; buildings are walkable for land and air.
      const step = moveCost(map.tiles[ni]!, fakeDef);
      if (step === BLOCKED) continue;
      const nd = dist[cur]! + step;
      if (nd < dist[ni]!) {
        if (dist[ni] === Number.POSITIVE_INFINITY) open.push(ni);
        dist[ni] = nd;
      }
    }
  }
  return dist;
}

function field(ctx: Ctx, key: string, moveType: MoveType, sources: () => Coord[]): Float64Array {
  const k = `${key}:${moveType}`;
  let f = ctx.fields.get(k);
  if (!f) {
    f = distanceField(ctx.view, moveType, sources());
    ctx.fields.set(k, f);
  }
  return f;
}

function buildingCoords(view: GameState, pred: (owner: number | null, type: string) => boolean): Coord[] {
  const out: Coord[] = [];
  view.map.tiles.forEach((t, i) => {
    if (t.building && pred(t.building.owner, t.building.type)) out.push(indexToCoord(view.map, i));
  });
  return out;
}

function attackValue(view: GameState, attacker: Unit, defender: Unit): number {
  const dmg = forecastDamage(view, attacker, defender).expected;
  const defCost = UNITS[defender.type].cost;
  let value = (dmg * defCost) / MAX_HP;
  if (dmg >= defender.hp) value += defCost * 0.5;
  else if (canCounter(attacker, defender)) {
    const hurt = { ...defender, hp: defender.hp - dmg };
    const counter = forecastDamage(view, hurt, attacker).expected;
    value -= (counter * UNITS[attacker.type].cost) / MAX_HP;
  }
  return value;
}

function threatAt(ctx: Ctx, unit: Unit, at: Coord): number {
  const def = UNITS[unit.type];
  const moved = { ...unit, x: at.x, y: at.y };
  let threat = 0;
  for (const e of ctx.enemies) {
    const ed = UNITS[e.type];
    if (ed.attack[def.armor] <= 0) continue;
    if (distance(e, at) > ed.move + ed.maxRange) continue;
    threat += (forecastDamage(ctx.view, e, moved).expected * def.cost) / MAX_HP;
  }
  return threat;
}

function scoreTile(ctx: Ctx, unit: Unit, at: Coord, stay: boolean): number {
  const { view, player, profile } = ctx;
  const def = UNITS[unit.type];
  const tile = tileAt(view.map, at)!;
  const idx = tileIndex(view.map, at);
  let score = 0;
  const moved = { ...unit, x: at.x, y: at.y, moved: !stay };

  // Attack opportunities for the coming attack phase.
  if (!def.indirect || stay) {
    let best = 0;
    for (const t of attackTargets(view, moved, at)) best = Math.max(best, attackValue(view, moved, t));
    score += best;
  }
  if (def.indirect && !stay) {
    // Reposition so targets are in range next turn.
    const inRange = ctx.enemies.filter((e) => {
      const d = distance(at, e);
      return d >= def.minRange && d <= def.maxRange + 1 && def.attack[UNITS[e.type].armor] > 0;
    }).length;
    score += inRange * 40;
  }

  // Captures.
  const b = tile.building;
  if (def.canCapture && b && b.owner !== player) {
    score += b.type === 'hq' ? 2500 : 700;
    if (stay && unit.capturing) score += 3000;
  }

  // Strategic movement.
  const damaged = unit.hp <= 4;
  if (damaged) {
    const repair = field(ctx, `repair-${def.domain}`, def.moveType, () =>
      buildingCoords(view, (o, type) => o === player && BUILDINGS[type as keyof typeof BUILDINGS].repairs.includes(def.domain)));
    const d = repair[idx]!;
    if (Number.isFinite(d)) score -= d * STEP_WEIGHT * 1.5;
  } else if (def.canCapture) {
    const targets = field(ctx, 'capture', def.moveType, () => buildingCoords(view, (o) => o !== player));
    const d = targets[idx]!;
    if (Number.isFinite(d)) score -= d * STEP_WEIGHT;
  } else {
    const targets = field(ctx, 'enemy', def.moveType, () => {
      const pts: Coord[] = ctx.enemies.filter((e) => def.attack[UNITS[e.type].armor] > 0).map((e) => ({ x: e.x, y: e.y }));
      for (const c of buildingCoords(view, (o, type) => o !== null && o !== player && type === 'hq')) pts.push(c);
      if (pts.length === 0) for (const c of buildingCoords(view, (o) => o !== player)) pts.push(c);
      return pts;
    });
    const d = targets[idx]!;
    if (Number.isFinite(d)) score -= d * STEP_WEIGHT * (def.indirect ? 0.5 : 1);
  }

  // Safety and cover.
  score -= threatAt(ctx, unit, at) * profile.dangerWeight;
  score += coverAt(tile, def) * 120;
  if (b && b.owner === player && BUILDINGS[b.type].produces !== null) score -= 90;
  if (b && b.owner === player && unit.hp < MAX_HP && BUILDINGS[b.type].repairs.includes(def.domain)) score += (MAX_HP - unit.hp) * 25;

  score += (ctx.rng.next() - 0.5) * 2 * profile.noise;
  return score;
}

function chooseMove(ctx: Ctx): Action | null {
  const { view, player } = ctx;
  const units = view.units
    .filter((u) => u.owner === player && !u.moved)
    // Units on own production buildings first, so factories are freed.
    .sort((a, b) => {
      const pa = tileAt(view.map, a)!.building?.owner === player ? 0 : 1;
      const pb = tileAt(view.map, b)!.building?.owner === player ? 0 : 1;
      return pa - pb || a.id - b.id;
    });
  for (const unit of units) {
    const nodes = reachable(view, unit);
    const here = tileIndex(view.map, unit);
    let bestScore = scoreTile(ctx, unit, unit, true);
    let best = here;
    for (const [idx, node] of nodes) {
      if (idx === here || !node.canStop) continue;
      const s = scoreTile(ctx, unit, indexToCoord(view.map, idx), false);
      if (s > bestScore) {
        bestScore = s;
        best = idx;
      }
    }
    if (best !== here) return { type: 'move', unitId: unit.id, to: indexToCoord(view.map, best) };
  }
  return null;
}

function chooseProduction(ctx: Ctx): Action | null {
  const { view, player, profile, rng } = ctx;
  const me = view.players[player]!;
  const own = view.units.filter((u) => u.owner === player);
  const count = (t: UnitType): number => own.filter((u) => u.type === t).length;
  const enemyAir = ctx.enemies.filter((e) => UNITS[e.type].domain === 'air').length;
  const enemyNaval = ctx.enemies.filter((e) => UNITS[e.type].domain === 'sea').length;
  const enemyArmor = ctx.enemies.filter((e) => UNITS[e.type].armor === 'armor').length;
  const capturable = buildingCoords(view, (o) => o !== player).length;
  let energy = me.energy;

  const buildings = buildingCoords(view, (o, type) => o === player && BUILDINGS[type as keyof typeof BUILDINGS].produces !== null)
    .filter((c) => !unitAt(view, c));
  for (const at of buildings) {
    if (rng.next() < profile.idleProduction) continue;
    const domain = BUILDINGS[tileAt(view.map, at)!.building!.type].produces!;
    let wishes: UnitType[];
    if (domain === 'land') {
      wishes = [];
      if (count('ranger') < Math.min(4, 1 + capturable)) wishes.push('ranger');
      if (enemyAir > count('flak')) wishes.push('flak');
      if (enemyArmor > 1) wishes.push('bastion', 'mortar');
      wishes.push('lynx', 'mortar', 'bastion', 'scout', 'ranger');
      if (count('ranger') < 2) wishes.unshift('ranger');
    } else if (domain === 'air') {
      wishes = enemyAir > count('falcon') ? ['falcon', 'dragonfly'] : ['dragonfly', 'falcon'];
      if (energy < 1200) continue; // air is expensive; keep the land army going first
    } else {
      if (enemyNaval === 0 && energy < 1500) continue;
      wishes = enemyNaval > 0 ? ['frigate', 'cutter'] : ['cutter', 'frigate'];
    }
    // Keep a reserve for repairs, except for cheap infantry.
    const pick = wishes.find((t) => UNITS[t].domain === domain && UNITS[t].cost <= energy - (t === 'ranger' ? 0 : 50));
    if (pick) {
      energy -= UNITS[pick].cost;
      return { type: 'produce', at, unitType: pick };
    }
  }
  return null;
}

function chooseAttack(ctx: Ctx): Action | null {
  const { view, player, profile } = ctx;
  let best: { value: number; action: Action } | null = null;
  for (const u of view.units) {
    if (u.owner !== player || u.attacked) continue;
    if (UNITS[u.type].indirect && u.moved) continue;
    for (const t of attackTargets(view, u)) {
      const value = attackValue(view, u, t) + (ctx.rng.next() - 0.5) * profile.noise;
      if (value < profile.minAttackValue) continue;
      if (!best || value > best.value) best = { value, action: { type: 'attack', unitId: u.id, target: { x: t.x, y: t.y } } };
    }
  }
  return best?.action ?? null;
}

/**
 * Chooses the next action for `player` given that player's view of the game.
 * Always returns a legal action for a consistent view; `endPhase` when done.
 */
export function chooseAction(view: GameState, player: number, level: AiLevel, seed: number): Action {
  if (view.current !== player || view.winner !== null) return { type: 'endPhase' };
  const ctx: Ctx = {
    view,
    player,
    profile: PROFILES[level],
    rng: new Rng(seed ^ (view.version * 2654435761)),
    enemies: view.units.filter((u) => u.owner !== player),
    fields: new Map(),
  };
  if (view.phase === 'move') return chooseMove(ctx) ?? chooseProduction(ctx) ?? { type: 'endPhase' };
  return chooseAttack(ctx) ?? { type: 'endPhase' };
}

/**
 * Lets the AI of the current player perform one action on the authoritative state.
 * Falls back to ending the phase if the AI proposes something illegal (e.g. after
 * an ambush changed the situation), so the game can never stall.
 */
export function aiStep(state: GameState): ActionResult {
  const player = state.current;
  const p = state.players[player]!;
  const view = viewFor(state, player);
  const action = chooseAction(view, player, p.aiLevel, state.rng);
  const result = applyAction(state, player, action);
  if (result.ok) return result;
  return applyAction(state, player, { type: 'endPhase' });
}
