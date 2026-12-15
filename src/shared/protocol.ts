// WebSocket protocol between browser and server, with runtime validation
// of everything the client sends.

import { UNIT_TYPES, type UnitType } from '../engine/data.js';
import type { Action, AiLevel, GameEvent, GameRules, GameState } from '../engine/types.js';

export type SlotKind = 'open' | 'human' | 'ai';

export interface SlotInfo {
  seat: number;
  kind: SlotKind;
  name: string;
  aiLevel: AiLevel;
  connected: boolean;
}

export interface LobbyInfo {
  code: string;
  hostSeat: number;
  mapId: string;
  fog: boolean;
  rules: GameRules;
  seed: number;
  slots: SlotInfo[];
  started: boolean;
}

export type ClientMessage =
  | { t: 'create'; name: string; players: number }
  | { t: 'join'; code: string; name: string }
  | { t: 'resume'; code: string; token: string }
  | { t: 'setSlot'; seat: number; kind: 'open' | 'ai'; aiLevel: AiLevel }
  | { t: 'setOptions'; mapId: string; fog: boolean; players: number; rules: GameRules }
  | { t: 'start' }
  | { t: 'action'; action: Action }
  | { t: 'chat'; text: string }
  | { t: 'leave' };

export type ServerMessage =
  | { t: 'welcome'; code: string; token: string; seat: number }
  | { t: 'lobby'; lobby: LobbyInfo }
  | { t: 'game'; view: GameState; events: GameEvent[]; seat: number; lobby: LobbyInfo }
  | { t: 'error'; message: string }
  | { t: 'chat'; from: string; text: string }
  | { t: 'left' };

export const MAX_MESSAGE_BYTES = 8 * 1024;
export const MAX_NAME_LENGTH = 24;
export const MAX_CHAT_LENGTH = 200;
export const AI_LEVELS: AiLevel[] = ['easy', 'normal', 'hard'];

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isCoord = (v: unknown): v is { x: number; y: number } =>
  isObj(v) && isInt(v.x, 0, 255) && isInt(v.y, 0, 255) && Object.keys(v).length === 2;

function isRules(v: unknown): v is GameRules {
  return isObj(v) && (v.turnMode === 'sequential' || v.turnMode === 'simultaneous')
    && typeof v.infiniteAmmo === 'boolean' && typeof v.infiniteFuel === 'boolean'
    && (v.alliance === 'ffa' || v.alliance === 'teams') && (v.objective === 'hq' || v.objective === 'flag');
}

export function cleanName(name: string): string {
  // Remove control characters and collapse whitespace.
  const cleaned = Array.from(name)
    .filter((ch) => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127)
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH);
  return cleaned || 'Spieler';
}

export function parseAction(v: unknown): Action | null {
  if (!isObj(v)) return null;
  switch (v.type) {
    case 'move':
      return isInt(v.unitId, 1, 1e9) && isCoord(v.to) ? { type: 'move', unitId: v.unitId, to: { x: v.to.x, y: v.to.y } } : null;
    case 'attack':
      return isInt(v.unitId, 1, 1e9) && isCoord(v.target)
        ? { type: 'attack', unitId: v.unitId, target: { x: v.target.x, y: v.target.y } }
        : null;
    case 'produce':
      return isCoord(v.at) && typeof v.unitType === 'string' && (UNIT_TYPES as string[]).includes(v.unitType)
        ? { type: 'produce', at: { x: v.at.x, y: v.at.y }, unitType: v.unitType as UnitType }
        : null;
    case 'unload':
      return isInt(v.transportId, 1, 1e9) && isInt(v.unitId, 1, 1e9) && isCoord(v.to)
        ? { type: 'unload', transportId: v.transportId, unitId: v.unitId, to: { x: v.to.x, y: v.to.y } }
        : null;
    case 'endPhase':
      return { type: 'endPhase' };
    case 'resign':
      return { type: 'resign' };
    default:
      return null;
  }
}

export function parseClientMessage(raw: string): ClientMessage | null {
  if (raw.length > MAX_MESSAGE_BYTES) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(v)) return null;
  switch (v.t) {
    case 'create':
      return isStr(v.name, 100) && isInt(v.players, 2, 4) ? { t: 'create', name: cleanName(v.name), players: v.players } : null;
    case 'join':
      return isStr(v.code, 12) && isStr(v.name, 100)
        ? { t: 'join', code: v.code.toUpperCase().trim(), name: cleanName(v.name) }
        : null;
    case 'resume':
      return isStr(v.code, 12) && isStr(v.token, 64) ? { t: 'resume', code: v.code.toUpperCase().trim(), token: v.token } : null;
    case 'setSlot':
      return isInt(v.seat, 0, 3) && (v.kind === 'open' || v.kind === 'ai') && AI_LEVELS.includes(v.aiLevel as AiLevel)
        ? { t: 'setSlot', seat: v.seat, kind: v.kind, aiLevel: v.aiLevel as AiLevel }
        : null;
    case 'setOptions':
      return isStr(v.mapId, 32) && typeof v.fog === 'boolean' && isInt(v.players, 2, 4) && isRules(v.rules)
        ? {
            t: 'setOptions', mapId: v.mapId, fog: v.fog, players: v.players,
            rules: {
              turnMode: v.rules.turnMode, infiniteAmmo: v.rules.infiniteAmmo, infiniteFuel: v.rules.infiniteFuel,
              alliance: v.rules.alliance, objective: v.rules.objective,
            },
          }
        : null;
    case 'start':
      return { t: 'start' };
    case 'action': {
      const action = parseAction(v.action);
      return action ? { t: 'action', action } : null;
    }
    case 'chat':
      return isStr(v.text, 1000) && v.text.trim().length > 0
        ? { t: 'chat', text: v.text.trim().slice(0, MAX_CHAT_LENGTH) }
        : null;
    case 'leave':
      return { t: 'leave' };
    default:
      return null;
  }
}
