// Web Audio synthesis: distorted rock guitar, bass, lead, drums and sound effects.
// Everything is generated at runtime; no audio files are shipped.

import { TRACKS, TRACK_ORDER, midiToFreq, parseDrums, parseLine, type NoteEvent, type Section, type Track } from './music.js';

export type SfxName =
  | 'select' | 'move' | 'shot' | 'cannon' | 'explosion' | 'capture' | 'produce'
  | 'error' | 'turn' | 'victory' | 'defeat' | 'load' | 'click';

export interface AudioSettings {
  music: number;
  sfx: number;
  muted: boolean;
  /** Soundtrack for the start screen. */
  menuTrack: string;
  /** Soundtrack for battles. */
  battleTrack: string;
  /** repeat: loop the chosen track; sequence: continue through the playlist. */
  playMode: PlayMode;
}

export type PlayMode = 'repeat' | 'sequence';

export type Scene = 'menu' | 'battle';

const STORE_KEY = 'tactical-island.audio';

function loadSettings(): AudioSettings {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY) ?? '') as Partial<AudioSettings>;
    const track = (id: unknown, fallback: string): string => (typeof id === 'string' && id in TRACKS ? id : fallback);
    return {
      music: typeof v.music === 'number' ? Math.min(1, Math.max(0, v.music)) : 0.55,
      sfx: typeof v.sfx === 'number' ? Math.min(1, Math.max(0, v.sfx)) : 0.8,
      muted: v.muted === true,
      menuTrack: track(v.menuTrack, 'menu'),
      battleTrack: track(v.battleTrack, 'battle'),
      playMode: v.playMode === 'sequence' ? 'sequence' : 'repeat',
    };
  } catch {
    return { music: 0.55, sfx: 0.8, muted: false, menuTrack: 'menu', battleTrack: 'battle', playMode: 'repeat' };
  }
}

function distortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const n = 2048;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x));
  }
  return curve;
}

const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(ctx: BaseAudioContext): AudioBuffer {
  let b = noiseBuffers.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = b.getChannelData(0);
    // Deterministic noise (simple LCG) so offline renders are reproducible.
    let seed = 12345;
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      data[i] = (seed / 0x7fffffff) * 2 - 1;
    }
    noiseBuffers.set(ctx, b);
  }
  return b;
}

function envGain(ctx: BaseAudioContext, dest: AudioNode, t: number, peak: number, attack: number, hold: number, release: number): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
  g.gain.setValueAtTime(Math.max(0.0002, peak), t + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
  g.connect(dest);
  return g;
}

function osc(ctx: BaseAudioContext, type: OscillatorType, freq: number, dest: AudioNode, t: number, dur: number, detune = 0): OscillatorNode {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.detune.setValueAtTime(detune, t);
  o.connect(dest);
  o.start(t);
  o.stop(t + dur + 0.05);
  return o;
}

function noiseBurst(ctx: BaseAudioContext, dest: AudioNode, t: number, dur: number, filter: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode {
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx);
  const f = ctx.createBiquadFilter();
  f.type = filter;
  f.frequency.setValueAtTime(freq, t);
  f.Q.value = q;
  src.connect(f);
  f.connect(dest);
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.05);
  return f;
}

// ---------------------------------------------------------------------------
// Instruments

interface Buses {
  guitar: AudioNode;
  bass: AudioNode;
  lead: AudioNode;
  drums: AudioNode;
}

