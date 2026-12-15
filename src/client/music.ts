// Original rock soundtrack for Tactical Island, written as note data.
// Token format: <note>[m]/<sixteenths>, e.g. "E2m/1" (palm-muted E2 for one 16th),
// "G4/4" (a quarter note), "-/2" (rest). Drum lines use one character per 16th:
// "x" hit, "o" accented hit, "." silence. A drum line may cover one bar (repeated)
// or the whole section.

export interface NoteEvent {
  step: number;
  len: number;
  midi: number | null;
  muted: boolean;
}

export interface Section {
  name: string;
  bars: number;
  guitar: string;
  lead?: string;
  kick: string;
  snare: string;
  hat: string;
  crash?: string;
}

export interface Track {
  id: string;
  title: string;
  bpm: number;
  sections: Record<string, Section>;
  arrangement: string[];
}

const NOTE_INDEX: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function noteToMidi(name: string): number {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(name);
  if (!m) throw new Error(`Bad note "${name}"`);
  const base = NOTE_INDEX[m[1]!]!;
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return (Number(m[3]) + 1) * 12 + base + acc;
}

export function midiToFreq(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

export function parseLine(line: string): { events: NoteEvent[]; steps: number } {
  const events: NoteEvent[] = [];
  let step = 0;
  for (const token of line.trim().split(/\s+/)) {
    const m = /^(-|[A-G](?:#|b)?-?\d)(m?)\/(\d+)$/.exec(token);
    if (!m) throw new Error(`Bad token "${token}"`);
    const len = Number(m[3]);
    if (len <= 0) throw new Error(`Bad length in "${token}"`);
    if (m[1] !== '-') events.push({ step, len, midi: noteToMidi(m[1]!), muted: m[2] === 'm' });
    step += len;
  }
  return { events, steps: step };
}

/** Expands a drum line to the full section length; returns accent levels per step (0 = silent). */
export function parseDrums(line: string, bars: number): number[] {
  const compact = line.replace(/\s+/g, '');
  const total = bars * 16;
  if (compact.length !== 16 && compact.length !== total) {
    throw new Error(`Drum line must have 16 or ${total} steps, got ${compact.length}`);
  }
  const out: number[] = [];
  for (let i = 0; i < total; i++) {
    const ch = compact[i % compact.length]!;
    out.push(ch === 'o' ? 1 : ch === 'x' ? 0.7 : 0);
  }
  return out;
}

export const TRACKS: Record<string, Track> = {
  // "Brandung" (Surf): menu theme, E minor, mid-tempo with a singable hook.
  menu: {
    id: 'menu',
    title: 'Brandung',
    bpm: 132,
    sections: {
      riff: {
        name: 'Riff',
        bars: 2,
        guitar:
          'E2m/1 E2m/1 G2/2 E2m/1 E2m/1 A2/2 E2m/1 E2m/1 B2/2 A2/2 G2/2 '
          + 'E2m/1 E2m/1 G2/2 E2m/1 E2m/1 D3/3 C3/1 B2/2 A2/2 -/2',
        kick: 'x...x...x.x.x...',
        snare: '....o.......o...',
        hat: 'x.x.x.x.x.x.x.x.',
        crash: 'o...............' + '................',
      },
      hook: {
        name: 'Refrain',
        bars: 4,
        guitar:
          'C3/4 C3m/1 C3m/1 C3/2 D3/4 D3m/1 D3m/1 D3/2 '
          + 'E2/4 E2m/1 E2m/1 E2/2 E2/4 D3/4 '
          + 'C3/4 C3m/1 C3m/1 C3/2 D3/4 D3m/1 D3m/1 D3/2 '
          + 'B2/4 B2m/1 B2m/1 B2/2 B2/8',
        lead:
          'B4/3 A4/1 G4/2 E4/2 G4/4 A4/4 '
          + 'B4/2 D5/2 B4/2 A4/2 G4/6 -/2 '
          + 'B4/3 A4/1 G4/2 E4/2 G4/4 D5/4 '
          + 'E5/4 D5/2 B4/2 A4/2 G4/2 E4/4',
        kick: 'x.......x.x.....',
        snare: '....o.......o...',
        hat: 'x.x.x.x.x.x.x.x.',
        crash: 'o...............' + '................' + 'o...............' + '................',
      },
    },
    arrangement: ['riff', 'riff', 'hook', 'riff', 'hook'],
  },
  // "Stahlflut" (Steel Tide): battle theme, D minor, driving and heavier.
  battle: {
    id: 'battle',
    title: 'Stahlflut',
    bpm: 148,
    sections: {
      riff: {
        name: 'Riff',
        bars: 2,
        guitar:
          'D2m/1 D2m/1 D2m/1 F2/1 D2m/1 D2m/1 G2/2 D2m/1 D2m/1 D2m/1 A2/1 G2/2 F2/2 '
          + 'D2m/1 D2m/1 D2m/1 F2/1 D2m/1 D2m/1 G2/2 A2/3 C3/1 A2/2 G2/2',
        kick: 'x.x...x.x.x...x.',
        snare: '....o.......o...',
        hat: 'x.x.x.x.x.x.x.x.',
        crash: 'o...............' + '................',
      },
      hook: {
        name: 'Refrain',
        bars: 4,
        guitar:
          'Bb2/8 C3/8 '
          + 'D3/8 D3m/1 D3m/1 D3m/1 D3m/1 C3/4 '
          + 'Bb2/8 C3/8 '
          + 'D3/16',
        lead:
          'A4/2 A4/1 C5/1 D5/4 C5/2 A4/2 G4/4 '
          + 'F4/2 G4/2 A4/4 -/2 G4/2 F4/2 D4/2 '
          + 'A4/2 A4/1 C5/1 D5/4 F5/2 E5/2 D5/4 '
          + 'C5/2 A4/2 G4/2 F4/2 D4/8',
        kick: 'x...x...x...x...',
        snare: '....o.......o...',
        hat: 'xxxxxxxxxxxxxxxx',
        crash: 'o...............' + '................' + 'o...............' + '................',
      },
      breakdown: {
        name: 'Breakdown',
        bars: 2,
        guitar: 'D2/4 -/2 D2m/1 D2m/1 F2/4 E2/4 D2/4 -/2 D2m/1 D2m/1 A2/4 G2/4',
        kick: 'x.......x.x.....',
        snare: '........o.......',
        hat: 'x...x...x...x...',
      },
    },
    arrangement: ['riff', 'riff', 'hook', 'breakdown', 'riff', 'hook'],
  },
  // "Kupferkante" (Copper Edge): A minor, galloping riff with a harmonic-minor hook.
  copper: {
    id: 'copper',
    title: 'Kupferkante',
    bpm: 140,
    sections: {
      riff: {
        name: 'Riff',
        bars: 2,
        guitar:
          'A2/2 A2m/1 A2m/1 A2/2 A2m/1 A2m/1 C3/2 A2m/1 A2m/1 D3/2 C3/2 '
          + 'A2/2 A2m/1 A2m/1 A2/2 A2m/1 A2m/1 E3/3 D3/1 C3/2 G2/2',
        kick: 'x..x..x.x..x..x.',
        snare: '....o.......o...',
        hat: 'x.x.x.x.x.x.x.x.',
        crash: 'o...............' + '................',
      },
      hook: {
        name: 'Refrain',
        bars: 4,
        guitar:
          'F2/8 F2m/1 F2m/1 F2/2 F2/4 '
          + 'G2/8 G2m/1 G2m/1 G2/2 G2/4 '
          + 'A2/8 A2m/1 A2m/1 A2/2 C3/4 '
          + 'E2/8 E2m/1 E2m/1 E2/2 E2/4',
        lead:
          'C5/4 B4/2 A4/2 C5/4 D5/4 '
          + 'E5/6 D5/2 C5/4 B4/4 '
          + 'C5/4 B4/2 A4/2 E5/4 D5/2 C5/2 '
          + 'B4/8 G#4/4 -/4',
        kick: 'x.......x.x.....',
        snare: '....o.......o...',
        hat: 'x.x.x.x.x.x.x.x.',
        crash: 'o...............' + '................' + 'o...............' + '................',
      },
      bridge: {
        name: 'Bridge',
        bars: 2,
        guitar:
          'A2m/1 A2m/1 A2m/1 A2m/1 G2m/1 G2m/1 G2m/1 G2m/1 F2m/1 F2m/1 F2m/1 F2m/1 E2/4 '
          + 'A2/4 -/2 A2m/1 A2m/1 C3/2 B2/2 E2/4',
        kick: 'x...x...x...x.x.',
        snare: '....o.......o.oo',
        hat: 'x...x...x...x...',
      },
    },
    arrangement: ['riff', 'riff', 'hook', 'bridge', 'riff', 'hook'],
  },
  // "Leuchtfeuer" (Beacon): G major anthem, wide chorus to sing along.
  beacon: {
    id: 'beacon',
    title: 'Leuchtfeuer',
    bpm: 124,
    sections: {
      riff: {
        name: 'Riff',
        bars: 2,
        guitar:
          'G2/3 G2m/1 G2m/1 G2m/1 B2/2 C3/3 B2/1 A2/2 G2/2 '
          + 'E2/3 E2m/1 E2m/1 E2m/1 G2/2 D3/4 C3/2 B2/2',
        kick: 'x.......x.x.....',
        snare: '....o.......o...',
        hat: 'x.x.x.x.x.x.x.x.',
        crash: 'o...............' + '................',
      },
      verse: {
        name: 'Strophe',
        bars: 2,
        guitar:
          'G2m/1 G2m/1 G2m/1 G2m/1 G2m/1 G2m/1 A2/2 B2m/1 B2m/1 B2m/1 B2m/1 B2m/1 B2m/1 A2/2 '
          + 'C3m/1 C3m/1 C3m/1 C3m/1 C3m/1 C3m/1 B2/2 A2/4 D3/4',
        kick: 'x.....x.x.......',
        snare: '....o.......o...',
        hat: 'x...x...x...x...',
      },
      hook: {
        name: 'Refrain',
        bars: 4,
        guitar:
          'G2/8 G2m/1 G2m/1 G2/2 G2/4 '
          + 'D3/8 D3m/1 D3m/1 D3/2 D3/4 '
          + 'E2/8 E2m/1 E2m/1 E2/2 E2/4 '
          + 'C3/8 C3m/1 C3m/1 C3/2 D3/4',
        lead:
          'D5/4 B4/2 D5/2 G5/6 -/2 '
          + 'F#5/4 E5/2 D5/2 A4/8 '
          + 'B4/2 D5/2 E5/4 G5/2 E5/2 D5/4 '
          + 'C5/4 B4/2 A4/2 G4/8',
        kick: 'x...x...x...x...',
        snare: '....o.......o...',
        hat: 'x.x.x.x.x.x.x.x.',
        crash: 'o...............' + '................' + 'o...............' + '................',
      },
    },
    arrangement: ['riff', 'verse', 'riff', 'hook', 'verse', 'hook'],
  },
  // "Sturmwarnung" (Storm Warning): E minor, fast punk drive with a gang-chant hook.
  storm: {
    id: 'storm',
    title: 'Sturmwarnung',
    bpm: 164,
    sections: {
      riff: {
        name: 'Riff',
        bars: 2,
        guitar:
          'E2m/1 E2m/1 E2m/1 E2m/1 G2/2 E2m/1 E2m/1 A2/2 E2m/1 E2m/1 Bb2/2 A2/2 '
          + 'E2m/1 E2m/1 E2m/1 E2m/1 G2/2 E2m/1 E2m/1 D3/2 C3/2 B2/4',
        kick: 'x...x.x.x...x.x.',
        snare: '....o.......o...',
        hat: 'xxxxxxxxxxxxxxxx',
        crash: 'o...............' + '................',
      },
      hook: {
        name: 'Refrain',
        bars: 4,
        guitar:
          'C3/4 C3m/1 C3m/1 C3m/1 C3m/1 D3/4 D3m/1 D3m/1 D3m/1 D3m/1 '
          + 'E2/4 E2m/1 E2m/1 E2m/1 E2m/1 E2/8 '
          + 'C3/4 C3m/1 C3m/1 C3m/1 C3m/1 D3/4 D3m/1 D3m/1 D3m/1 D3m/1 '
          + 'B2/4 B2m/1 B2m/1 B2m/1 B2m/1 B2/8',
        lead:
          'G4/2 G4/2 A4/2 B4/2 D5/4 B4/4 '
          + 'A4/2 G4/2 E4/4 -/8 '
          + 'G4/2 G4/2 A4/2 B4/2 E5/4 D5/4 '
          + 'F#5/4 E5/2 D5/2 B4/8',
        kick: 'x.x.x.x.x.x.x.x.',
        snare: '....o.......o...',
        hat: 'x.x.x.x.x.x.x.x.',
        crash: 'o...............' + '................' + 'o...............' + '................',
      },
      breakdown: {
        name: 'Breakdown',
        bars: 2,
        guitar: 'E2/2 -/2 E2/2 -/2 G2/2 -/2 F#2/4 E2/2 -/2 E2/2 -/2 A2/2 Bb2/2 B2/4',
        kick: 'x...x...x...x...',
        snare: '........o.......',
        hat: 'x...x...x...x...',
      },
    },
    arrangement: ['riff', 'riff', 'hook', 'breakdown', 'riff', 'hook', 'hook'],
  },
};

/** Playlist order for the "next track" button. */
export const TRACK_ORDER = ['menu', 'battle', 'copper', 'beacon', 'storm'] as const;
export type TrackId = (typeof TRACK_ORDER)[number];

/** Checks that every line of a track fills its section exactly; returns problems found. */
export function validateTrack(track: Track): string[] {
  const problems: string[] = [];
  for (const [key, s] of Object.entries(track.sections)) {
    const steps = s.bars * 16;
    for (const part of ['guitar', 'lead'] as const) {
      const line = s[part];
      if (!line) continue;
      try {
        const parsed = parseLine(line);
        if (parsed.steps !== steps) problems.push(`${track.id}.${key}.${part}: ${parsed.steps} of ${steps} steps`);
      } catch (e) {
        problems.push(`${track.id}.${key}.${part}: ${(e as Error).message}`);
      }
    }
    for (const part of ['kick', 'snare', 'hat', 'crash'] as const) {
      const line = s[part];
      if (!line) continue;
      try {
        parseDrums(line, s.bars);
      } catch (e) {
        problems.push(`${track.id}.${key}.${part}: ${(e as Error).message}`);
      }
    }
  }
  for (const name of track.arrangement) if (!track.sections[name]) problems.push(`${track.id}: unknown section ${name}`);
  return problems;
}
