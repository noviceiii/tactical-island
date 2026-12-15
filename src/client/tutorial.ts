// Guided tutorial: a coach card that walks a new player through units and buildings
// in a real game against a gentle computer opponent. Practical steps advance by
// themselves when the player performs the action; every step can also be skipped.

import { BUILDINGS, UNITS, UNIT_TYPES, type BuildingType, type UnitType } from '../engine/data.js';
import { t, type MessageKey } from './i18n/index.js';
import { makeBuildingSprite, makeUnitSprite } from './sprites.js';
import { el } from './ui.js';

/** Player actions the game view reports to the coach. */
export type TutorialSignal = 'select' | 'move' | 'factory' | 'build' | 'attackPhase' | 'attack' | 'newTurn';

export interface TutorialStep {
  /** Texts: tut.<id>.title and tut.<id>.text. */
  id: string;
  /** Action that completes the step; without one the player reads and presses "Next". */
  until?: TutorialSignal;
  /** Extra reference content shown below the text. */
  extra?: 'units' | 'buildings';
}

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  { id: 'welcome' },
  { id: 'select', until: 'select' },
  { id: 'dossier' },
  { id: 'move', until: 'move' },
  { id: 'units', extra: 'units' },
  { id: 'buildings', extra: 'buildings' },
  { id: 'factory', until: 'factory' },
  { id: 'build', until: 'build' },
  { id: 'attackPhase', until: 'attackPhase' },
  { id: 'attack' },
  { id: 'endTurn', until: 'newTurn' },
  { id: 'done' },
];

const BUILDING_ORDER: readonly BuildingType[] = ['hq', 'factory', 'shipyard', 'airfield', 'depot'];

export class TutorialCoach {
  readonly root = el('aside', { class: 'coach', 'aria-live': 'polite', 'aria-label': t('tut.menuTitle') });
  private index = 0;

  constructor(private readonly onClose: () => void, private readonly steps: readonly TutorialStep[] = TUTORIAL_STEPS) {
    this.render();
  }

  get stepId(): string | null {
    return this.steps[this.index]?.id ?? null;
  }

  /** Advances when the current step waits for exactly this action. */
  signal(s: TutorialSignal): void {
    if (this.steps[this.index]?.until === s) this.next();
  }

  next(): void {
    if (this.index >= this.steps.length - 1) {
      this.close();
      return;
    }
    this.index++;
    this.render();
  }

  close(): void {
    this.root.remove();
    this.onClose();
  }

  private render(): void {
    const step = this.steps[this.index]!;
    const last = this.index === this.steps.length - 1;
    const key = (part: 'title' | 'text'): MessageKey => `tut.${step.id}.${part}` as MessageKey;
    const parts: Array<Node | null> = [
      el('div', { class: 'coach-tab' }, t('tut.step', { n: this.index + 1, total: this.steps.length })),
      el('h3', {}, t(key('title'))),
      el('p', {}, t(key('text'))),
      step.until ? el('p', { class: 'coach-task' }, t('tut.task')) : null,
      step.extra === 'units' ? unitGrid() : null,
      step.extra === 'buildings' ? buildingList() : null,
      el('div', { class: 'row coach-actions' },
        el('button', { class: 'btn small', onclick: () => this.close() }, t('tut.skip')),
        el('button', { class: `btn small ${step.until ? '' : 'primary'}`, onclick: () => this.next() },
          last ? t('tut.finish') : step.until ? t('tut.skipStep') : t('tut.next'))),
    ];
    this.root.replaceChildren(...parts.filter((p): p is Node => p !== null));
  }
}

function spriteIcon(sprite: HTMLCanvasElement, size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  c.width = size * dpr;
  c.height = size * dpr;
  c.style.width = `${size}px`;
  c.style.height = `${size}px`;
  const ctx = c.getContext('2d')!;
  const scale = Math.min(c.width / sprite.width, c.height / sprite.height);
  const w = sprite.width * scale;
  const h = sprite.height * scale;
  ctx.drawImage(sprite, (c.width - w) / 2, (c.height - h) / 2, w, h);
  return c;
}

function unitGrid(): HTMLElement {
  return el('div', { class: 'coach-list' }, ...UNIT_TYPES.map((type: UnitType) =>
    el('div', { class: 'coach-item' },
      spriteIcon(makeUnitSprite(type, 0), 36),
      el('div', {},
        el('b', {}, t(`unitName.${type}`)),
        el('small', {}, `${UNITS[type].cost} ⚡ · ${t(`domain.${UNITS[type].domain}`)}`),
        el('span', {}, t(`unitDesc.${type}`))))));
}

function buildingList(): HTMLElement {
  return el('div', { class: 'coach-list' }, ...BUILDING_ORDER.map((type) =>
    el('div', { class: 'coach-item' },
      spriteIcon(makeBuildingSprite(type, 0), 36),
      el('div', {},
        el('b', {}, t(`building.${type}`)),
        el('small', {}, t('tut.income', { n: BUILDINGS[type].income })),
        el('span', {}, t(`tut.bld.${type}`))))));
}