function createBuses(ctx: BaseAudioContext, out: AudioNode): Buses {
  // Guitar: pre-gain -> distortion -> cabinet-like filtering.
  const gIn = ctx.createGain();
  gIn.gain.value = 0.9;
  const shaper = ctx.createWaveShaper();
  shaper.curve = distortionCurve(60);
  shaper.oversample = '4x';
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 90;
  const mid = ctx.createBiquadFilter();
  mid.type = 'peaking';
  mid.frequency.value = 1600;
  mid.gain.value = 4;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 4800;
  const gOut = ctx.createGain();
  gOut.gain.value = 0.11;
  gIn.connect(shaper).connect(hp).connect(mid).connect(lp).connect(gOut).connect(out);

  const bass = ctx.createGain();
  bass.gain.value = 0.3;
  const bassLp = ctx.createBiquadFilter();
  bassLp.type = 'lowpass';
  bassLp.frequency.value = 900;
  bass.connect(bassLp).connect(out);

  // Lead: light drive plus a dotted-eighth style echo.
  const lead = ctx.createGain();
  lead.gain.value = 0.9;
  const leadShaper = ctx.createWaveShaper();
  leadShaper.curve = distortionCurve(12);
  const leadLp = ctx.createBiquadFilter();
  leadLp.type = 'lowpass';
  leadLp.frequency.value = 3800;
  const leadOut = ctx.createGain();
  leadOut.gain.value = 0.075;
  const delay = ctx.createDelay(1);
  delay.delayTime.value = 0.32;
  const fb = ctx.createGain();
  fb.gain.value = 0.28;
  lead.connect(leadShaper).connect(leadLp).connect(leadOut).connect(out);
  leadOut.connect(delay).connect(fb).connect(delay);
  fb.connect(out);

  const drums = ctx.createGain();
  drums.gain.value = 0.45;
  drums.connect(out);
  return { guitar: gIn, bass, lead, drums };
}

function playGuitar(ctx: BaseAudioContext, bus: AudioNode, t: number, ev: NoteEvent, stepDur: number): void {
  if (ev.midi === null) return;
  const dur = ev.muted ? Math.min(stepDur * 0.9, 0.09) : ev.len * stepDur * 0.95;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = ev.muted ? 700 : 2600;
  f.connect(bus);
  const g = envGain(ctx, f, t, ev.muted ? 0.5 : 0.42, 0.004, Math.max(0, dur - 0.06), 0.06);
  // Power chord: root, fifth, octave; detuned pairs for width.
  for (const interval of [0, 7, 12]) {
    const freq = midiToFreq(ev.midi + interval);
    osc(ctx, 'sawtooth', freq, g, t, dur, -7);
    osc(ctx, 'sawtooth', freq, g, t, dur, 7);
  }
}

function playBass(ctx: BaseAudioContext, bus: AudioNode, t: number, ev: NoteEvent, stepDur: number): void {
  if (ev.midi === null) return;
  const dur = ev.muted ? stepDur * 0.8 : ev.len * stepDur * 0.9;
  const g = envGain(ctx, bus, t, 0.6, 0.005, Math.max(0, dur - 0.05), 0.05);
  const freq = midiToFreq(ev.midi - 12);
  osc(ctx, 'sawtooth', freq, g, t, dur);
  osc(ctx, 'square', freq / 2, g, t, dur);
}

function playLead(ctx: BaseAudioContext, bus: AudioNode, t: number, ev: NoteEvent, stepDur: number): void {
  if (ev.midi === null) return;
  const dur = ev.len * stepDur * 0.92;
  const g = envGain(ctx, bus, t, 0.5, 0.01, Math.max(0, dur - 0.08), 0.08);
  const freq = midiToFreq(ev.midi);
  const a = osc(ctx, 'sawtooth', freq, g, t, dur, -5);
  const b = osc(ctx, 'square', freq, g, t, dur, 5);
  if (dur > 0.25) {
    // Delayed vibrato on long notes.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.5;
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(0, t + 0.15);
    depth.gain.linearRampToValueAtTime(18, t + 0.35);
    lfo.connect(depth);
    depth.connect(a.detune);
    depth.connect(b.detune);
    lfo.start(t);
    lfo.stop(t + dur + 0.05);
  }
}

function kick(ctx: BaseAudioContext, dest: AudioNode, t: number, level: number): void {
  const g = envGain(ctx, dest, t, 1.1 * level, 0.002, 0.02, 0.25);
  const o = ctx.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(150, t);
  o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
  o.connect(g);
  o.start(t);
  o.stop(t + 0.35);
  noiseBurst(ctx, envGain(ctx, dest, t, 0.25 * level, 0.001, 0.002, 0.02), t, 0.03, 'highpass', 2500);
}

