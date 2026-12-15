import { describe, expect, it } from 'vitest';
import { TRACKS, midiToFreq, noteToMidi, parseDrums, parseLine, validateTrack } from '../src/client/music.js';

describe('music data', () => {
  it('parses notes', () => {
    expect(noteToMidi('A4')).toBe(69);
    expect(noteToMidi('C4')).toBe(60);
    expect(noteToMidi('Bb2')).toBe(46);
    expect(midiToFreq(69)).toBeCloseTo(440);
    expect(parseLine('E2m/1 -/3 G4/4')).toEqual({
      steps: 8,
      events: [{ step: 0, len: 1, midi: 40, muted: true }, { step: 4, len: 4, midi: 67, muted: false }],
    });
    expect(() => parseLine('H2/1')).toThrow();
    expect(parseDrums('x...o...........', 2)).toHaveLength(32);
    expect(() => parseDrums('x..', 1)).toThrow();
  });
  it.each(Object.values(TRACKS))('track $title fills every bar exactly', (track) => {
    expect(validateTrack(track)).toEqual([]);
  });
});
