// Map definitions and a seeded, symmetric map generator.
//
// Maps are authored as one "part" (half or quadrant) in a one-character-per-tile
// format and mirrored, which keeps start positions fair.
//
//   Terrain:  . plain  = road  f forest  h hills  M mountain  s swamp
//             b beach  ~ shallow  w sea  r reef
//   Owned by the part's player:  H hq  F factory  S shipyard  A airfield  D depot
//   Neutral:  X factory  Y shipyard  Z airfield  O depot
//
// Building tiles use plain as terrain (shipyards: beach).

import { BUILDINGS, TERRAIN, type BuildingType, type TerrainType } from './data.js';
import type { GameMap, Tile } from './types.js';
import { distance, neighbours, type Coord } from './hex.js';
import { Rng, hashString } from './rng.js';

export type Symmetry = 'point' | 'quad';

const TERRAIN_BY_CHAR = new Map<string, TerrainType>(
  (Object.keys(TERRAIN) as TerrainType[]).map((t) => [TERRAIN[t].char, t]),
);

const OWNED_BUILDING_BY_CHAR = new Map<string, BuildingType>(
  (Object.keys(BUILDINGS) as BuildingType[]).map((b) => [BUILDINGS[b].char, b]),
);

const NEUTRAL_BUILDING_BY_CHAR = new Map<string, BuildingType>([
  ['X', 'factory'],
  ['Y', 'shipyard'],
  ['Z', 'airfield'],
  ['O', 'depot'],
]);

function parseCell(ch: string, owner: number): Tile {
  const terrain = TERRAIN_BY_CHAR.get(ch);
  if (terrain) return { terrain };
  const owned = OWNED_BUILDING_BY_CHAR.get(ch);
  if (owned) return { terrain: owned === 'shipyard' ? 'beach' : 'plain', building: { type: owned, owner } };
  const neutral = NEUTRAL_BUILDING_BY_CHAR.get(ch);
  if (neutral) return { terrain: neutral === 'shipyard' ? 'beach' : 'plain', building: { type: neutral, owner: null } };
  throw new Error(`Unknown map character "${ch}"`);
}

/**
 * Builds a full map from a part.
 * - point: part is the left half (W/2 x H); right half is the part rotated by 180°.
 * - quad:  part is the top-left quadrant; mirrored to TR (player 1), BR (2), BL (3).
 */
export function buildSymmetricMap(id: string, name: string, rows: string[], symmetry: Symmetry): GameMap {
  const ph = rows.length;
  const pw = rows[0]?.length ?? 0;
  if (ph === 0 || pw === 0) throw new Error('Empty map part');
  for (const row of rows) if (row.length !== pw) throw new Error(`Map "${id}": inconsistent row length`);

  const width = pw * 2;
  const height = symmetry === 'quad' ? ph * 2 : ph;
  const tiles: Tile[] = new Array(width * height);
  const cell = (px: number, py: number): string => rows[py]![px]!;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let px: number;
      let py: number;
      let owner: number;
      if (symmetry === 'point') {
        if (x < pw) {
          px = x; py = y; owner = 0;
        } else {
          px = width - 1 - x; py = height - 1 - y; owner = 1;
        }
      } else {
        const right = x >= pw;
        const bottom = y >= ph;
        px = right ? width - 1 - x : x;
        py = bottom ? height - 1 - y : y;
        owner = !right && !bottom ? 0 : right && !bottom ? 1 : right && bottom ? 2 : 3;
      }
      tiles[y * width + x] = parseCell(cell(px, py), owner);
    }
  }
  return { id, name, width, height, tiles, players: symmetry === 'quad' ? 4 : 2 };
}

const TWIN_REEF: string[] = [
  'wwwwwwwwwwww',
  'w~~bbbb~~www',
  '~bb.f..b~~ww',
  '~bF..h.fb~~w',
  '~DH.=====.b~',
  '~b..fhh.=.bb',
  '~~bS~bf.=.X.',
  'w~~~~b.h=.f.',
  'ww~~rbf.=...',
  'www~~b.O=hM.',
  'wwww~~b.=...',
  'wwwww~bb=Zb~',
  'wwwwww~~bb~~',
  'wwwwwwwwwwww',
];

