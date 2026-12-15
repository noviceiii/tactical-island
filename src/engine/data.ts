// Static game data: terrain, buildings and unit types.
// All names and values are original to Tactical Island.

export type TerrainType =
  | 'plain' | 'road' | 'forest' | 'hills' | 'mountain' | 'swamp'
  | 'beach' | 'shallow' | 'sea' | 'reef';

export type BuildingType = 'hq' | 'factory' | 'shipyard' | 'airfield' | 'depot';

export type MoveType = 'foot' | 'wheel' | 'track' | 'air' | 'sea';

export type Domain = 'land' | 'air' | 'sea';

export type ArmorClass = 'infantry' | 'light' | 'armor' | 'air' | 'naval';

export type UnitType =
  | 'ranger' | 'scout' | 'lynx' | 'bastion' | 'mortar'
  | 'flak' | 'dragonfly' | 'falcon' | 'cutter' | 'frigate'
  | 'supply' | 'ferry' | 'crane';

/** Impassable marker for movement costs. */
export const BLOCKED = Number.POSITIVE_INFINITY;

export interface TerrainDef {
  /** Damage reduction for land and sea units standing here (0..1). */
  cover: number;
  /** Extra vision for land units standing here. */
  visionBonus: number;
  moveCost: Record<MoveType, number>;
  /** Character used by the ASCII map format. */
  char: string;
}

const B = BLOCKED;

export const TERRAIN: Record<TerrainType, TerrainDef> = {
  plain:    { cover: 0.1,  visionBonus: 0, char: '.', moveCost: { foot: 1, wheel: 1, track: 1, air: 1, sea: B } },
  road:     { cover: 0,    visionBonus: 0, char: '=', moveCost: { foot: 1, wheel: 1, track: 1, air: 1, sea: B } },
  forest:   { cover: 0.3,  visionBonus: 0, char: 'f', moveCost: { foot: 1, wheel: 3, track: 2, air: 1, sea: B } },
  hills:    { cover: 0.25, visionBonus: 1, char: 'h', moveCost: { foot: 2, wheel: 3, track: 2, air: 1, sea: B } },
  mountain: { cover: 0.45, visionBonus: 2, char: 'M', moveCost: { foot: 3, wheel: B, track: B, air: 1, sea: B } },
  swamp:    { cover: 0,    visionBonus: 0, char: 's', moveCost: { foot: 2, wheel: B, track: 3, air: 1, sea: B } },
  beach:    { cover: 0.05, visionBonus: 0, char: 'b', moveCost: { foot: 1, wheel: 2, track: 1, air: 1, sea: B } },
  shallow:  { cover: 0,   visionBonus: 0, char: '~', moveCost: { foot: B, wheel: B, track: B, air: 1, sea: 1 } },
  sea:      { cover: 0,    visionBonus: 0, char: 'w', moveCost: { foot: B, wheel: B, track: B, air: 1, sea: 1 } },
  reef:     { cover: 0.15, visionBonus: 0, char: 'r', moveCost: { foot: B, wheel: B, track: B, air: 1, sea: 2 } },
};

export interface BuildingDef {
  income: number;
  cover: number;
  /** Domain of units this building can produce, if any. */
  produces: Domain | null;
  /** Domains of units repaired here at the start of the owner's turn. */
  repairs: Domain[];
  /** Whether sea units may enter the tile. */
  seaAccess: boolean;
  char: string;
}

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  hq:       { income: 200, cover: 0.45, produces: null,   repairs: ['land'],        seaAccess: false, char: 'H' },
  factory:  { income: 100, cover: 0.35, produces: 'land', repairs: ['land'],        seaAccess: false, char: 'F' },
  shipyard: { income: 100, cover: 0.25, produces: 'sea',  repairs: ['sea'],         seaAccess: true,  char: 'S' },
  airfield: { income: 100, cover: 0.25, produces: 'air',  repairs: ['air'],         seaAccess: false, char: 'A' },
  depot:    { income: 150, cover: 0.35, produces: null,   repairs: ['land', 'air'], seaAccess: false, char: 'D' },
};

export interface UnitDef {
  short: string;
  cost: number;
  move: number;
  moveType: MoveType;
  domain: Domain;
  armor: ArmorClass;
  vision: number;
  minRange: number;
  maxRange: number;
  /** Ranged units may not attack after moving and get no counterattack. */
  indirect: boolean;
  /** Base damage in percent of a full-health target, per armor class. 0 = cannot attack. */
  attack: Record<ArmorClass, number>;
  /** Multiplier applied to incoming damage (lower = tougher). */
  toughness: number;
  canCapture: boolean;
  /** Maximum ammunition; 0 for unarmed units. */
  ammo: number;
  /** Maximum fuel; movement costs fuel equal to its movement cost. */
  fuel: number;
  /** Fuel lost at the start of each own turn (aircraft must land to refuel). */
  fuelUpkeep: number;
  /** Transport capacity and accepted movement types of passengers. */
  transport?: { capacity: number; accepts: MoveType[] };
  /** Resupplies adjacent friendly units at the start of each own turn. */
  supplies?: boolean;
}

