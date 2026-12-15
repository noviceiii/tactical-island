// Core rules. All functions are pure with respect to their inputs:
// applyAction clones the state before changing it.

import {
  BLOCKED, BUILDINGS, LOW_SUPPLY, MAX_HP, REPAIR_COST_FACTOR, REPAIR_HP, START_ENERGY, DEFAULT_TURN_LIMIT,
  TERRAIN, UNITS, VETERAN_BONUS, veteranLevel, type UnitDef, type UnitType,
} from './data.js';
import { distance, neighbours, ring, sameCoord, type Coord } from './hex.js';
import { inBounds, tileAt } from './maps.js';
import { nextRandom } from './rng.js';
import {
  DEFAULT_RULES,
  type Action, type ActionResult, type Building, type GameConfig, type GameEvent, type GameMap, type GameState, type Tile,
  type Unit,
} from './types.js';

export const BUILDING_VISION = 2;
export const DAMAGE_VARIANCE = 0.1;

// ---------------------------------------------------------------------------
// Basic queries

export function tileIndex(map: GameMap, c: Coord): number {
  return c.y * map.width + c.x;
}

export function indexToCoord(map: GameMap, index: number): Coord {
  return { x: index % map.width, y: Math.floor(index / map.width) };
}

export function unitAt(state: GameState, c: Coord): Unit | undefined {
  return state.units.find((u) => u.x === c.x && u.y === c.y);
}

/** All units including passengers inside transports. */
export function allUnits(state: GameState): Unit[] {
  const out: Unit[] = [];
  for (const u of state.units) {
    out.push(u);
    if (u.cargo) out.push(...u.cargo);
  }
  return out;
}

export function unitById(state: GameState, id: number): Unit | undefined {
  return allUnits(state).find((u) => u.id === id);
}

/** The transport carrying `unitId`, if any. */
export function carrierOf(state: GameState, unitId: number): Unit | undefined {
  return state.units.find((u) => u.cargo?.some((c) => c.id === unitId));
}

/** True when players `a` and `b` are on the same team (a player is allied with itself). */
export function allied(state: GameState, a: number | null, b: number | null): boolean {
  if (a === null || b === null) return false;
  if (a === b) return true;
  const pa = state.players[a];
  const pb = state.players[b];
  return !!pa && !!pb && pa.team === pb.team;
}

/** Default team of a seat: with 3+ players seats 1+2 play against 3+4; otherwise everybody alone. */
export function defaultTeam(seat: number, players: number, alliance: GameState['rules']['alliance']): number {
  return alliance === 'teams' && players >= 3 ? (seat < 2 ? 0 : 1) : seat;
}

/** Whether `player`'s infantry may capture building `b` (not allied; HQs are flag holders in CTF). */
export function capturable(state: GameState, player: number, b: Building | undefined): boolean {
  if (!b || allied(state, b.owner, player)) return false;
  return !(state.rules.objective === 'flag' && b.type === 'hq');
}

/** The flag carried by `unitId`, if any. */
export function flagOf(state: GameState, unitId: number): GameState['flags'][number] | undefined {
  return state.flags.find((f) => f.carrier === unitId);
}

/** Where a flag is now: its home, the carrier's position, or null when the carrier is hidden. */
export function flagPosition(state: GameState, flag: GameState['flags'][number]): Coord | null {
  if (flag.carrier === null) return flag.home;
  const u = unitById(state, flag.carrier);
  return u ? { x: u.x, y: u.y } : null;
}

/** Whether `player` may act right now (their turn, or simultaneous and not yet ready). */
export function canAct(state: GameState, player: number): boolean {
  const p = state.players[player];
  if (!p || !p.alive || state.winner !== null) return false;
  return state.rules.turnMode === 'simultaneous' ? !p.ready : state.current === player;
}

export function moveCost(tile: Tile, def: UnitDef): number {
  if (tile.building) {
    if (def.moveType === 'sea') return BUILDINGS[tile.building.type].seaAccess ? 1 : BLOCKED;
    return 1;
  }
  return TERRAIN[tile.terrain].moveCost[def.moveType];
}

export function coverAt(tile: Tile, def: UnitDef): number {
  if (def.domain === 'air') return 0;
  if (tile.building) return BUILDINGS[tile.building.type].cover;
  return TERRAIN[tile.terrain].cover;
}

export function canTarget(attacker: UnitDef, defender: UnitDef): boolean {
  return attacker.attack[defender.armor] > 0;
}

/** Movement points available this turn, limited by fuel. */
export function maxMove(state: GameState, unit: Unit): number {
  const def = UNITS[unit.type];
  return state.rules.infiniteFuel ? def.move : Math.min(def.move, unit.fuel);
}

export function hasAmmo(state: GameState, unit: Unit): boolean {
  return UNITS[unit.type].ammo > 0 && (state.rules.infiniteAmmo || unit.ammo > 0);
}

