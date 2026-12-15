import { describe, expect, it } from 'vitest';
import { BUILDINGS, type BuildingType } from '../src/engine/data.js';
import { de } from '../src/client/i18n/de.js';
import { TRACKS, TRACK_ORDER } from '../src/client/music.js';
import { TUTORIAL_STEPS } from '../src/client/tutorial.js';

const keys = new Set(Object.keys(de));

describe('tutorial', () => {
  it('has a title and text for every step', () => {
    for (const step of TUTORIAL_STEPS) {
      expect(keys.has(`tut.${step.id}.title`), step.id).toBe(true);
      expect(keys.has(`tut.${step.id}.text`), step.id).toBe(true);
    }
  });
  it('describes every building type', () => {
    for (const type of Object.keys(BUILDINGS) as BuildingType[]) expect(keys.has(`tut.bld.${type}`), type).toBe(true);
  });
  it('teaches each practical action once, in play order', () => {
    const actions = TUTORIAL_STEPS.flatMap((s) => (s.until ? [s.until] : []));
    expect(actions).toEqual(['select', 'move', 'factory', 'build', 'attackPhase', 'newTurn']);
  });
});

describe('playlist', () => {
  it('lists every soundtrack exactly once', () => {
    expect([...TRACK_ORDER].sort()).toEqual(Object.keys(TRACKS).sort());
    expect(TRACK_ORDER.length).toBe(5);
  });
});