function snare(ctx: BaseAudioContext, dest: AudioNode, t: number, level: number): void {
  noiseBurst(ctx, envGain(ctx, dest, t, 0.55 * level, 0.001, 0.01, 0.17), t, 0.2, 'bandpass', 1900, 0.6);
  osc(ctx, 'triangle', 190, envGain(ctx, dest, t, 0.4 * level, 0.001, 0.01, 0.08), t, 0.1);
}

function hat(ctx: BaseAudioContext, dest: AudioNode, t: number, level: number): void {
  noiseBurst(ctx, envGain(ctx, dest, t, 0.16 * level, 0.001, 0.005, level > 0.9 ? 0.18 : 0.035), t, 0.2, 'highpass', 8000);
}

function crash(ctx: BaseAudioContext, dest: AudioNode, t: number, level: number): void {
  noiseBurst(ctx, envGain(ctx, dest, t, 0.22 * level, 0.002, 0.05, 1.3), t, 1.4, 'highpass', 5000);
}

interface PreparedSection {
  section: Section;
  guitar: NoteEvent[];
  lead: NoteEvent[];
  drums: { kick: number[]; snare: number[]; hat: number[]; crash: number[] };
}

function prepare(section: Section): PreparedSection {
  const empty = new Array<number>(section.bars * 16).fill(0);
  return {
    section,
    guitar: parseLine(section.guitar).events,
    lead: section.lead ? parseLine(section.lead).events : [],
    drums: {
      kick: parseDrums(section.kick, section.bars),
      snare: parseDrums(section.snare, section.bars),
      hat: parseDrums(section.hat, section.bars),
      crash: section.crash ? parseDrums(section.crash, section.bars) : empty,
    },
  };
}

/** Schedules one section starting at time t; returns its duration in seconds. */
function scheduleSection(ctx: BaseAudioContext, buses: Buses, p: PreparedSection, t: number, bpm: number): number {
  const stepDur = 60 / bpm / 4;
  for (const ev of p.guitar) {
    playGuitar(ctx, buses.guitar, t + ev.step * stepDur, ev, stepDur);
    playBass(ctx, buses.bass, t + ev.step * stepDur, ev, stepDur);
  }
  for (const ev of p.lead) playLead(ctx, buses.lead, t + ev.step * stepDur, ev, stepDur);
  const steps = p.section.bars * 16;
  for (let i = 0; i < steps; i++) {
    const at = t + i * stepDur;
    if (p.drums.kick[i]) kick(ctx, buses.drums, at, p.drums.kick[i]!);
    if (p.drums.snare[i]) snare(ctx, buses.drums, at, p.drums.snare[i]!);
    if (p.drums.hat[i]) hat(ctx, buses.drums, at, p.drums.hat[i]!);
    if (p.drums.crash[i]) crash(ctx, buses.drums, at, p.drums.crash[i]!);
  }
  return steps * stepDur;
}

// ---------------------------------------------------------------------------
// Sound effects