export function canLoad(transport: Unit, passenger: Unit): boolean {
  const t = UNITS[transport.type].transport;
  const p = UNITS[passenger.type];
  return !!t && transport.owner === passenger.owner && transport.id !== passenger.id && !p.transport
    && t.accepts.includes(p.moveType) && (transport.cargo?.length ?? 0) < t.capacity;
}

/** True when a unit is low on ammunition or fuel (respects infinite settings). */
export function lowOnSupplies(state: GameState, unit: Unit): boolean {
  const def = UNITS[unit.type];
  const lowAmmo = !state.rules.infiniteAmmo && def.ammo > 0 && unit.ammo <= def.ammo * LOW_SUPPLY;
  const lowFuel = !state.rules.infiniteFuel && unit.fuel <= Math.max(def.fuel * LOW_SUPPLY, def.fuelUpkeep * 2);
  return lowAmmo || lowFuel;
}

export interface ReachNode {
  cost: number;
  prev: number;
  /** False when the tile is occupied by a friendly unit (may pass, not stop). */
  canStop: boolean;
  /** True when stopping here means boarding a friendly transport. */
  load?: boolean;
}

/**
 * Dijkstra over the movement graph. Enemy units block, own units can be passed.
 * Only units present in `state.units` are considered, so calling this on a
 * player view naturally ignores hidden enemies.
 */
export function reachable(state: GameState, unit: Unit): Map<number, ReachNode> {
  const def = UNITS[unit.type];
  const map = state.map;
  const budget = maxMove(state, unit);
  const occupant = new Map<number, Unit>();
  for (const u of state.units) occupant.set(tileIndex(map, u), u);

  const start = tileIndex(map, unit);
  const result = new Map<number, ReachNode>([[start, { cost: 0, prev: -1, canStop: true }]]);
  const open: number[] = [start];
  while (open.length > 0) {
    // Small maps: a linear scan for the minimum is fast enough and simple.
    let bestI = 0;
    for (let i = 1; i < open.length; i++) {
      if (result.get(open[i]!)!.cost < result.get(open[bestI]!)!.cost) bestI = i;
    }
    const current = open.splice(bestI, 1)[0]!;
    const node = result.get(current)!;
    if (node.load) continue;
    for (const n of neighbours(indexToCoord(map, current))) {
      if (!inBounds(map, n)) continue;
      const ni = tileIndex(map, n);
      const occ = occupant.get(ni);
      if (occ && !allied(state, occ.owner, unit.owner)) continue;
      const existing = result.get(ni);
      if (occ && canLoad(occ, unit)) {
        // Boarding costs one point regardless of terrain and ends the move.
        const cost = node.cost + 1;
        if (cost > budget || (existing && existing.cost <= cost)) continue;
        result.set(ni, { cost, prev: current, canStop: true, load: true });
        if (!existing) open.push(ni);
        continue;
      }
      const cost = node.cost + moveCost(map.tiles[ni]!, def);
      if (cost > budget) continue;
      if (existing && existing.cost <= cost) continue;
      result.set(ni, { cost, prev: current, canStop: !occ });
      if (!existing) open.push(ni);
    }
  }
  return result;
}

export function pathTo(map: GameMap, nodes: Map<number, ReachNode>, target: number): Coord[] {
  const path: Coord[] = [];
  let cur = target;
  let guard = 0;
  while (cur !== -1 && guard++ < 10000) {
    path.push(indexToCoord(map, cur));
    const node = nodes.get(cur);
    if (!node) return [];
    cur = node.prev;
  }
  return path.reverse();
}

/** Tiles next to `transport` where `passenger` could be unloaded. */
export function unloadTargets(state: GameState, transport: Unit, passenger: Unit): Coord[] {
  const def = UNITS[passenger.type];
  return neighbours(transport).filter((c) => {
    const tile = tileAt(state.map, c);
    return !!tile && moveCost(tile, def) !== BLOCKED && !unitAt(state, c);
  });
}

/** Enemy units the unit could attack from `from` (default: its position), given the units in `state`. */
export function attackTargets(state: GameState, unit: Unit, from: Coord = unit): Unit[] {
  const def = UNITS[unit.type];
  if (!hasAmmo(state, unit)) return [];
  return state.units.filter((t) => {
    if (allied(state, t.owner, unit.owner)) return false;
    const d = distance(from, t);
    return d >= def.minRange && d <= def.maxRange && canTarget(def, UNITS[t.type]);
  });
}

export function unitCanAttackNow(state: GameState, unit: Unit): boolean {
  const def = UNITS[unit.type];
  if (unit.attacked) return false;
  if (def.indirect && unit.moved) return false;
  return attackTargets(state, unit).length > 0;
}

// ---------------------------------------------------------------------------
// Combat