const FOUR_WINDS: string[] = [
  'wwwwww~~~www',
  'w~bbb~~b.b~w',
  '~b.F.f~bfh.~',
  '~bDH.=====.~',
  '~b..fhh.f.=b',
  '~~bS~b..M.=.',
  'w~~~~bfO..=.',
  'ww~~rb..hX==',
  'www~~b.f.==Z',
];

// Two islands without a land connection: armies must cross by ferry or helicopter.
const SPLIT_ISLES: string[] = [
  'wwwwwwwwwwww',
  'w~bbbbb~wwww',
  '~b..f.hb~www',
  '~bF.=.fb~www',
  '~DH.=..hb~ww',
  '~b..=f..b~ww',
  '~b.f=.Mb~w~b',
  '~b..=..b~w~Z',
  '~b.f=.fb~www',
  '~b.X=..b~www',
  '~Sb..hbb~www',
  'w~~bbbb~~www',
  'ww~~~~~~wwww',
  'wwwwwwwwwwww',
];

export interface MapInfo {
  id: string;
  name: string;
  /** Allowed player counts. */
  minPlayers: number;
  maxPlayers: number;
  description: string;
}

export const MAP_LIST: MapInfo[] = [
  { id: 'twin-reef', name: 'Zwillingsriff', minPlayers: 2, maxPlayers: 2, description: 'Zwei Inseln, verbunden durch eine schmale Landbrücke.' },
  { id: 'four-winds', name: 'Vier Winde', minPlayers: 2, maxPlayers: 4, description: 'Vier Küsten rund um ein umkämpftes Flugfeld-Zentrum.' },
  { id: 'split-isles', name: 'Getrennte Ufer', minPlayers: 2, maxPlayers: 2, description: 'Zwei Inseln ohne Landverbindung: Fähren und Kraniche entscheiden.' },
  { id: 'random', name: 'Zufallsarchipel', minPlayers: 2, maxPlayers: 4, description: 'Prozedural erzeugte, symmetrische Inselwelt.' },
];

export function getMap(id: string, players: number, seed: number): GameMap {
  switch (id) {
    case 'twin-reef':
      return buildSymmetricMap('twin-reef', 'Zwillingsriff', TWIN_REEF, 'point');
    case 'four-winds':
      return buildSymmetricMap('four-winds', 'Vier Winde', FOUR_WINDS, 'quad');
    case 'split-isles':
      return buildSymmetricMap('split-isles', 'Getrennte Ufer', SPLIT_ISLES, 'point');
    case 'random':
      return generateMap({ players, seed });
    default:
      throw new Error(`Unknown map "${id}"`);
  }
}

// ---------------------------------------------------------------------------
// Generator

export interface GeneratorOptions {
  players: number;
  seed: number;
  /** Width/height of the generated part; defaults depend on the symmetry. */
  partWidth?: number;
  partHeight?: number;
}

function valueNoise(rng: Rng, w: number, h: number, cell: number): (x: number, y: number) => number {
  const gw = Math.ceil(w / cell) + 2;
  const gh = Math.ceil(h / cell) + 2;
  const grid: number[] = [];
  for (let i = 0; i < gw * gh; i++) grid.push(rng.next());
  const at = (gx: number, gy: number): number => grid[gy * gw + gx]!;
  const smooth = (t: number): number => t * t * (3 - 2 * t);
  return (x, y) => {
    const fx = x / cell;
    const fy = y / cell;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = smooth(fx - x0);
    const ty = smooth(fy - y0);
    const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
    const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
    return a + (b - a) * ty;
  };
}

