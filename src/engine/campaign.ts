// Single-player campaign: a sequence of missions with an original story set in
// the Solmara archipelago. The player always commands the Azur League (seat 0).

import type { AiLevel, GameRules } from './types.js';

export interface Mission {
  /** Texts live in the language catalogues: mission.<id>.title/.briefing/.tip/.victory/.oppN. */
  id: string;
  mapId: string;
  seed: number;
  fog: boolean;
  turnLimit: number;
  rules: Partial<GameRules>;
  playerEnergy: number;
  opponents: Array<{ aiLevel: AiLevel; startEnergy: number }>;
}

export const MISSIONS: Mission[] = [
  {
    id: 'm1',
    mapId: 'twin-reef', seed: 11, fog: false, turnLimit: 40,
    rules: { turnMode: 'sequential', infiniteAmmo: true, infiniteFuel: true },
    playerEnergy: 800,
    opponents: [{ aiLevel: 'easy', startEnergy: 400 }],
  },
  {
    id: 'm2',
    mapId: 'random', seed: 4, fog: true, turnLimit: 45,
    rules: { turnMode: 'sequential', infiniteAmmo: false, infiniteFuel: false },
    playerEnergy: 900,
    opponents: [{ aiLevel: 'normal', startEnergy: 600 }],
  },
  {
    id: 'm3',
    mapId: 'split-isles', seed: 7, fog: true, turnLimit: 50,
    rules: { turnMode: 'sequential', infiniteAmmo: false, infiniteFuel: false },
    playerEnergy: 1000,
    opponents: [{ aiLevel: 'normal', startEnergy: 700 }],
  },
  {
    id: 'm4',
    mapId: 'four-winds', seed: 21, fog: true, turnLimit: 50,
    rules: { turnMode: 'sequential', infiniteAmmo: false, infiniteFuel: false },
    playerEnergy: 900,
    opponents: [
      { aiLevel: 'normal', startEnergy: 600 },
      { aiLevel: 'easy', startEnergy: 600 },
    ],
  },
  {
    id: 'm5',
    mapId: 'random', seed: 9, fog: true, turnLimit: 45,
    rules: { turnMode: 'simultaneous', infiniteAmmo: false, infiniteFuel: false },
    playerEnergy: 900,
    opponents: [{ aiLevel: 'hard', startEnergy: 900 }],
  },
  {
    id: 'm6',
    mapId: 'four-winds', seed: 33, fog: true, turnLimit: 60,
    rules: { turnMode: 'sequential', infiniteAmmo: false, infiniteFuel: false },
    playerEnergy: 1000,
    opponents: [
      { aiLevel: 'hard', startEnergy: 900 },
      { aiLevel: 'normal', startEnergy: 900 },
      { aiLevel: 'normal', startEnergy: 900 },
    ],
  },
];

export function missionById(id: string): Mission | undefined {
  return MISSIONS.find((m) => m.id === id);
}

/** Index of the first mission that is not yet completed (all done: MISSIONS.length). */
export function nextMissionIndex(completed: ReadonlySet<string>): number {
  const i = MISSIONS.findIndex((m) => !completed.has(m.id));
  return i < 0 ? MISSIONS.length : i;
}

export function isUnlocked(index: number, completed: ReadonlySet<string>): boolean {
  return index <= nextMissionIndex(completed);
}