function playSfx(ctx: BaseAudioContext, out: AudioNode, name: SfxName, t: number): void {
  switch (name) {
    case 'click':
      osc(ctx, 'triangle', 1200, envGain(ctx, out, t, 0.15, 0.001, 0.005, 0.03), t, 0.05);
      break;
    case 'select':
      osc(ctx, 'square', 660, envGain(ctx, out, t, 0.12, 0.002, 0.02, 0.05), t, 0.08);
      osc(ctx, 'square', 990, envGain(ctx, out, t + 0.05, 0.1, 0.002, 0.02, 0.05), t + 0.05, 0.08);
      break;
    case 'move':
      for (let i = 0; i < 3; i++) {
        noiseBurst(ctx, envGain(ctx, out, t + i * 0.07, 0.18, 0.002, 0.01, 0.04), t + i * 0.07, 0.06, 'bandpass', 700, 2);
      }
      break;
    case 'load':
      osc(ctx, 'triangle', 300, envGain(ctx, out, t, 0.3, 0.005, 0.04, 0.1), t, 0.2);
      osc(ctx, 'triangle', 220, envGain(ctx, out, t + 0.1, 0.3, 0.005, 0.04, 0.15), t + 0.1, 0.25);
      break;
    case 'shot':
      noiseBurst(ctx, envGain(ctx, out, t, 0.6, 0.001, 0.01, 0.12), t, 0.15, 'bandpass', 1400, 0.8);
      kick(ctx, out, t, 0.6);
      break;
    case 'cannon': {
      const g = envGain(ctx, out, t, 0.9, 0.002, 0.03, 0.45);
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(110, t);
      o.frequency.exponentialRampToValueAtTime(35, t + 0.4);
      o.connect(g);
      o.start(t);
      o.stop(t + 0.5);
      noiseBurst(ctx, envGain(ctx, out, t, 0.5, 0.001, 0.02, 0.3), t, 0.35, 'lowpass', 900);
      break;
    }
    case 'explosion': {
      const f = noiseBurst(ctx, envGain(ctx, out, t, 0.9, 0.005, 0.1, 0.9), t, 1.1, 'lowpass', 1600);
      f.frequency.exponentialRampToValueAtTime(90, t + 1);
      osc(ctx, 'sine', 55, envGain(ctx, out, t, 0.8, 0.005, 0.1, 0.6), t, 0.8);
      break;
    }
    case 'capture':
      [72, 76, 79, 84].forEach((m, i) =>
        osc(ctx, 'square', midiToFreq(m), envGain(ctx, out, t + i * 0.08, 0.13, 0.003, 0.04, 0.08), t + i * 0.08, 0.15));
      break;
    case 'produce':
      for (const dt of [0, 0.12]) {
        osc(ctx, 'triangle', 520, envGain(ctx, out, t + dt, 0.25, 0.001, 0.01, 0.12), t + dt, 0.15);
        noiseBurst(ctx, envGain(ctx, out, t + dt, 0.2, 0.001, 0.005, 0.05), t + dt, 0.08, 'highpass', 3000);
      }
      break;
    case 'error':
      osc(ctx, 'square', 110, envGain(ctx, out, t, 0.15, 0.003, 0.1, 0.06), t, 0.2);
      break;
    case 'turn':
      osc(ctx, 'sine', midiToFreq(79), envGain(ctx, out, t, 0.25, 0.005, 0.05, 0.3), t, 0.4);
      osc(ctx, 'sine', midiToFreq(86), envGain(ctx, out, t + 0.12, 0.22, 0.005, 0.05, 0.4), t + 0.12, 0.5);
      break;
    case 'victory': {
      const buses = createBuses(ctx, out);
      const step = 0.11;
      [{ m: 52, s: 0, l: 2 }, { m: 55, s: 2, l: 2 }, { m: 57, s: 4, l: 2 }, { m: 52, s: 6, l: 10 }].forEach((n) =>
        playGuitar(ctx, buses.guitar, t + n.s * step, { step: n.s, len: n.l, midi: n.m - 12, muted: false }, step));
      [76, 79, 83, 88].forEach((m, i) =>
        playLead(ctx, buses.lead, t + i * step * 2, { step: 0, len: i === 3 ? 10 : 2, midi: m, muted: false }, step));
      crash(ctx, buses.drums, t + 6 * step, 1);
      break;
    }
    case 'defeat': {
      const buses = createBuses(ctx, out);
      const step = 0.16;
      [50, 49, 48, 43].forEach((m, i) =>
        playGuitar(ctx, buses.guitar, t + i * step * 3, { step: 0, len: i === 3 ? 10 : 3, midi: m - 12, muted: false }, step));
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// Engine

export class AudioEngine {
  settings: AudioSettings = loadSettings();
  private ctx: AudioContext | null = null;
  private musicOut: GainNode | null = null;
  private sfxOut: GainNode | null = null;
  private track: Track | null = null;
  private wanted: string | null = null;
  private playback: { out: GainNode; buses: Buses; timer: ReturnType<typeof setInterval> } | null = null;

  /** Must be called from a user gesture (browser autoplay rules). */
  unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      comp.connect(this.ctx.destination);
      this.musicOut = this.ctx.createGain();
      this.sfxOut = this.ctx.createGain();
      this.musicOut.connect(comp);
      this.sfxOut.connect(comp);
      this.applyVolumes();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    if (this.wanted && !this.playback) this.startTrack(this.wanted);
  }

  get unlocked(): boolean {
    return this.ctx !== null;
  }

  update(patch: Partial<AudioSettings>): void {
    this.settings = { ...this.settings, ...patch };
    localStorage.setItem(STORE_KEY, JSON.stringify(this.settings));
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx || !this.musicOut || !this.sfxOut) return;
    const t = this.ctx.currentTime;
    const m = this.settings.muted ? 0 : this.settings.music;
    const s = this.settings.muted ? 0 : this.settings.sfx;
    this.musicOut.gain.setTargetAtTime(m * m, t, 0.05);
    this.sfxOut.gain.setTargetAtTime(s * s, t, 0.05);
  }

  /** Called whenever the selected soundtrack changes (for UI labels). */
  readonly trackListeners = new Set<() => void>();

  /** Plays a soundtrack in a loop (crossfading from the current one). */
  music(id: string | null): void {
    if (id === this.wanted) return;
    this.wanted = id;
    this.stopTrack();
    if (id && this.ctx) this.startTrack(id);
    for (const fn of this.trackListeners) fn();
  }

  private currentScene: Scene | null = null;

  /** Plays the soundtrack the player chose for this scene. */
  scene(kind: Scene): void {
    this.currentScene = kind;
    this.music(kind === 'menu' ? this.settings.menuTrack : this.settings.battleTrack);
  }

  /** Stores the soundtrack for a scene and plays it at once if that scene is showing. */
  chooseTrack(kind: Scene, id: string): void {
    if (!(id in TRACKS)) return;
    this.update(kind === 'menu' ? { menuTrack: id } : { battleTrack: id });
    if (this.currentScene === kind) {
      this.unlock();
      this.music(id);
    }
  }

  /** Switches to the next soundtrack of the playlist. */
  nextTrack(): void {
    const i = TRACK_ORDER.indexOf((this.wanted ?? 'menu') as (typeof TRACK_ORDER)[number]);
    this.unlock();
    this.music(TRACK_ORDER[(i + 1) % TRACK_ORDER.length]!);
  }

  private startTrack(id: string): void {
    const ctx = this.ctx;
    let track = TRACKS[id];
    if (!ctx || !track || !this.musicOut) return;
    this.track = track;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, ctx.currentTime);
    out.gain.exponentialRampToValueAtTime(1, ctx.currentTime + 1.5);
    out.connect(this.musicOut);
    const buses = createBuses(ctx, out);
    const prepareAll = (tr: Track): PreparedSection[] => tr.arrangement.map((name) => prepare(tr.sections[name]!));
    let prepared = prepareAll(track);
    let index = 0;
    let next = ctx.currentTime + 0.1;
    const tick = (): void => {
      // Schedule whole sections slightly ahead of time.
      while (next < ctx.currentTime + 0.6) {
        if (index >= prepared.length) {
          index = 0;
          if (this.settings.playMode === 'sequence') {
            // Continue seamlessly with the next track of the playlist.
            const pos = TRACK_ORDER.indexOf(track!.id as (typeof TRACK_ORDER)[number]);
            const nextId = TRACK_ORDER[(pos + 1) % TRACK_ORDER.length]!;
            track = TRACKS[nextId]!;
            prepared = prepareAll(track);
            this.track = track;
            this.wanted = nextId;
            for (const fn of this.trackListeners) fn();
          }
        }
        next += scheduleSection(ctx, buses, prepared[index]!, next, track!.bpm);
        index++;
      }
    };
    tick();
    this.playback = { out, buses, timer: setInterval(tick, 200) };
  }

  private stopTrack(): void {
    const pb = this.playback;
    if (!pb || !this.ctx) return;
    clearInterval(pb.timer);
    const t = this.ctx.currentTime;
    pb.out.gain.cancelScheduledValues(t);
    pb.out.gain.setValueAtTime(Math.max(0.0001, pb.out.gain.value), t);
    pb.out.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
    setTimeout(() => pb.out.disconnect(), 4000);
    this.playback = null;
    this.track = null;
  }

  /** Title of the selected soundtrack, also before audio is unlocked. */
  get trackTitle(): string | null {
    return this.track?.title ?? (this.wanted ? TRACKS[this.wanted]?.title ?? null : null);
  }

  sfx(name: SfxName): void {
    if (!this.ctx || !this.sfxOut || this.settings.muted || this.settings.sfx === 0) return;
    playSfx(this.ctx, this.sfxOut, name, this.ctx.currentTime + 0.01);
  }
}