export const UNITS: Record<UnitType, UnitDef> = {
  ranger: {
    short: 'RGR',
    cost: 100, move: 3, moveType: 'foot', domain: 'land', armor: 'infantry', vision: 2, minRange: 1, maxRange: 1, indirect: false,
    attack: { infantry: 55, light: 25, armor: 10, air: 8, naval: 0 }, toughness: 1, canCapture: true,
    ammo: 9, fuel: 60, fuelUpkeep: 0,
  },
  scout: {
    short: 'SPH',
    cost: 200, move: 7, moveType: 'wheel', domain: 'land', armor: 'light', vision: 4, minRange: 1, maxRange: 1, indirect: false,
    attack: { infantry: 60, light: 30, armor: 10, air: 0, naval: 0 }, toughness: 1, canCapture: false,
    ammo: 8, fuel: 50, fuelUpkeep: 0,
  },
  lynx: {
    short: 'LNX',
    cost: 350, move: 6, moveType: 'track', domain: 'land', armor: 'armor', vision: 3, minRange: 1, maxRange: 1, indirect: false,
    attack: { infantry: 70, light: 60, armor: 45, air: 0, naval: 15 }, toughness: 0.85, canCapture: false,
    ammo: 6, fuel: 50, fuelUpkeep: 0,
  },
  bastion: {
    short: 'BST',
    cost: 600, move: 4, moveType: 'track', domain: 'land', armor: 'armor', vision: 2, minRange: 1, maxRange: 1, indirect: false,
    attack: { infantry: 85, light: 85, armor: 70, air: 0, naval: 25 }, toughness: 0.65, canCapture: false,
    ammo: 5, fuel: 40, fuelUpkeep: 0,
  },
  mortar: {
    short: 'MRS',
    cost: 450, move: 4, moveType: 'track', domain: 'land', armor: 'light', vision: 2, minRange: 2, maxRange: 3, indirect: true,
    attack: { infantry: 80, light: 75, armor: 55, air: 0, naval: 50 }, toughness: 1, canCapture: false,
    ammo: 4, fuel: 40, fuelUpkeep: 0,
  },
  flak: {
    short: 'FLA',
    cost: 300, move: 5, moveType: 'track', domain: 'land', armor: 'light', vision: 3, minRange: 1, maxRange: 1, indirect: false,
    attack: { infantry: 50, light: 30, armor: 10, air: 95, naval: 0 }, toughness: 0.9, canCapture: false,
    ammo: 6, fuel: 50, fuelUpkeep: 0,
  },
  dragonfly: {
    short: 'LIB',
    cost: 650, move: 6, moveType: 'air', domain: 'air', armor: 'air', vision: 3, minRange: 1, maxRange: 1, indirect: false,
    attack: { infantry: 70, light: 65, armor: 50, air: 15, naval: 50 }, toughness: 0.9, canCapture: false,
    ammo: 5, fuel: 30, fuelUpkeep: 3,
  },
  falcon: {
    short: 'FLC',
    cost: 550, move: 9, moveType: 'air', domain: 'air', armor: 'air', vision: 4, minRange: 1, maxRange: 1, indirect: false,
    attack: { infantry: 0, light: 0, armor: 0, air: 90, naval: 0 }, toughness: 0.9, canCapture: false,
    ammo: 5, fuel: 36, fuelUpkeep: 4,
  },
  cutter: {
    short: 'KTR',
    cost: 300, move: 7, moveType: 'sea', domain: 'sea', armor: 'naval', vision: 3, minRange: 1, maxRange: 1, indirect: false,
    attack: { infantry: 40, light: 35, armor: 20, air: 40, naval: 50 }, toughness: 0.9, canCapture: false,
    ammo: 6, fuel: 60, fuelUpkeep: 0,
  },
  frigate: {
    short: 'FRG',
    cost: 800, move: 5, moveType: 'sea', domain: 'sea', armor: 'naval', vision: 3, minRange: 2, maxRange: 4, indirect: true,
    attack: { infantry: 75, light: 75, armor: 60, air: 0, naval: 80 }, toughness: 0.7, canCapture: false,
    ammo: 4, fuel: 60, fuelUpkeep: 0,
  },
  supply: {
    short: 'VSG',
    cost: 250, move: 6, moveType: 'wheel', domain: 'land', armor: 'light', vision: 2, minRange: 1, maxRange: 1, indirect: false,
    attack: { infantry: 0, light: 0, armor: 0, air: 0, naval: 0 }, toughness: 1, canCapture: false,
    ammo: 0, fuel: 70, fuelUpkeep: 0, supplies: true,
  },
  ferry: {
    short: 'FHR',
    cost: 300, move: 6, moveType: 'sea', domain: 'sea', armor: 'naval', vision: 2, minRange: 1, maxRange: 1, indirect: false,
    attack: { infantry: 0, light: 0, armor: 0, air: 0, naval: 0 }, toughness: 0.9, canCapture: false,
    ammo: 0, fuel: 70, fuelUpkeep: 0, transport: { capacity: 2, accepts: ['foot', 'wheel', 'track'] },
  },
  crane: {
    short: 'KRN',
    cost: 400, move: 7, moveType: 'air', domain: 'air', armor: 'air', vision: 2, minRange: 1, maxRange: 1, indirect: false,
    attack: { infantry: 0, light: 0, armor: 0, air: 0, naval: 0 }, toughness: 0.9, canCapture: false,
    ammo: 0, fuel: 40, fuelUpkeep: 3, transport: { capacity: 1, accepts: ['foot', 'wheel'] },
  },
};

export const UNIT_TYPES = Object.keys(UNITS) as UnitType[];

export const MAX_HP = 10;
export const START_ENERGY = 600;
export const REPAIR_HP = 2;
/** Repair cost per HP as a fraction of the unit's cost. */
export const REPAIR_COST_FACTOR = 0.1;
export const XP_LEVELS = [3, 6, 10] as const;
export const VETERAN_BONUS = 0.1;
export const DEFAULT_TURN_LIMIT = 60;
/** Units at or below this share of ammo/fuel count as low on supplies. */
export const LOW_SUPPLY = 0.3;

export const FACTION_NAMES = ['Azur', 'Karmin', 'Smaragd', 'Ocker'] as const;

export function veteranLevel(xp: number): number {
  let level = 0;
  for (const threshold of XP_LEVELS) if (xp >= threshold) level++;
  return level;
}
