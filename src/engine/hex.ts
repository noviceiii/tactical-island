// Hex grid helpers for a pointy-top "odd-r" offset layout.
// Odd rows are shifted half a hex to the right.

export interface Coord {
  x: number;
  y: number;
}

interface Cube {
  q: number;
  r: number;
  s: number;
}

const EVEN_ROW_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1],
];
const ODD_ROW_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1],
];

export function toCube(c: Coord): Cube {
  const q = c.x - (c.y - (c.y & 1)) / 2;
  const r = c.y;
  return { q, r, s: -q - r };
}

export function fromCube(cube: Cube): Coord {
  const x = cube.q + (cube.r - (cube.r & 1)) / 2;
  return { x: x + 0, y: cube.r + 0 }; // "+ 0" normalises -0
}

export function distance(a: Coord, b: Coord): number {
  const ca = toCube(a);
  const cb = toCube(b);
  return Math.max(Math.abs(ca.q - cb.q), Math.abs(ca.r - cb.r), Math.abs(ca.s - cb.s));
}

/** Neighbours without bounds checking. */
export function neighbours(c: Coord): Coord[] {
  const dirs = c.y & 1 ? ODD_ROW_DIRS : EVEN_ROW_DIRS;
  return dirs.map(([dx, dy]) => ({ x: c.x + dx, y: c.y + dy }));
}

export function sameCoord(a: Coord, b: Coord): boolean {
  return a.x === b.x && a.y === b.y;
}

/** All coordinates within `radius` of `center` (without bounds checking). */
export function ring(center: Coord, minRadius: number, maxRadius: number): Coord[] {
  const out: Coord[] = [];
  const c = toCube(center);
  for (let dq = -maxRadius; dq <= maxRadius; dq++) {
    for (let dr = Math.max(-maxRadius, -dq - maxRadius); dr <= Math.min(maxRadius, -dq + maxRadius); dr++) {
      const d = Math.max(Math.abs(dq), Math.abs(dr), Math.abs(-dq - dr));
      if (d < minRadius) continue;
      out.push(fromCube({ q: c.q + dq, r: c.r + dr, s: -(c.q + dq) - (c.r + dr) }));
    }
  }
  return out;
}

/** Pixel center of a hex for a given hex "size" (center-to-corner radius). */
export function hexToPixel(c: Coord, size: number): { px: number; py: number } {
  const w = Math.sqrt(3) * size;
  return { px: w * (c.x + 0.5 * (c.y & 1)) + w / 2, py: size * 1.5 * c.y + size };
}

/** Inverse of hexToPixel, rounding to the nearest hex. */
export function pixelToHex(px: number, py: number, size: number): Coord {
  const x = px - (Math.sqrt(3) * size) / 2;
  const y = py - size;
  const q = ((Math.sqrt(3) / 3) * x - (1 / 3) * y) / size;
  const r = ((2 / 3) * y) / size;
  return fromCube(cubeRound(q, r, -q - r));
}

function cubeRound(fq: number, fr: number, fs: number): Cube {
  let q = Math.round(fq);
  let r = Math.round(fr);
  let s = Math.round(fs);
  const dq = Math.abs(q - fq);
  const dr = Math.abs(r - fr);
  const ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  else s = -q - r;
  return { q, r, s };
}
