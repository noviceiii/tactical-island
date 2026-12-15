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
  ammo: number;
  fuel: number;
  /** Units carried by a transport (they are not part of GameState.units). */
  cargo?: Unit[];
}

export type AiLevel = 'easy' | 'normal' | 'hard';

export interface Player {
  index: number;
  name: string;
  kind: 'human' | 'ai';
  aiLevel: AiLevel;
  energy: number;
  alive: boolean;
  /** Simultaneous mode: the player has finished the current phase. */
  ready: boolean;
  /** Alliance: players with the same team never fight each other and share vision. */
  team: number;
}

export type Phase = 'move' | 'attack';

export type TurnMode = 'sequential' | 'simultaneous';

/** ffa: everybody against everybody; teams: two teams (seats 1+2 against 3+4). */
export type Alliance = 'ffa' | 'teams';

/** hq: take the enemy HQ; flag: carry the enemy flag to the own HQ. */
export type Objective = 'hq' | 'flag';

export interface GameRules {
  /** sequential: players take turns; simultaneous: all players act in the same phase. */
  turnMode: TurnMode;
  infiniteAmmo: boolean;
  infiniteFuel: boolean;
  alliance: Alliance;
  objective: Objective;
}

export const DEFAULT_RULES: GameRules = {
  turnMode: 'sequential', infiniteAmmo: false, infiniteFuel: false, alliance: 'ffa', objective: 'hq',
};

/** Capture-the-flag: each player's flag starts at their HQ. */
export interface Flag {
  owner: number;
  home: Coord;
  /** Id of the enemy unit carrying the flag, null while it is at home. */
  carrier: number | null;
}

export interface GameState {
  map: GameMap;
  units: Unit[];
  players: Player[];
  current: number;
  phase: Phase;
  round: number;
  turnLimit: number;
  fog: boolean;
  rules: GameRules;
  /** Flags (objective 'flag' only). */
  flags: Flag[];
  /** PRNG state; hidden (0) in player views. */
  rng: number;
  nextUnitId: number;
  /** Winning player index (any member of the winning team), -1 for a draw, null while running. */
  winner: number | null;
  /** Monotonic counter of applied actions, used to order updates. */
  version: number;
}

export type Action =
  | { type: 'move'; unitId: number; to: Coord }
  | { type: 'attack'; unitId: number; target: Coord }
  | { type: 'produce'; at: Coord; unitType: UnitType }
  | { type: 'unload'; transportId: number; unitId: number; to: Coord }
  | { type: 'endPhase' }
  | { type: 'resign' };

export type GameEvent =
  | { type: 'moved'; unitId: number; owner: number; path: Coord[]; ambushed: boolean; loadedInto?: number }
  | { type: 'unloaded'; unitId: number; transportId: number; owner: number; from: Coord; to: Coord }
  | { type: 'resupplied'; unitId: number; at: Coord }
  | { type: 'crashed'; unitId: number; owner: number; at: Coord }
  | { type: 'ready'; player: number; phase: Phase }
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
  /** player = -1: a new simultaneous round for everyone. */
  | { type: 'turn'; player: number; round: number }
  | { type: 'flagTaken'; owner: number; by: number; unitId: number; at: Coord }
  | { type: 'flagReturned'; owner: number }
  | { type: 'flagCaptured'; owner: number; by: number; at: Coord }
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
  /** Overrides GameConfig.startEnergy for this player (campaign handicaps). */
  startEnergy?: number;
  /** Overrides the default team derived from rules.alliance. */
  team?: number;
}

export interface GameConfig {
  map: GameMap;
  players: PlayerSetup[];
  seed: number;
  fog?: boolean;
  turnLimit?: number;
  startEnergy?: number;
  rules?: Partial<GameRules>;
}
