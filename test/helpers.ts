import type { BuildingType, TerrainType, UnitType } from '../src/engine/data.js';
import { TERRAIN } from '../src/engine/data.js';
import type { GameMap, GameState, Tile, Unit } from '../src/engine/types.js';
import { createGame } from '../src/engine/rules.js';

const BY_CHAR = new Map<string, TerrainType>(
  (Object.keys(TERRAIN) as TerrainType[]).map((t) => [TERRAIN[t].char, t]),
);

/** Builds a map from terrain rows plus explicit buildings. */
export function makeMap(
  rows: string[],
  buildings: Array<{ x: number; y: number; type: BuildingType; owner: number | null }>,
  players = 2,
): GameMap {
  const width = rows[0]!.length;
  const tiles: Tile[] = [];
  for (const row of rows) {
    for (const ch of row) {
      const terrain = BY_CHAR.get(ch);
      if (!terrain) throw new Error(`bad char ${ch}`);
      tiles.push({ terrain });
    }
  }
  for (const b of buildings) tiles[b.y * width + b.x]!.building = { type: b.type, owner: b.owner };
  return { id: 'test', name: 'Test', width, height: rows.length, tiles, players };
}

/** A 10x6 plain map with HQs at (0,0) and (9,5) and no starting units. */
export function emptyGame(opts: { fog?: boolean; rows?: string[] } = {}): GameState {
  const rows = opts.rows ?? Array.from({ length: 6 }, () => '..........');
  const map = makeMap(rows, [
    { x: 0, y: 0, type: 'hq', owner: 0 },
    { x: 1, y: 0, type: 'factory', owner: 0 },
    { x: rows[0]!.length - 1, y: rows.length - 1, type: 'hq', owner: 1 },
    { x: rows[0]!.length - 2, y: rows.length - 1, type: 'factory', owner: 1 },
  ]);
  const state = createGame({
    map,
    seed: 42,
    fog: opts.fog ?? false,
    players: [
      { name: 'A', kind: 'human' },
      { name: 'B', kind: 'human' },
    ],
  });
  state.units = [];
  return state;
}

export function addUnit(state: GameState, type: UnitType, owner: number, x: number, y: number, extra: Partial<Unit> = {}): Unit {
  const u: Unit = {
    id: state.nextUnitId++, type, owner, x, y, hp: 10, xp: 0, moved: false, attacked: false, capturing: false, ...extra,
  };
  state.units.push(u);
  return u;
}
