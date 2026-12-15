import type { BuildingType, TerrainType, UnitType } from './data.js';
import type { Coord } from './hex.js';

export interface Building {
  type: BuildingType;
  /** Player index or null for neutral. */
  owner: number | null;
}

export interface Tile {
  terrain: TerrainType;
  building?: Building;
}

export interface GameMap {
  id: string;
  name: string;
  width: number;
  height: number;
  tiles: Tile[];
  /** Number of start positions (player HQs) on the map. */
  players: number;
}

export interface Unit {
  id: number;
  type: UnitType;
  owner: number;
  x: number;
  y: number;
  hp: number;
  xp: number;
  moved: boolean;
  attacked: boolean;
  /** True when the unit ended its last turn on a building it is capturing. */
  capturing: boolean;
}

export type AiLevel = 'easy' | 'normal' | 'hard';

export interface Player {
  index: number;
  name: string;
  kind: 'human' | 'ai';
  aiLevel: AiLevel;
  energy: number;
  alive: boolean;
}

export type Phase = 'move' | 'attack';

export interface GameState {
  map: GameMap;
  units: Unit[];
  players: Player[];
  current: number;
  phase: Phase;
  round: number;
  turnLimit: number;
  fog: boolean;
  /** PRNG state; hidden (0) in player views. */
  rng: number;
  nextUnitId: number;
  /** Winning player index, -1 for a draw, null while running. */
  winner: number | null;
  /** Monotonic counter of applied actions, used to order updates. */
  version: number;
}

export type Action =
  | { type: 'move'; unitId: number; to: Coord }
  | { type: 'attack'; unitId: number; target: Coord }
  | { type: 'produce'; at: Coord; unitType: UnitType }
  | { type: 'endPhase' }
  | { type: 'resign' };

export type GameEvent =
  | { type: 'moved'; unitId: number; owner: number; path: Coord[]; ambushed: boolean }
  | {
      type: 'attacked';
      attackerId: number;
      defenderId: number;
      from: Coord;
      to: Coord;
      damage: number;
      counter: number;
      attackerDestroyed: boolean;
      defenderDestroyed: boolean;
    }
  | { type: 'produced'; unitId: number; owner: number; unitType: UnitType; at: Coord }
  | { type: 'captured'; at: Coord; owner: number; previousOwner: number | null; building: BuildingType }
  | { type: 'repaired'; unitId: number; at: Coord; hp: number }
  | { type: 'income'; player: number; amount: number }
  | { type: 'phase'; player: number; phase: Phase }
  | { type: 'turn'; player: number; round: number }
  | { type: 'eliminated'; player: number }
  | { type: 'gameOver'; winner: number };

export interface ActionResult {
  ok: boolean;
  error?: string;
  state: GameState;
  events: GameEvent[];
}

export interface PlayerSetup {
  name: string;
  kind: 'human' | 'ai';
  aiLevel?: AiLevel;
}

export interface GameConfig {
  map: GameMap;
  players: PlayerSetup[];
  seed: number;
  fog?: boolean;
  turnLimit?: number;
  startEnergy?: number;
}