/** Walks from a to b over offset coords, returning every step (inclusive). */
function hexLine(a: Coord, b: Coord): Coord[] {
  const out: Coord[] = [{ ...a }];
  let cur = { ...a };
  let guard = 0;
  while ((cur.x !== b.x || cur.y !== b.y) && guard++ < 500) {
    let best = cur;
    let bestD = Number.POSITIVE_INFINITY;
    for (const n of neighbours(cur)) {
      const d = distance(n, b);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    cur = best;
    out.push({ ...cur });
  }
  return out;
}

/**
 * Generates a symmetric archipelago. 2 players use point symmetry; 3–4 players use
 * quad symmetry (with 3 players the fourth start becomes neutral at game creation).
 */
export function generateMap(opts: GeneratorOptions): GameMap {
  const symmetry: Symmetry = opts.players <= 2 ? 'point' : 'quad';
  const pw = opts.partWidth ?? (symmetry === 'point' ? 13 : 13);
  const ph = opts.partHeight ?? (symmetry === 'point' ? 16 : 10);
  const rng = new Rng(hashString(`map:${opts.seed}:${opts.players}`));
  const height = valueNoise(rng, pw, ph, 3.5);
  const detail = valueNoise(rng, pw, ph, 2);

  const grid: string[][] = [];
  // Centre of the full map in part coordinates (the seam).
  const centre: Coord = symmetry === 'point' ? { x: pw - 1, y: Math.floor(ph / 2) } : { x: pw - 1, y: ph - 1 };
  const hq: Coord = symmetry === 'point'
    ? { x: 2 + rng.int(0, 1), y: 2 + rng.int(0, Math.max(0, ph - 5)) }
    : { x: 2 + rng.int(0, 1), y: 2 + rng.int(0, 1) };

  for (let y = 0; y < ph; y++) {
    const row: string[] = [];
    for (let x = 0; x < pw; x++) {
      const p = { x, y };
      const dHq = distance(p, hq);
      const dCentre = distance(p, centre);
      let v = height(x, y) * 0.55 + 0.2;
      v += Math.max(0, 1 - dHq / 6) * 0.45;
      v += Math.max(0, 1 - dCentre / 6) * 0.35;
      const edge = Math.min(x, y, symmetry === 'point' ? ph - 1 - y : Number.POSITIVE_INFINITY);
      if (edge === 0) v -= 0.5;
      else if (edge === 1) v -= 0.15;
      let ch: string;
      if (v < 0.42) ch = 'w';
      else if (v < 0.5) ch = '~';
      else if (v < 0.55) ch = 'b';
      else {
        const d = detail(x, y);
        if (v > 0.95 && d > 0.55) ch = 'M';
        else if (d > 0.72) ch = 'h';
        else if (d > 0.55) ch = 'f';
        else if (d < 0.12) ch = 's';
        else ch = '.';
      }
      if (ch === 'w' && rng.next() < 0.04) ch = 'r';
      row.push(ch);
    }
    grid.push(row);
  }

  const set = (c: Coord, ch: string): void => {
    if (c.x >= 0 && c.y >= 0 && c.x < pw && c.y < ph) grid[c.y]![c.x] = ch;
  };
  const get = (c: Coord): string | undefined =>
    c.x >= 0 && c.y >= 0 && c.x < pw && c.y < ph ? grid[c.y]![c.x] : undefined;
  const isLand = (ch: string | undefined): boolean => ch !== undefined && !['w', '~', 'r'].includes(ch);
  const isFree = (ch: string | undefined): boolean => ch !== undefined && TERRAIN_BY_CHAR.has(ch);

  // Home island: guaranteed land around the HQ.
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const d = distance({ x, y }, hq);
      if (d <= 2 && !isLand(get({ x, y }))) set({ x, y }, '.');
    }
  }

  // Roads from the HQ to the seam; both seam tiles for point symmetry so halves connect.
  const roadTargets: Coord[] = symmetry === 'point'
    ? [centre, { x: pw - 1, y: ph - 1 - centre.y }]
    : [centre, { x: pw - 1, y: Math.floor(ph / 2) }, { x: Math.floor(pw / 2), y: ph - 1 }];
  for (const target of roadTargets) {
    for (const c of hexLine(hq, target)) if (!(c.x === hq.x && c.y === hq.y)) set(c, '=');
  }

  // Owned buildings around the HQ.
  set(hq, 'H');
  const homeRing = neighbours(hq).filter((c) => get(c) !== undefined && isFree(get(c)));
  const factory = homeRing.find((c) => get(c) !== '=') ?? homeRing[0];
  if (factory) set(factory, 'F');

  const placeNear = (origin: Coord, minD: number, maxD: number, ch: string, accept: (c: Coord) => boolean): boolean => {
    const candidates: Coord[] = [];
    for (let y = 0; y < ph; y++) {
      for (let x = 0; x < pw; x++) {
        const c = { x, y };
        const d = distance(c, origin);
        if (d >= minD && d <= maxD && isFree(get(c)) && isLand(get(c)) && get(c) !== '=' && accept(c)) candidates.push(c);
      }
    }
    if (candidates.length === 0) return false;
    set(rng.pick(candidates), ch);
    return true;
  };
  const nextToWater = (c: Coord): boolean =>
    neighbours(c).some((n) => get(n) === '~' || get(n) === 'w');
  const awayFromBuildings = (c: Coord): boolean =>
    neighbours(c).every((n) => isFree(get(n)) || get(n) === undefined);

  placeNear(hq, 2, 4, 'D', awayFromBuildings);
  placeNear(hq, 1, 6, 'S', (c) => nextToWater(c) && awayFromBuildings(c));

  // Neutral buildings, biased towards the centre.
  const midway: Coord = { x: Math.round((hq.x + centre.x) / 2), y: Math.round((hq.y + centre.y) / 2) };
  placeNear(midway, 0, 4, 'X', awayFromBuildings);
  placeNear(centre, 1, 5, 'X', awayFromBuildings);
  placeNear(midway, 0, 5, 'O', awayFromBuildings);
  placeNear(centre, 0, 4, 'O', awayFromBuildings);
  placeNear(centre, 0, 4, 'Z', awayFromBuildings);
  placeNear(centre, 2, 7, 'Y', (c) => nextToWater(c) && awayFromBuildings(c));

  const rows = grid.map((r) => r.join(''));
  const map = buildSymmetricMap('random', `Zufallsarchipel #${opts.seed}`, rows, symmetry);
  repairMap(map);
  return map;
}