export interface DamageForecast {
  min: number;
  max: number;
  expected: number;
}

function rawDamage(attacker: Unit, defender: Unit, defenderTile: Tile): number {
  const a = UNITS[attacker.type];
  const d = UNITS[defender.type];
  const base = (a.attack[d.armor] / 100) * MAX_HP;
  const hpFactor = attacker.hp / MAX_HP;
  const vetA = 1 + VETERAN_BONUS * veteranLevel(attacker.xp);
  const vetD = 1 + VETERAN_BONUS * veteranLevel(defender.xp);
  return base * hpFactor * (vetA / vetD) * (1 - coverAt(defenderTile, d)) * d.toughness;
}

function clampDamage(value: number, defender: Unit): number {
  return Math.max(0, Math.min(defender.hp, Math.round(value)));
}

export function forecastDamage(state: GameState, attacker: Unit, defender: Unit): DamageForecast {
  const tile = tileAt(state.map, defender)!;
  const raw = rawDamage(attacker, defender, tile);
  return {
    min: clampDamage(raw * (1 - DAMAGE_VARIANCE), defender),
    max: clampDamage(raw * (1 + DAMAGE_VARIANCE), defender),
    expected: clampDamage(raw, defender),
  };
}

/** Whether `defender` strikes back after being attacked by `attacker` (if it survives). */
export function canCounter(state: GameState, attacker: Unit, defender: Unit): boolean {
  const a = UNITS[attacker.type];
  const d = UNITS[defender.type];
  if (a.indirect || d.indirect || !hasAmmo(state, defender)) return false;
  return distance(attacker, defender) === 1 && canTarget(d, a);
}

// ---------------------------------------------------------------------------
// Visibility

export function visibility(state: GameState, player: number): Uint8Array {
  const map = state.map;
  const vis = new Uint8Array(map.width * map.height);
  if (!state.fog) return vis.fill(1);
  const reveal = (center: Coord, radius: number): void => {
    for (const c of ring(center, 0, radius)) if (inBounds(map, c)) vis[tileIndex(map, c)] = 1;
  };
  for (const u of state.units) {
    if (!allied(state, u.owner, player)) continue;
    const def = UNITS[u.type];
    const tile = tileAt(map, u)!;
    const bonus = def.domain === 'land' && !tile.building ? TERRAIN[tile.terrain].visionBonus : 0;
    reveal(u, def.vision + bonus);
  }
  map.tiles.forEach((t, i) => {
    if (allied(state, t.building?.owner ?? null, player)) reveal(indexToCoord(map, i), BUILDING_VISION);
  });
  return vis;
}

/** The game as seen by `player`: hidden enemies and enemy cargo removed, PRNG state hidden. */
export function viewFor(state: GameState, player: number | null): GameState {
  const view = structuredClone(state);
  view.rng = 0;
  const p = player === null ? undefined : state.players[player];
  if (!p || !p.alive || state.winner !== null) return view;
  for (const u of view.units) if (!allied(state, u.owner, player) && u.cargo) u.cargo = [];
  if (!state.fog) return view;
  const vis = visibility(state, player!);
  view.units = view.units.filter((u) => allied(state, u.owner, player) || vis[tileIndex(state.map, u)] === 1);
  return view;
}

