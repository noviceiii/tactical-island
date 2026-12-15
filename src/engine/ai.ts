// Heuristic computer opponent. It only ever sees the player's view (fog of war is
// respected) and returns one action at a time; callers apply it and ask again.

import { BLOCKED, BUILDINGS, MAX_HP, UNITS, type BuildingType, type MoveType, type UnitDef, type UnitType } from './data.js';
import { distance, neighbours, type Coord } from './hex.js';
import { inBounds, tileAt } from './maps.js';
import { Rng } from './rng.js';
import {
  allied, applyAction, attackTargets, canAct, canCounter, capturable, coverAt, flagOf, forecastDamage, indexToCoord,
  lowOnSupplies, moveCost, reachable, tileIndex, unitAt, unloadTargets, viewFor,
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
const MAX_ARMY = 28;

interface Ctx {
  view: GameState;
  player: number;
  profile: LevelProfile;
  rng: Rng;
  enemies: Unit[];
  own: Unit[];
  /** Scales the danger penalty: lower when stronger than the enemy or late in the game. */
  caution: number;
  fields: Map<string, Float64Array>;
}

/** Army value of units (cost weighted by health). */
function armyValue(units: Unit[]): number {
  return units.reduce((sum, u) => sum + (UNITS[u.type].cost * u.hp) / MAX_HP, 0);
}

/**
 * Two careful armies otherwise wait for each other forever. Superiority and the
 * approaching turn limit both make the AI accept more risk.
 */
function cautionFor(view: GameState, own: Unit[], enemies: Unit[]): number {
  const ratio = armyValue(enemies) / Math.max(1, armyValue(own));
  const strength = Math.min(1, Math.max(0.15, ratio)) ** 2;
  const time = Math.max(0.3, 1 - view.round / Math.max(1, view.turnLimit));
  return strength * time;
}

/** Multi-source Dijkstra distance field for a move type (units ignored). */
function distanceField(view: GameState, moveType: MoveType, sources: Coord[]): Float64Array {
  const map = view.map;
  const dist = new Float64Array(map.width * map.height).fill(Number.POSITIVE_INFINITY);
  const fakeDef = { moveType } as UnitDef;
  const open: number[] = [];
  for (const s of sources) {
    if (!inBounds(map, s)) continue;
    const i = tileIndex(map, s);
    if (dist[i] === 0) continue;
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

function buildingCoords(view: GameState, pred: (owner: number | null, type: BuildingType) => boolean): Coord[] {
  const out: Coord[] = [];
  view.map.tiles.forEach((t, i) => {
    if (t.building && pred(t.building.owner, t.building.type)) out.push(indexToCoord(view.map, i));
  });
  return out;
}

/** Where a unit wants to go strategically: buildings for capturers, enemies otherwise. */
function goalField(ctx: Ctx, def: UnitDef): Float64Array {
  const { view, player } = ctx;
  if (def.canCapture) {
    return field(ctx, 'capture', def.moveType, () => [
      ...buildingCoords(view, (o, type) => capturable(view, player, { owner: o, type })),
      ...enemyFlags(ctx),
    ]);
  }
  return field(ctx, `enemy-${def.armor}-${def.attack.air > 0}-${def.attack.naval > 0}`, def.moveType, () => {
    const pts: Coord[] = ctx.enemies.filter((e) => def.attack[UNITS[e.type].armor] > 0).map((e) => ({ x: e.x, y: e.y }));
    for (const c of buildingCoords(view, (o, type) => o !== null && !allied(view, o, player) && type === 'hq')) pts.push(c);
    if (pts.length === 0) for (const c of buildingCoords(view, (o) => !allied(view, o, player))) pts.push(c);
    return pts;
  });
}

/** CTF: enemy flags waiting at their home HQ. */
function enemyFlags(ctx: Ctx): Coord[] {
  return ctx.view.flags.filter((f) => f.carrier === null && !allied(ctx.view, f.owner, ctx.player)).map((f) => f.home);
}

/** CTF: about half of the land combat units go straight for the enemy flags. */
function isRaider(ctx: Ctx, u: Unit): boolean {
  const def = UNITS[u.type];
  if (ctx.view.rules.objective !== 'flag' || def.domain !== 'land' || def.supplies || def.indirect) return false;
  if (u.id % 2 !== 0 || flagOf(ctx.view, u.id)) return false;
  return Number.isFinite(field(ctx, 'flags', def.moveType, () => enemyFlags(ctx))[tileIndex(ctx.view.map, u)]!);
}

function repairField(ctx: Ctx, def: UnitDef): Float64Array {
  return field(ctx, `repair-${def.domain}`, def.moveType, () => {
    const pts = buildingCoords(ctx.view, (o, type) => o === ctx.player && BUILDINGS[type].repairs.includes(def.domain));
    // Supply vehicles in the field count as resupply points (not for repairs, but for ammo and fuel).
    for (const s of ctx.own) if (UNITS[s.type].supplies) for (const n of neighbours(s)) pts.push(n);
    return pts;
  });
}

const isArmed = (def: UnitDef): boolean => def.ammo > 0;

function stranded(ctx: Ctx, u: Unit): boolean {
  const def = UNITS[u.type];
  if (def.domain !== 'land' || def.supplies) return false;
  return !Number.isFinite(goalField(ctx, def)[tileIndex(ctx.view.map, u)]!);
}

function attackValue(view: GameState, attacker: Unit, defender: Unit): number {
  const dmg = forecastDamage(view, attacker, defender).expected;
  const defCost = UNITS[defender.type].cost;
  let value = (dmg * defCost) / MAX_HP;
  if (dmg >= defender.hp) value += defCost * 0.5;
  // Stopping a flag carrier is worth almost any sacrifice.
  if (flagOf(view, defender.id)) value += dmg >= defender.hp ? 2000 : 300;
  else if (canCounter(view, attacker, defender)) {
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

/** Tiles from which a loaded transport can put its cargo onto useful ground. */
function landingSources(ctx: Ctx, transport: Unit): Coord[] {
  const { view } = ctx;
  const out: Coord[] = [];
  for (const c of transport.cargo ?? []) {
    const cdef = UNITS[c.type];
    const goal = goalField(ctx, cdef);
    view.map.tiles.forEach((t, i) => {
      if (!Number.isFinite(goal[i]!) || moveCost(t, cdef) === BLOCKED) return;
      // The transport must stand next to this land tile.
      for (const n of neighbours(indexToCoord(view.map, i))) out.push(n);
    });
  }
  return out;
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
  if (def.indirect && !stay && isArmed(def)) {
    const inRange = ctx.enemies.filter((e) => {
      const d = distance(at, e);
      return d >= def.minRange && d <= def.maxRange + 1 && def.attack[UNITS[e.type].armor] > 0;
    }).length;
    score += inRange * 40;
  }

  const b = tile.building;
  if (def.canCapture && b && capturable(view, player, b)) {
    score += b.type === 'hq' ? 2500 : 700;
    if (stay && unit.capturing) score += 3000;
  }

  // Strategic movement.
  const towards = (f: Float64Array, weight: number): void => {
    const d = f[idx]!;
    if (Number.isFinite(d)) score -= d * STEP_WEIGHT * weight;
    else score -= 60 * STEP_WEIGHT * weight;
  };
  const carried = flagOf(view, unit.id);
  const raider = isRaider(ctx, unit);
  const ownHq = (): Coord[] => buildingCoords(view, (o, type) => o === player && type === 'hq');
  if (def.domain === 'land' && !carried && enemyFlags(ctx).some((f) => f.x === at.x && f.y === at.y)) score += 4000;
  if (carried) {
    if (b?.type === 'hq' && b.owner === player) score += 8000;
    towards(field(ctx, 'own-hq', def.moveType, ownHq), 3);
  } else if (def.transport) {
    if ((unit.cargo?.length ?? 0) > 0) {
      towards(field(ctx, `landing-${unit.id}`, def.moveType, () => landingSources(ctx, unit)), 1.2);
    } else {
      const waiting = ctx.own.filter((u) => stranded(ctx, u) && def.transport!.accepts.includes(UNITS[u.type].moveType));
      if (waiting.length > 0) {
        towards(field(ctx, `pickup-${def.moveType}`, def.moveType, () => waiting.flatMap((u) => neighbours(u))), 1);
      } else {
        towards(field(ctx, `home-${def.domain}`, def.moveType, () =>
          buildingCoords(view, (o, type) => o === player && BUILDINGS[type].repairs.includes(def.domain))), 0.3);
      }
    }
  } else if (def.supplies) {
    const needy = ctx.own.filter((u) => u.id !== unit.id && lowOnSupplies(view, u));
    const sources = needy.length > 0 ? needy : ctx.own.filter((u) => isArmed(UNITS[u.type]) && UNITS[u.type].domain === 'land');
    towards(field(ctx, `supply-${needy.length > 0}`, def.moveType, () => sources.flatMap((u) => neighbours(u))), 1);
  } else if (unit.hp <= 4 || lowOnSupplies(view, unit)) {
    towards(repairField(ctx, def), 1.5);
  } else if (stranded(ctx, unit)) {
    // Walk to a pick-up point: next to an own transport or shipyard.
    towards(field(ctx, `board-${def.moveType}`, def.moveType, () => {
      const pts: Coord[] = [];
      for (const t of ctx.own) if (UNITS[t.type].transport) pts.push(...neighbours(t));
      for (const c of buildingCoords(view, (o, type) => o === player && type === 'shipyard')) pts.push(...neighbours(c));
      return pts;
    }), 1);
  } else if (raider) {
    towards(field(ctx, 'flags', def.moveType, () => enemyFlags(ctx)), 1.3);
  } else {
    towards(goalField(ctx, def), def.indirect ? 0.5 : 1);
  }

  // Safety and cover. Raiders and flag carriers accept much more risk.
  const boldness = raider || carried ? 0.3 : 1;
  score -= threatAt(ctx, unit, at) * profile.dangerWeight * ctx.caution * boldness * (isArmed(def) ? 1 : 1.6);
  score += coverAt(tile, def) * 120;
  if (b && b.owner === player && BUILDINGS[b.type].produces !== null) score -= 90;
  if (b && b.owner === player && unit.hp < MAX_HP && BUILDINGS[b.type].repairs.includes(def.domain)) score += (MAX_HP - unit.hp) * 25;

  score += (ctx.rng.next() - 0.5) * 2 * profile.noise;
  return score;
}

function chooseUnload(ctx: Ctx): Action | null {
  const { view } = ctx;
  for (const t of ctx.own) {
    for (const c of t.cargo ?? []) {
      if (c.moved) continue;
      const goal = goalField(ctx, UNITS[c.type]);
      let best: Coord | null = null;
      let bestD = Number.POSITIVE_INFINITY;
      for (const to of unloadTargets(view, t, c)) {
        const d = goal[tileIndex(view.map, to)]!;
        if (d < bestD) {
          bestD = d;
          best = to;
        }
      }
      if (best && Number.isFinite(bestD)) return { type: 'unload', transportId: t.id, unitId: c.id, to: best };
    }
  }
  return null;
}

function chooseMove(ctx: Ctx): Action | null {
  const { view, player } = ctx;
  const units = ctx.own
    .filter((u) => !u.moved)
    // Units on own production buildings first, so factories are freed.
    .sort((a, b) => {
      const pa = tileAt(view.map, a)!.building?.owner === player ? 0 : 1;
      const pb = tileAt(view.map, b)!.building?.owner === player ? 0 : 1;
      return pa - pb || a.id - b.id;
    });
  for (const unit of units) {
    const nodes = reachable(view, unit);
    const here = tileIndex(view.map, unit);
    const wantsRide = stranded(ctx, unit);
    let bestScore = scoreTile(ctx, unit, unit, true);
    let best = here;
    for (const [idx, node] of nodes) {
      if (idx === here || !node.canStop) continue;
      let s: number;
      if (node.load) {
        if (!wantsRide) continue;
        s = bestScore + 1000;
      } else s = scoreTile(ctx, unit, indexToCoord(view.map, idx), false);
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
  const count = (t: UnitType): number => ctx.own.filter((u) => u.type === t).length;
  const enemyAir = ctx.enemies.filter((e) => UNITS[e.type].domain === 'air').length;
  const enemyNaval = ctx.enemies.filter((e) => UNITS[e.type].domain === 'sea').length;
  const enemyArmor = ctx.enemies.filter((e) => UNITS[e.type].armor === 'armor').length;
  const capturableCount = buildingCoords(view, (o, type) => capturable(view, player, { owner: o, type })).length;
  const landArmy = ctx.own.filter((u) => UNITS[u.type].domain === 'land' && isArmed(UNITS[u.type])).length;
  const strandedCount = ctx.own.filter((u) => stranded(ctx, u)).length;
  const finiteSupplies = !view.rules.infiniteAmmo || !view.rules.infiniteFuel;
  const energy = me.energy;

  // Endless production only jams the map; beyond this the AI saves for repairs.
  if (ctx.own.length >= MAX_ARMY) return null;
  const buildings = buildingCoords(view, (o, type) => o === player && BUILDINGS[type].produces !== null)
    .filter((c) => !unitAt(view, c));
  for (const at of buildings) {
    if (rng.next() < profile.idleProduction) continue;
    const domain = BUILDINGS[tileAt(view.map, at)!.building!.type].produces!;
    let wishes: UnitType[];
    if (domain === 'land') {
      wishes = [];
      if (count('ranger') < Math.min(4, 1 + capturableCount)) wishes.push('ranger');
      if (finiteSupplies && landArmy >= 4 && count('supply') < 1 + Math.floor(landArmy / 10)) wishes.push('supply');
      if (enemyAir > count('flak')) wishes.push('flak');
      if (enemyArmor > 1) wishes.push('bastion', 'mortar');
      wishes.push('lynx', 'mortar', 'bastion', 'scout', 'ranger');
      if (count('ranger') < 2) wishes.unshift('ranger');
    } else if (domain === 'air') {
      if (strandedCount > 0 && count('crane') === 0 && count('ferry') === 0) wishes = ['crane'];
      else {
        if (energy < 1200) continue; // air is expensive; keep the land army going first
        wishes = enemyAir > count('falcon') ? ['falcon', 'dragonfly'] : ['dragonfly', 'falcon'];
      }
    } else {
      if (strandedCount > 0 && count('ferry') < Math.min(2, Math.ceil(strandedCount / 2))) wishes = ['ferry'];
      else {
        if (enemyNaval === 0 && energy < 1500) continue;
        wishes = enemyNaval > 0 ? ['frigate', 'cutter'] : ['cutter', 'frigate'];
      }
    }
    // Keep a reserve for repairs, except for cheap infantry.
    const pick = wishes.find((t) => UNITS[t].domain === domain && UNITS[t].cost <= energy - (t === 'ranger' ? 0 : 50));
    if (pick) return { type: 'produce', at, unitType: pick };
  }
  return null;
}

function chooseAttack(ctx: Ctx): Action | null {
  const { view, profile } = ctx;
  let best: { value: number; action: Action } | null = null;
  for (const u of ctx.own) {
    if (u.attacked) continue;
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
  if (!canAct(view, player)) return { type: 'endPhase' };
  const enemies = view.units.filter((u) => !allied(view, u.owner, player));
  const own = view.units.filter((u) => u.owner === player);
  const ctx: Ctx = {
    view,
    player,
    profile: PROFILES[level],
    rng: new Rng(seed ^ Math.imul(view.version + 1, 2654435761) ^ (player * 7919)),
    enemies,
    own,
    caution: cautionFor(view, own, enemies),
    fields: new Map(),
  };
  if (view.phase === 'move') return chooseUnload(ctx) ?? chooseMove(ctx) ?? chooseProduction(ctx) ?? { type: 'endPhase' };
  return chooseAttack(ctx) ?? { type: 'endPhase' };
}

/** AI players that may act now (one in sequential mode, possibly several in simultaneous mode). */
export function aiPlayersToAct(state: GameState): number[] {
  return state.players.filter((p) => p.kind === 'ai' && canAct(state, p.index)).map((p) => p.index);
}

/**
 * Lets one AI player perform one action on the authoritative state.
 * Falls back to ending the phase if the AI proposes something illegal (e.g. after
 * an ambush changed the situation), so the game can never stall.
 */
export function aiStep(state: GameState, player: number = aiPlayersToAct(state)[0] ?? state.current): ActionResult {
  const p = state.players[player]!;
  const view = viewFor(state, player);
  const action = chooseAction(view, player, p.aiLevel, state.rng);
  const result = applyAction(state, player, action);
  if (result.ok) return result;
  return applyAction(state, player, { type: 'endPhase' });
}