/**
 * Mirroring an odd-r hex grid is only exact for 180° rotation, so the quad layout
 * can shift neighbourhoods slightly at the seams. This pass fixes the two
 * properties the rules depend on: shipyards touch water, and all HQs are
 * connected over land.
 */
export function repairMap(map: GameMap): void {
  const isWater = (t: Tile | undefined): boolean =>
    !!t && !t.building && (t.terrain === 'sea' || t.terrain === 'shallow' || t.terrain === 'reef');
  map.tiles.forEach((t, i) => {
    if (t.building?.type !== 'shipyard') return;
    const c = { x: i % map.width, y: Math.floor(i / map.width) };
    if (!neighbours(c).some((n) => isWater(tileAt(map, n)))) {
      t.building.type = 'depot';
      t.terrain = 'plain';
    }
  });
  const hqs: Coord[] = [];
  map.tiles.forEach((t, i) => {
    if (t.building?.type === 'hq') hqs.push({ x: i % map.width, y: Math.floor(i / map.width) });
  });
  const walkable = (t: Tile): boolean => !!t.building || !['sea', 'shallow', 'reef', 'mountain', 'swamp'].includes(t.terrain);
  const connected = (a: Coord, b: Coord): boolean => {
    const start = a.y * map.width + a.x;
    const goal = b.y * map.width + b.x;
    const seen = new Set<number>([start]);
    const queue = [start];
    while (queue.length > 0) {
      const i = queue.shift()!;
      if (i === goal) return true;
      for (const n of neighbours({ x: i % map.width, y: Math.floor(i / map.width) })) {
        const t = tileAt(map, n);
        const ni = n.y * map.width + n.x;
        if (!t || seen.has(ni) || !walkable(t)) continue;
        seen.add(ni);
        queue.push(ni);
      }
    }
    return false;
  };
  for (let i = 1; i < hqs.length; i++) {
    const a = hqs[0]!;
    const b = hqs[i]!;
    if (connected(a, b)) continue;
    for (const c of hexLine(a, b)) {
      const t = tileAt(map, c);
      if (t && !t.building && !walkable(t)) t.terrain = 'road';
    }
  }
}

/** Tile accessor with bounds checking. */
export function tileAt(map: GameMap, c: Coord): Tile | undefined {
  if (c.x < 0 || c.y < 0 || c.x >= map.width || c.y >= map.height) return undefined;
  return map.tiles[c.y * map.width + c.x];
}

export function inBounds(map: GameMap, c: Coord): boolean {
  return c.x >= 0 && c.y >= 0 && c.x < map.width && c.y < map.height;
}