/** Filters events so a player only learns about what they could see. */
export function eventsFor(
  events: GameEvent[], before: GameState, after: GameState, player: number | null,
): GameEvent[] {
  if (player === null || !after.fog || after.winner !== null) return events;
  const p = after.players[player];
  if (!p || !p.alive) return events;
  const visA = visibility(before, player);
  const visB = visibility(after, player);
  const seen = (c: Coord): boolean => {
    const i = tileIndex(after.map, c);
    return visA[i] === 1 || visB[i] === 1;
  };
  const out: GameEvent[] = [];
  for (const e of events) {
    switch (e.type) {
      case 'moved': {
        if (allied(after, e.owner, player)) {
          out.push(e);
          break;
        }
        const path = e.path.filter(seen);
        if (path.length > 0) out.push({ ...e, path });
        break;
      }
      case 'attacked':
        if (seen(e.from) || seen(e.to)) out.push(e);
        break;
      case 'produced':
      case 'crashed':
        if (allied(after, e.owner, player) || seen(e.at)) out.push(e);
        break;
      case 'unloaded':
        if (allied(after, e.owner, player) || seen(e.to)) out.push(e);
        break;
      case 'repaired':
      case 'resupplied':
        if (seen(e.at)) out.push(e);
        break;
      case 'income':
        if (e.player === player) out.push(e);
        break;
      default:
        out.push(e);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Game creation

function nearestFreeTiles(state: GameState, origin: Coord, def: UnitDef, count: number): Coord[] {
  const out: Coord[] = [];
  const map = state.map;
  for (let r = 1; r <= 6 && out.length < count; r++) {
    for (const c of ring(origin, r, r)) {
      if (out.length >= count) break;
      const tile = tileAt(map, c);
      if (!tile || tile.building) continue;
      if (moveCost(tile, def) === BLOCKED) continue;
      if (unitAt(state, c) || out.some((o) => sameCoord(o, c))) continue;
      out.push(c);
    }
  }
  return out;
}

export const STARTING_ARMY: UnitType[] = ['ranger', 'ranger', 'scout', 'lynx'];

export function createGame(config: GameConfig): GameState {
  const n = config.players.length;
  if (n < 2 || n > 4) throw new Error('A game needs 2 to 4 players');
  if (n > config.map.players) throw new Error(`Map "${config.map.name}" supports at most ${config.map.players} players`);
  const map = structuredClone(config.map);
  for (const tile of map.tiles) {
    if (tile.building && tile.building.owner !== null && tile.building.owner >= n) {
      tile.building.owner = null;
      if (tile.building.type === 'hq') tile.building.type = 'depot';
    }
  }
  const state: GameState = {
    map,
    units: [],
    players: config.players.map((p, index) => ({
      index,
      name: p.name,
      kind: p.kind,
      aiLevel: p.aiLevel ?? 'normal',
      energy: p.startEnergy ?? config.startEnergy ?? START_ENERGY,
      alive: true,
      ready: false,
      team: p.team ?? defaultTeam(index, n, config.rules?.alliance ?? DEFAULT_RULES.alliance),
    })),
    current: 0,
    phase: 'move',
    round: 1,
    turnLimit: config.turnLimit ?? DEFAULT_TURN_LIMIT,
    fog: config.fog ?? true,
    rules: { ...DEFAULT_RULES, ...config.rules },
    flags: [],
    rng: config.seed | 0,
    nextUnitId: 1,
    winner: null,
    version: 0,
  };
  map.tiles.forEach((tile, i) => {
    if (tile.building?.type !== 'hq' || tile.building.owner === null) return;
    const owner = tile.building.owner;
    const hq = indexToCoord(map, i);
    for (const type of STARTING_ARMY) {
      const [pos] = nearestFreeTiles(state, hq, UNITS[type], 1);
      if (!pos) continue;
      state.units.push(newUnit(state, type, owner, pos));
    }
  });
  for (let p = 0; p < n; p++) {
    if (!map.tiles.some((t) => t.building?.type === 'hq' && t.building.owner === p)) {
      throw new Error(`Map "${map.name}" has no HQ for player ${p}`);
    }
  }
  if (state.rules.objective === 'flag') {
    map.tiles.forEach((tile, i) => {
      if (tile.building?.type === 'hq' && tile.building.owner !== null) {
        state.flags.push({ owner: tile.building.owner, home: indexToCoord(map, i), carrier: null });
      }
    });
  }
  if (new Set(state.players.map((p) => p.team)).size < 2) throw new Error('A game needs at least two teams');
  if (state.rules.turnMode === 'simultaneous') startRound(state, []);
  else startTurn(state, []);
  return state;
}

export function newUnit(state: GameState, type: UnitType, owner: number, at: Coord): Unit {
  const def = UNITS[type];
  return {
    id: state.nextUnitId++, type, owner, x: at.x, y: at.y, hp: MAX_HP, xp: 0,
    moved: false, attacked: false, capturing: false, ammo: def.ammo, fuel: def.fuel,
    ...(def.transport ? { cargo: [] } : {}),
  };
}

// ---------------------------------------------------------------------------
// Turn handling

export function incomeOf(state: GameState, player: number): number {
  let sum = 0;
  for (const t of state.map.tiles) if (t.building?.owner === player) sum += BUILDINGS[t.building.type].income;
  return sum;
}

function eliminate(state: GameState, player: number, events: GameEvent[]): void {
  const p = state.players[player];
  if (!p || !p.alive) return;
  p.alive = false;
  state.units = state.units.filter((u) => u.owner !== player);
  for (const t of state.map.tiles) if (t.building?.owner === player) t.building.owner = null;
  state.flags = state.flags.filter((f) => f.owner !== player);
  events.push({ type: 'eliminated', player });
  syncFlags(state, events);
}

/** Returns flags home whose carrier no longer exists (destroyed, crashed, eliminated). */
function syncFlags(state: GameState, events: GameEvent[]): void {
  for (const f of state.flags) {
    if (f.carrier === null || unitById(state, f.carrier)) continue;
    f.carrier = null;
    events.push({ type: 'flagReturned', owner: f.owner });
  }
}

/** CTF: picks up an enemy flag or delivers a carried one after `unit` stopped on its tile. */
function handleFlags(state: GameState, unit: Unit, events: GameEvent[]): void {
  if (state.rules.objective !== 'flag' || UNITS[unit.type].domain !== 'land') return;
  const at = { x: unit.x, y: unit.y };
  const carried = flagOf(state, unit.id);
  if (carried) {
    const b = tileAt(state.map, at)!.building;
    if (b?.type !== 'hq' || b.owner !== unit.owner) return;
    events.push({ type: 'flagCaptured', owner: carried.owner, by: unit.owner, at });
    eliminate(state, carried.owner, events);
    checkEliminations(state, events);
    return;
  }
  const flag = state.flags.find((f) => f.carrier === null && sameCoord(f.home, at) && !allied(state, f.owner, unit.owner));
  if (!flag) return;
  flag.carrier = unit.id;
  events.push({ type: 'flagTaken', owner: flag.owner, by: unit.owner, unitId: unit.id, at });
}

function checkEliminations(state: GameState, events: GameEvent[]): void {
  for (const p of state.players) {
    if (!p.alive) continue;
    const hasHq = state.map.tiles.some((t) => t.building?.type === 'hq' && t.building.owner === p.index);
    const hasUnits = state.units.some((u) => u.owner === p.index);
    const canProduce = state.map.tiles.some(
      (t) => t.building?.owner === p.index && BUILDINGS[t.building.type].produces !== null,
    );
    if (!hasHq || (!hasUnits && !canProduce)) eliminate(state, p.index, events);
  }
  checkVictory(state, events);
}

function checkVictory(state: GameState, events: GameEvent[]): void {
  if (state.winner !== null) return;
  const alive = state.players.filter((p) => p.alive);
  if (alive.length > 0 && alive.every((p) => p.team === alive[0]!.team)) {
    state.winner = alive[0]!.index;
    events.push({ type: 'gameOver', winner: state.winner });
  } else if (alive.length === 0) {
    state.winner = -1;
    events.push({ type: 'gameOver', winner: -1 });
  }
}

export function score(state: GameState, player: number): number {
  let s = incomeOf(state, player) * 10;
  for (const u of allUnits(state)) if (u.owner === player) s += (UNITS[u.type].cost * u.hp) / MAX_HP;
  return Math.round(s);
}

function resupply(state: GameState, u: Unit, events: GameEvent[]): void {
  const def = UNITS[u.type];
  const ammo = state.rules.infiniteAmmo ? u.ammo : def.ammo;
  const fuel = state.rules.infiniteFuel ? u.fuel : def.fuel;
  if (ammo === u.ammo && fuel === u.fuel) return;
  u.ammo = ammo;
  u.fuel = fuel;
  events.push({ type: 'resupplied', unitId: u.id, at: { x: u.x, y: u.y } });
}

/** Start-of-turn upkeep for one player: captures, income, repair, resupply, aircraft fuel. */
function startTurnFor(state: GameState, player: number, events: GameEvent[]): void {
  const p = state.players[player]!;

  for (const u of state.units) {
    if (u.owner !== player || !u.capturing) continue;
    u.capturing = false;
    const tile = tileAt(state.map, u)!;
    const b = tile.building;
    if (!b || !capturable(state, player, b)) continue;
    const previousOwner = b.owner;
    b.owner = player;
    events.push({ type: 'captured', at: { x: u.x, y: u.y }, owner: player, previousOwner, building: b.type });
  }
  checkEliminations(state, events);
  if (state.winner !== null || !p.alive) return;

  const income = incomeOf(state, player);
  p.energy += income;
  events.push({ type: 'income', player, amount: income });

  const supplied = new Set<number>();
  for (const u of state.units) {
    if (u.owner !== player) continue;
    u.moved = false;
    u.attacked = false;
    for (const c of u.cargo ?? []) {
      c.moved = false;
      c.attacked = false;
      c.x = u.x;
      c.y = u.y;
    }
    const b = tileAt(state.map, u)!.building;
    const def = UNITS[u.type];
    if (!b || b.owner !== player || !BUILDINGS[b.type].repairs.includes(def.domain)) continue;
    resupply(state, u, events);
    supplied.add(u.id);
    if (u.hp >= MAX_HP) continue;
    const hp = Math.min(REPAIR_HP, MAX_HP - u.hp);
    const cost = Math.ceil(hp * def.cost * REPAIR_COST_FACTOR);
    if (p.energy < cost) continue;
    p.energy -= cost;
    u.hp += hp;
    events.push({ type: 'repaired', unitId: u.id, at: { x: u.x, y: u.y }, hp });
  }
  // Supply vehicles (own and allied) refill adjacent own units.
  for (const s of state.units) {
    if (!allied(state, s.owner, player) || !UNITS[s.type].supplies) continue;
    for (const c of neighbours(s)) {
      const u = unitAt(state, c);
      if (!u || u.owner !== player) continue;
      resupply(state, u, events);
      supplied.add(u.id);
    }
  }
  // Aircraft burn fuel every turn and crash when it runs out.
  if (!state.rules.infiniteFuel) {
    const crashed: Unit[] = [];
    for (const u of state.units) {
      const def = UNITS[u.type];
      if (u.owner !== player || def.fuelUpkeep === 0 || supplied.has(u.id)) continue;
      u.fuel = Math.max(0, u.fuel - def.fuelUpkeep);
      if (u.fuel === 0) crashed.push(u);
    }
    for (const u of crashed) events.push({ type: 'crashed', unitId: u.id, owner: player, at: { x: u.x, y: u.y } });
    if (crashed.length > 0) {
      state.units = state.units.filter((u) => !crashed.includes(u));
      syncFlags(state, events);
      checkEliminations(state, events);
    }
  }
}

function startTurn(state: GameState, events: GameEvent[]): void {
  events.push({ type: 'turn', player: state.current, round: state.round });
  startTurnFor(state, state.current, events);
  // A player can be knocked out at the start of their own turn (lost HQ, crashed aircraft).
  if (state.winner === null && !state.players[state.current]!.alive) advanceTurn(state, events);
}

function startRound(state: GameState, events: GameEvent[]): void {
  events.push({ type: 'turn', player: -1, round: state.round });
  for (const p of state.players) {
    p.ready = false;
    if (p.alive && state.winner === null) startTurnFor(state, p.index, events);
  }
  state.current = state.players.find((p) => p.alive)?.index ?? 0;
}

function markCaptures(state: GameState, player: number): void {
  for (const u of state.units) {
    if (u.owner !== player) continue;
    const b = tileAt(state.map, u)!.building;
    u.capturing = UNITS[u.type].canCapture && capturable(state, player, b);
  }
}

/** Applies the turn limit; returns true when the game ended. */
function checkTurnLimit(state: GameState, events: GameEvent[]): boolean {
  if (state.round <= state.turnLimit) return false;
  const teams = new Map<number, { first: number; score: number }>();
  for (const p of state.players) {
    if (!p.alive) continue;
    const t = teams.get(p.team) ?? { first: p.index, score: 0 };
    t.score += score(state, p.index);
    teams.set(p.team, t);
  }
  let best = -1;
  let bestScore = -1;
  let tie = false;
  for (const t of teams.values()) {
    if (t.score > bestScore) {
      best = t.first;
      bestScore = t.score;
      tie = false;
    } else if (t.score === bestScore) tie = true;
  }
  state.winner = tie ? -1 : best;
  events.push({ type: 'gameOver', winner: state.winner });
  return true;
}

function advanceTurn(state: GameState, events: GameEvent[]): void {
  if (state.winner !== null) return;
  const n = state.players.length;
  let next = state.current;
  let wrapped = false;
  for (let i = 0; i < n; i++) {
    next = (next + 1) % n;
    if (next === 0) wrapped = true;
    if (state.players[next]!.alive) break;
  }
  if (wrapped) state.round++;
  state.current = next;
  state.phase = 'move';
  if (checkTurnLimit(state, events)) return;
  events.push({ type: 'phase', player: next, phase: 'move' });
  startTurn(state, events);
}

/** Simultaneous mode: moves on once every living player is ready. */
function advanceSimultaneous(state: GameState, events: GameEvent[]): void {
  if (state.winner !== null) return;
  const alive = state.players.filter((p) => p.alive);
  if (!alive.every((p) => p.ready)) return;
  if (state.phase === 'move') {
    state.phase = 'attack';
    for (const p of state.players) p.ready = false;
    events.push({ type: 'phase', player: -1, phase: 'attack' });
    return;
  }
  for (const p of alive) markCaptures(state, p.index);
  state.round++;
  state.phase = 'move';
  if (checkTurnLimit(state, events)) return;
  events.push({ type: 'phase', player: -1, phase: 'move' });
  startRound(state, events);
}

// ---------------------------------------------------------------------------
// Actions

function fail(state: GameState, error: string): ActionResult {
  return { ok: false, error, state, events: [] };
}

export function applyAction(input: GameState, player: number, action: Action): ActionResult {
  if (input.winner !== null) return fail(input, 'Das Spiel ist beendet.');
  if (!input.players[player]?.alive) return fail(input, 'Ungültiger Spieler.');

  const state = structuredClone(input);
  const actor = state.players[player]!;
  const events: GameEvent[] = [];
  const simultaneous = state.rules.turnMode === 'simultaneous';

  if (action.type === 'resign') {
    const wasCurrent = state.current === player;
    eliminate(state, player, events);
    checkVictory(state, events);
    if (simultaneous) {
      if (wasCurrent) state.current = state.players.find((p) => p.alive)?.index ?? 0;
      advanceSimultaneous(state, events);
    } else if (wasCurrent && state.winner === null) advanceTurn(state, events);
    state.version++;
    return { ok: true, state, events };
  }

  if (!canAct(state, player)) {
    return fail(input, simultaneous ? 'Du hast diese Phase bereits beendet.' : 'Du bist nicht am Zug.');
  }

  switch (action.type) {
    case 'endPhase': {
      if (simultaneous) {
        actor.ready = true;
        events.push({ type: 'ready', player, phase: state.phase });
        advanceSimultaneous(state, events);
      } else if (state.phase === 'move') {
        state.phase = 'attack';
        events.push({ type: 'phase', player, phase: 'attack' });
      } else {
        markCaptures(state, player);
        advanceTurn(state, events);
      }
      break;
    }
    case 'move': {
      if (state.phase !== 'move') return fail(input, 'Bewegen ist nur in der Bewegungsphase möglich.');
      const unit = state.units.find((u) => u.id === action.unitId);
      if (!unit || unit.owner !== player) return fail(input, 'Einheit nicht gefunden.');
      if (unit.moved) return fail(input, 'Die Einheit hat sich bereits bewegt.');
      if (!inBounds(state.map, action.to)) return fail(input, 'Ziel ausserhalb der Karte.');
      // Plan the path on the player's own view, then execute it against the real state.
      const view = viewFor(state, player);
      const viewUnit = view.units.find((u) => u.id === unit.id)!;
      const nodes = reachable(view, viewUnit);
      const targetIndex = tileIndex(state.map, action.to);
      const node = nodes.get(targetIndex);
      if (!node || !node.canStop || targetIndex === tileIndex(state.map, unit)) {
        return fail(input, maxMove(state, unit) > 0 ? 'Ziel nicht erreichbar.' : 'Kein Treibstoff.');
      }
      const planned = pathTo(state.map, nodes, targetIndex);
      const path: Coord[] = [planned[0]!];
      let ambushed = false;
      for (let i = 1; i < planned.length; i++) {
        const occ = unitAt(state, planned[i]!);
        if (occ && !allied(state, occ.owner, player)) {
          ambushed = true;
          break;
        }
        path.push(planned[i]!);
      }
      const end = path[path.length - 1]!;
      const transport = !ambushed && node.load ? unitAt(state, end) : undefined;
      const boardInto = transport && canLoad(transport, unit) ? transport : undefined;
      if (!boardInto) {
        // After an ambush, back up to the last tile not occupied by a friendly unit.
        while (path.length > 1) {
          const occ = unitAt(state, path[path.length - 1]!);
          if (!occ || occ.id === unit.id) break;
          path.pop();
        }
      }
      const stop = path[path.length - 1]!;
      if (!state.rules.infiniteFuel) {
        const def = UNITS[unit.type];
        let spent = 0;
        for (let i = 1; i < path.length; i++) {
          spent += boardInto && i === path.length - 1 ? 1 : moveCost(tileAt(state.map, path[i]!)!, def);
        }
        unit.fuel = Math.max(0, unit.fuel - spent);
      }
      unit.x = stop.x;
      unit.y = stop.y;
      unit.moved = true;
      unit.capturing = false;
      if (boardInto) {
        unit.attacked = true;
        state.units = state.units.filter((u) => u.id !== unit.id);
        boardInto.cargo = [...(boardInto.cargo ?? []), unit];
        events.push({ type: 'moved', unitId: unit.id, owner: player, path, ambushed, loadedInto: boardInto.id });
      } else {
        events.push({ type: 'moved', unitId: unit.id, owner: player, path, ambushed });
      }
      // Passengers travel with their transport.
      for (const c of unit.cargo ?? []) {
        c.x = unit.x;
        c.y = unit.y;
      }
      if (!boardInto) handleFlags(state, unit, events);
      break;
    }
    case 'unload': {
      if (state.phase !== 'move') return fail(input, 'Entladen ist nur in der Bewegungsphase möglich.');
      const transport = state.units.find((u) => u.id === action.transportId);
      if (!transport || transport.owner !== player || !transport.cargo) return fail(input, 'Transporter nicht gefunden.');
      const passenger = transport.cargo.find((c) => c.id === action.unitId);
      if (!passenger) return fail(input, 'Einheit ist nicht an Bord.');
      if (passenger.moved) return fail(input, 'Die Einheit wurde in diesem Zug verladen.');
      if (!inBounds(state.map, action.to) || distance(transport, action.to) !== 1) return fail(input, 'Ziel muss angrenzen.');
      if (unitAt(state, action.to)) return fail(input, 'Das Feld ist besetzt.');
      if (moveCost(tileAt(state.map, action.to)!, UNITS[passenger.type]) === BLOCKED) {
        return fail(input, 'Die Einheit kann dort nicht abgesetzt werden.');
      }
      transport.cargo = transport.cargo.filter((c) => c.id !== passenger.id);
      passenger.x = action.to.x;
      passenger.y = action.to.y;
      passenger.moved = true;
      passenger.attacked = false;
      state.units.push(passenger);
      events.push({
        type: 'unloaded', unitId: passenger.id, transportId: transport.id, owner: player,
        from: { x: transport.x, y: transport.y }, to: { ...action.to },
      });
      handleFlags(state, passenger, events);
      break;
    }
    case 'attack': {
      if (state.phase !== 'attack') return fail(input, 'Angreifen ist nur in der Angriffsphase möglich.');
      const unit = state.units.find((u) => u.id === action.unitId);
      if (!unit || unit.owner !== player) return fail(input, 'Einheit nicht gefunden.');
      const def = UNITS[unit.type];
      if (unit.attacked) return fail(input, 'Die Einheit hat bereits angegriffen.');
      if (def.indirect && unit.moved) return fail(input, 'Fernkampfeinheiten können nach einer Bewegung nicht feuern.');
      if (!hasAmmo(state, unit)) return fail(input, def.ammo > 0 ? 'Keine Munition.' : 'Diese Einheit ist unbewaffnet.');
      const target = unitAt(state, action.target);
      if (!target || allied(state, target.owner, player)) return fail(input, 'Kein gegnerisches Ziel.');
      if (state.fog && visibility(state, player)[tileIndex(state.map, target)] !== 1) {
        return fail(input, 'Ziel nicht sichtbar.');
      }
      const d = distance(unit, target);
      if (d < def.minRange || d > def.maxRange) return fail(input, 'Ziel ausser Reichweite.');
      if (!canTarget(def, UNITS[target.type])) return fail(input, 'Diese Einheit kann das Ziel nicht bekämpfen.');

      const roll = (): number => {
        const r = nextRandom(state.rng);
        state.rng = r.seed;
        return 1 - DAMAGE_VARIANCE + r.value * 2 * DAMAGE_VARIANCE;
      };
      const damage = clampDamage(rawDamage(unit, target, tileAt(state.map, target)!) * roll(), target);
      if (!state.rules.infiniteAmmo) unit.ammo--;
      target.hp -= damage;
      if (damage > 0) unit.xp += 1;
      let counter = 0;
      if (target.hp > 0 && canCounter(state, unit, target)) {
        counter = clampDamage(rawDamage(target, unit, tileAt(state.map, unit)!) * roll(), unit);
        if (!state.rules.infiniteAmmo) target.ammo--;
        unit.hp -= counter;
        if (counter > 0) target.xp += 1;
      }
      const defenderDestroyed = target.hp <= 0;
      const attackerDestroyed = unit.hp <= 0;
      if (defenderDestroyed) unit.xp += 2;
      if (attackerDestroyed) target.xp += 2;
      unit.attacked = true;
      events.push({
        type: 'attacked', attackerId: unit.id, defenderId: target.id,
        from: { x: unit.x, y: unit.y }, to: { x: target.x, y: target.y },
        damage, counter, attackerDestroyed, defenderDestroyed,
      });
      state.units = state.units.filter((u) => u.hp > 0);
      syncFlags(state, events);
      checkEliminations(state, events);
      if (simultaneous) advanceSimultaneous(state, events);
      break;
    }
    case 'produce': {
      if (state.phase !== 'move') return fail(input, 'Produktion ist nur in der Bewegungsphase möglich.');
      const tile = tileAt(state.map, action.at);
      const def = UNITS[action.unitType];
      if (!def) return fail(input, 'Unbekannter Einheitentyp.');
      if (!tile?.building || tile.building.owner !== player) return fail(input, 'Kein eigenes Gebäude.');
      if (BUILDINGS[tile.building.type].produces !== def.domain) return fail(input, 'Dieses Gebäude kann diese Einheit nicht bauen.');
      if (unitAt(state, action.at)) return fail(input, 'Das Gebäude ist besetzt.');
      if (actor.energy < def.cost) return fail(input, 'Nicht genug Energie.');
      actor.energy -= def.cost;
      const u = newUnit(state, action.unitType, player, action.at);
      u.moved = true;
      u.attacked = true;
      state.units.push(u);
      events.push({ type: 'produced', unitId: u.id, owner: player, unitType: action.unitType, at: { ...action.at } });
      break;
    }
    default:
      return fail(input, 'Unbekannte Aktion.');
  }
  state.version++;
  return { ok: true, state, events };
}

/** Units of `player` that can still do something in the current phase. */
export function readyUnits(state: GameState, player: number): Unit[] {
  return state.units.filter((u) => {
    if (u.owner !== player) return false;
    if (state.phase === 'move') {
      if (u.cargo?.some((c) => !c.moved)) return true;
      return !u.moved && maxMove(state, u) > 0;
    }
    return unitCanAttackNow(state, u);
  });
}
