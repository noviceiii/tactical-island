// Single-player campaign: a sequence of missions with an original story set in
// the Solmara archipelago. The player always commands the Azur League (seat 0).

import type { AiLevel, GameRules } from './types.js';

export interface Mission {
  id: string;
  title: string;
  /** Short story text shown before the mission. */
  briefing: string;
  /** Hint about the mechanic the mission introduces. */
  tip: string;
  victory: string;
  mapId: string;
  seed: number;
  fog: boolean;
  turnLimit: number;
  rules: Partial<GameRules>;
  playerEnergy: number;
  opponents: Array<{ name: string; aiLevel: AiLevel; startEnergy: number }>;
}

export const CAMPAIGN_TITLE = 'Die Lichter von Solmara';

export const MISSIONS: Mission[] = [
  {
    id: 'm1',
    title: '1 · Landung im Morgengrauen',
    briefing:
      'Seit der Sturmnacht sind die Leuchtfeuer von Solmara erloschen. Das Karmin-Syndikat nutzt die Dunkelheit, '
      + 'um die Energiequellen des Archipels an sich zu reissen. Als Kommandantin des Azur-Bunds landest du auf dem Zwillingsriff. '
      + 'Sichere die Landbrücke und nimm das Hauptquartier des Syndikats ein.',
    tip: 'Ranger erobern Gebäude. Mehr Gebäude bedeuten mehr Energie für neue Einheiten.',
    victory: 'Das Zwillingsriff gehört dem Bund. Am Horizont flackert das erste Leuchtfeuer wieder auf.',
    mapId: 'twin-reef', seed: 11, fog: false, turnLimit: 40,
    rules: { turnMode: 'sequential', infiniteAmmo: true, infiniteFuel: true },
    playerEnergy: 800,
    opponents: [{ name: 'Syndikat-Vorposten', aiLevel: 'easy', startEnergy: 400 }],
  },
  {
    id: 'm2',
    title: '2 · Nachschublinien',
    briefing:
      'Das Syndikat hat sich im Inselinneren eingegraben. Unsere Panzer verbrauchen Treibstoff, unsere Geschütze Munition. '
      + 'Halte die Versorgung aufrecht: Depots, Fabriken und Versorger füllen deine Truppen wieder auf.',
    tip: 'Ein Versorger füllt zu Beginn deines Zuges alle angrenzenden Einheiten auf. Flugzeuge stürzen ohne Treibstoff ab.',
    victory: 'Die Versorgungsrouten stehen. Das zweite Leuchtfeuer brennt.',
    mapId: 'random', seed: 4, fog: true, turnLimit: 45,
    rules: { turnMode: 'sequential', infiniteAmmo: false, infiniteFuel: false },
    playerEnergy: 900,
    opponents: [{ name: 'Syndikat-Garnison', aiLevel: 'normal', startEnergy: 600 }],
  },
  {
    id: 'm3',
    title: '3 · Über das Wasser',
    briefing:
      'Zwischen uns und der Feste des Syndikats liegt offenes Meer. Kein Panzer kommt trockenen Fusses hinüber. '
      + 'Baue Fähren in der Werft oder Kraniche auf dem Flugfeld und setze deine Truppen am feindlichen Ufer ab.',
    tip: 'Ziehe eine Landeinheit auf eine eigene Fähre, um sie zu verladen. Im nächsten Zug kannst du sie an Land absetzen.',
    victory: 'Die Überfahrt ist geglückt. Das Syndikat weicht nach Süden aus.',
    mapId: 'split-isles', seed: 7, fog: true, turnLimit: 50,
    rules: { turnMode: 'sequential', infiniteAmmo: false, infiniteFuel: false },
    playerEnergy: 1000,
    opponents: [{ name: 'Syndikat-Flotte', aiLevel: 'normal', startEnergy: 700 }],
  },
  {
    id: 'm4',
    title: '4 · Zangenangriff',
    briefing:
      'Zwei Fraktionen des Syndikats rücken von verschiedenen Küsten gegen dich vor. Sie misstrauen sich gegenseitig, '
      + 'doch beide wollen das zentrale Flugfeld. Nutze ihre Rivalität und halte durch.',
    tip: 'Alle Gegner kämpfen auch untereinander. Lass sie sich schwächen, bevor du zuschlägst.',
    victory: 'Beide Flügel sind gebrochen. Vier Leuchtfeuer leuchten wieder über Solmara.',
    mapId: 'four-winds', seed: 21, fog: true, turnLimit: 50,
    rules: { turnMode: 'sequential', infiniteAmmo: false, infiniteFuel: false },
    playerEnergy: 900,
    opponents: [
      { name: 'Syndikat Nord', aiLevel: 'normal', startEnergy: 600 },
      { name: 'Syndikat Ost', aiLevel: 'easy', startEnergy: 600 },
    ],
  },
  {
    id: 'm5',
    title: '5 · Gleichzeitiges Feuer',
    briefing:
      'Die Kommandantin des Syndikats, Admiral Kessel, lässt keine Pausen mehr zu: Ab jetzt bewegen sich alle Armeen gleichzeitig. '
      + 'Wer zögert, verliert die Initiative.',
    tip: 'Im gleichzeitigen Modus handeln alle Spieler in derselben Phase. Die Phase endet, wenn alle bereit sind.',
    victory: 'Kessels Vorhut ist zerschlagen. Nur noch die Zitadelle von Kap Ventor steht.',
    mapId: 'random', seed: 9, fog: true, turnLimit: 45,
    rules: { turnMode: 'simultaneous', infiniteAmmo: false, infiniteFuel: false },
    playerEnergy: 900,
    opponents: [{ name: 'Admiral Kessel', aiLevel: 'hard', startEnergy: 900 }],
  },
  {
    id: 'm6',
    title: '6 · Die letzte Zitadelle',
    briefing:
      'Kap Ventor. Hier liegt das grosse Leuchtfeuer, das alle Inseln verbindet. Drei Syndikatsarmeen verteidigen es '
      + 'und sie haben mehr Energie als du. Dies ist die Entscheidungsschlacht um Solmara.',
    tip: 'Sichere früh Depots und Fabriken. Veteranen kämpfen 10 % stärker pro Stern.',
    victory: 'Das grosse Leuchtfeuer brennt. Solmara ist frei. Danke, Kommandantin.',
    mapId: 'four-winds', seed: 33, fog: true, turnLimit: 60,
    rules: { turnMode: 'sequential', infiniteAmmo: false, infiniteFuel: false },
    playerEnergy: 1000,
    opponents: [
      { name: 'Zitadelle Nord', aiLevel: 'hard', startEnergy: 900 },
      { name: 'Zitadelle Süd', aiLevel: 'normal', startEnergy: 900 },
      { name: 'Zitadelle West', aiLevel: 'normal', startEnergy: 900 },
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