export const audio = new AudioEngine();

/**
 * Renders the first sections of every track offline and returns their RMS levels.
 * Used by the browser smoke test to prove the synthesiser produces sound.
 */
export async function renderSelfTest(seconds = 6): Promise<Record<string, { rms: number; peak: number }>> {
  const out: Record<string, { rms: number; peak: number }> = {};
  for (const track of Object.values(TRACKS)) {
    const ctx = new OfflineAudioContext(1, Math.round(44100 * seconds), 44100);
    const buses = createBuses(ctx, ctx.destination);
    let t = 0;
    for (const name of track.arrangement) {
      if (t >= seconds) break;
      t += scheduleSection(ctx, buses, prepare(track.sections[name]!), t, track.bpm);
    }
    const buffer = await ctx.startRendering();
    const data = buffer.getChannelData(0);
    let sum = 0;
    let bad = 0;
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
      const v = data[i]!;
      if (!Number.isFinite(v)) bad++;
      sum += v * v;
      peak = Math.max(peak, Math.abs(v));
    }
    out[track.id] = { rms: bad > 0 ? Number.NaN : Math.sqrt(sum / data.length), peak };
  }
  return out;
}

/** Renders a whole soundtrack offline (stereo, 44.1 kHz) with a short reverb/delay tail. */
export async function renderTrack(id: string, tailSeconds = 2): Promise<AudioBuffer> {
  const track = TRACKS[id as keyof typeof TRACKS];
  if (!track) throw new Error(`Unknown track ${id}`);
  const sections = track.arrangement.map((name) => prepare(track.sections[name]!));
  const length = sections.reduce((sum, p) => sum + (p.section.bars * 16 * 60) / track.bpm / 4, 0);
  const ctx = new OfflineAudioContext(2, Math.round(44100 * (length + tailSeconds)), 44100);
  // A little headroom: the stereo mix peaks slightly higher than the mono self-test.
  const master = ctx.createGain();
  master.gain.value = 0.85;
  master.connect(ctx.destination);
  const buses = createBuses(ctx, master);
  let t = 0;
  for (const p of sections) t += scheduleSection(ctx, buses, p, t, track.bpm);
  return ctx.startRendering();
}

/** Renders a track to 16-bit PCM WAV bytes, base64 encoded (used for exporting the soundtrack). */
export async function renderTrackWavBase64(id: string): Promise<string> {
  const buffer = await renderTrack(id);
  const channels = buffer.numberOfChannels;
  const frames = buffer.length;
  const bytes = new Uint8Array(44 + frames * channels * 2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, s: string): void => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + frames * channels * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, frames * channels * 2, true);
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const v = Math.max(-1, Math.min(1, data[c]![i]!));
      view.setInt16(offset, Math.round(v * 32767), true);
      offset += 2;
    }
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
