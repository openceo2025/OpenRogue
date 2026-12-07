import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Synthesizes the built-in background music and sound effects from waveforms and writes them as WAV
 * files. Nothing comes from outside sources, and noise comes from a seeded generator, so every run
 * writes the same bytes.
 *
 * Usage: npm run make:sounds -- [--only <name,...>] [--out <folder>]
 *
 * Sounds not defined here (se-equip, se-levelup, se-pickup, se-stairs, se-swing) were synthesized for
 * this project in September 2026; see docs/asset-provenance.md.
 */

const RATE = 22050;
const DEFAULT_OUT = "public/content/default/assets/audio";

type Wave = "square" | "triangle" | "saw" | "sine" | "noise";

interface Note {
  wave: Wave;
  /** Start and length in seconds. */
  at: number;
  length: number;
  /** Pitch in Hz; a pair slides exponentially from the first to the second over the note. For noise, how often the noise changes. */
  freq: number | [number, number];
  volume: number;
  /** Fraction of each cycle a square wave is high. */
  duty?: number;
  /** Seconds to rise from silence and to fall back to it at the end. */
  attack?: number;
  release?: number;
  /** Time constant of an exponential fade over the note, in seconds. */
  decay?: number;
  /** Pitch wobble: cycles per second and depth as a fraction of the pitch. */
  vibrato?: [number, number];
  /** One-pole low-pass cutoff in Hz. */
  lowpass?: number;
}

class Track {
  readonly samples: Float32Array;
  private noiseState = 0x1234567;

  /** A looping track wraps notes that run past its end around to its start, so the loop has no seam. */
  constructor(
    seconds: number,
    private readonly loop = false,
  ) {
    this.samples = new Float32Array(Math.round(seconds * RATE));
  }

  add(note: Note): void {
    const { at, length, volume } = note;
    const attack = note.attack ?? 0.004;
    const release = Math.min(note.release ?? 0.02, length / 2);
    const [from, to] = typeof note.freq === "number" ? [note.freq, note.freq] : note.freq;
    const duty = note.duty ?? 0.5;
    const count = Math.round(length * RATE);
    const start = Math.round(at * RATE);
    const smoothing = note.lowpass ? 1 - Math.exp((-2 * Math.PI * note.lowpass) / RATE) : 1;
    let phase = 0;
    let held = this.nextNoise();
    let filtered = 0;
    for (let index = 0; index < count; index += 1) {
      const time = index / RATE;
      const progress = index / count;
      let frequency = from * (to / from) ** progress;
      if (note.vibrato) frequency *= 1 + note.vibrato[1] * Math.sin(2 * Math.PI * note.vibrato[0] * time);
      phase += frequency / RATE;
      if (phase >= 1) {
        phase -= Math.floor(phase);
        if (note.wave === "noise") held = this.nextNoise();
      }
      let value: number;
      switch (note.wave) {
        case "square":
          value = phase < duty ? 1 : -1;
          break;
        case "triangle":
          value = 4 * Math.abs(phase - 0.5) - 1;
          break;
        case "saw":
          value = 2 * phase - 1;
          break;
        case "sine":
          value = Math.sin(2 * Math.PI * phase);
          break;
        case "noise":
          value = held;
          break;
      }
      filtered += (value - filtered) * smoothing;
      let envelope = Math.min(1, time / attack, (length - time) / release);
      if (note.decay) envelope *= Math.exp(-time / note.decay);
      const target = start + index;
      const slot = this.loop ? target % this.samples.length : target;
      if (slot < this.samples.length) this.samples[slot] += filtered * envelope * volume;
    }
  }

  /** Scales the track so its peak is at most `peak` and its loudness at most `rms`. */
  finish(peak: number, rms = 1): Float32Array {
    let highest = 0;
    let power = 0;
    for (const sample of this.samples) {
      highest = Math.max(highest, Math.abs(sample));
      power += sample * sample;
    }
    const loudness = Math.sqrt(power / this.samples.length);
    const scale = Math.min(peak / highest, rms / loudness);
    return this.samples.map((sample) => sample * scale);
  }

  private nextNoise(): number {
    this.noiseState = (Math.imul(this.noiseState, 1103515245) + 12345) >>> 0;
    return (this.noiseState >>> 8) / 0x800000 - 1;
  }
}

/** Frequency of a MIDI note number: 69 is A4 (440 Hz). */
const midi = (number: number) => 440 * 2 ** ((number - 69) / 12);

const SOUNDS: Record<string, () => Float32Array> = {
  /** A message appears: two soft rising blips. */
  "se-message": () => {
    const track = new Track(0.15);
    track.add({ wave: "square", duty: 0.25, at: 0, length: 0.05, freq: midi(83), volume: 0.5, release: 0.015 });
    track.add({ wave: "square", duty: 0.25, at: 0.05, length: 0.1, freq: midi(88), volume: 0.45, decay: 0.045 });
    track.add({ wave: "triangle", at: 0.05, length: 0.1, freq: midi(76), volume: 0.3, decay: 0.05 });
    return track.finish(0.22);
  },

  /** The player's attack lands: a bright crack over a quick falling punch. */
  "se-attack": () => {
    const track = new Track(0.2);
    track.add({ wave: "noise", at: 0, length: 0.08, freq: 9000, volume: 0.8, decay: 0.025, lowpass: 6000 });
    track.add({ wave: "square", at: 0, length: 0.16, freq: [340, 110], volume: 0.55, decay: 0.06 });
    track.add({ wave: "triangle", at: 0.005, length: 0.18, freq: [170, 55], volume: 0.6, decay: 0.07 });
    return track.finish(0.5);
  },

  /** An enemy's attack lands on the player: a duller, heavier thud. */
  "se-hit": () => {
    const track = new Track(0.22);
    track.add({ wave: "noise", at: 0, length: 0.12, freq: 2600, volume: 0.6, decay: 0.04, lowpass: 2400 });
    track.add({ wave: "square", duty: 0.125, at: 0, length: 0.2, freq: [190, 65], volume: 0.5, decay: 0.07 });
    track.add({ wave: "triangle", at: 0.01, length: 0.2, freq: [95, 40], volume: 0.7, decay: 0.08 });
    return track.finish(0.5);
  },

  /** An item is used: a short sparkling run up a major chord. */
  "se-item": () => {
    const track = new Track(0.34);
    [79, 83, 86, 91].forEach((number, index) => {
      track.add({ wave: "triangle", at: index * 0.05, length: 0.14, freq: midi(number), volume: 0.6, decay: 0.05 });
      track.add({ wave: "square", duty: 0.125, at: index * 0.05, length: 0.1, freq: midi(number - 12), volume: 0.18, decay: 0.04 });
    });
    return track.finish(0.42);
  },

  /** An enemy is defeated: a falling sweep that bursts into noise. */
  "se-defeat": () => {
    const track = new Track(0.42);
    track.add({ wave: "triangle", at: 0, length: 0.04, freq: midi(81), volume: 0.5, release: 0.02 });
    track.add({ wave: "square", at: 0.02, length: 0.3, freq: [620, 80], volume: 0.45, decay: 0.14 });
    track.add({ wave: "noise", at: 0.04, length: 0.38, freq: 7000, volume: 0.5, decay: 0.12, lowpass: 3500 });
    return track.finish(0.5);
  },

  /** The dungeon is cleared: a rising fanfare ending on a held high note. */
  "se-clear": () => {
    const track = new Track(0.95);
    [72, 76, 79].forEach((number, index) => {
      track.add({ wave: "square", duty: 0.25, at: index * 0.1, length: 0.09, freq: midi(number), volume: 0.45, release: 0.015 });
    });
    track.add({ wave: "square", duty: 0.25, at: 0.3, length: 0.65, freq: midi(84), volume: 0.45, decay: 0.4, vibrato: [6, 0.01] });
    track.add({ wave: "triangle", at: 0.3, length: 0.65, freq: midi(76), volume: 0.35, decay: 0.45 });
    track.add({ wave: "triangle", at: 0.3, length: 0.65, freq: midi(60), volume: 0.45, decay: 0.5 });
    return track.finish(0.45);
  },

  /** The player falls: three slow falling notes in a minor key. */
  "se-gameover": () => {
    const track = new Track(1.05);
    track.add({ wave: "square", at: 0, length: 0.22, freq: midi(64), volume: 0.4, release: 0.04 });
    track.add({ wave: "square", at: 0.24, length: 0.22, freq: midi(60), volume: 0.4, release: 0.04 });
    track.add({ wave: "square", at: 0.48, length: 0.57, freq: [midi(57), midi(55)], volume: 0.4, decay: 0.35, vibrato: [5, 0.012] });
    track.add({ wave: "triangle", at: 0, length: 0.46, freq: midi(45), volume: 0.5, release: 0.05 });
    track.add({ wave: "triangle", at: 0.48, length: 0.57, freq: midi(41), volume: 0.55, decay: 0.4 });
    return track.finish(0.32);
  },

  /**
   * Dungeon background music: four bars in A minor at 100 beats per minute (Am, F, Dm, E), looping
   * without a seam. Bass on eighth notes, a quiet sixteenth-note arpeggio, a slow lead, and soft drums.
   */
  "bgm-dungeon": () => {
    const beat = 0.6;
    const track = new Track(16 * beat, true);
    const bars: Array<{ root: number; arpeggio: number[] }> = [
      { root: 45, arpeggio: [69, 72, 76, 72] },
      { root: 41, arpeggio: [65, 69, 72, 69] },
      { root: 38, arpeggio: [62, 65, 69, 65] },
      { root: 40, arpeggio: [64, 68, 71, 68] },
    ];
    bars.forEach(({ root, arpeggio }, bar) => {
      const barStart = bar * 4 * beat;
      for (let eighth = 0; eighth < 8; eighth += 1) {
        const number = eighth === 3 || eighth === 7 ? root + 12 : root;
        track.add({ wave: "triangle", at: barStart + eighth * (beat / 2), length: beat / 2 - 0.03, freq: midi(number), volume: 0.55, release: 0.03 });
      }
      for (let sixteenth = 0; sixteenth < 16; sixteenth += 1) {
        track.add({
          wave: "square",
          duty: 0.125,
          at: barStart + sixteenth * (beat / 4),
          length: beat / 4,
          freq: midi(arpeggio[sixteenth % 4]),
          volume: 0.13,
          decay: 0.07,
        });
      }
      for (const kick of [0, 2]) {
        track.add({ wave: "sine", at: barStart + kick * beat, length: 0.14, freq: [130, 45], volume: 0.55, decay: 0.05 });
      }
      for (const snare of [1, 3]) {
        track.add({ wave: "noise", at: barStart + snare * beat, length: 0.12, freq: 5000, volume: 0.2, decay: 0.04, lowpass: 3000 });
      }
      for (let offbeat = 0; offbeat < 4; offbeat += 1) {
        track.add({ wave: "noise", at: barStart + (offbeat + 0.5) * beat, length: 0.04, freq: 11000, volume: 0.07, decay: 0.012 });
      }
    });
    // Lead melody as [start beat, length in beats, MIDI note].
    const melody: Array<[number, number, number]> = [
      [0, 1.5, 76], [1.5, 0.5, 74], [2, 1, 72], [3, 1, 76],
      [4, 2, 77], [6, 1, 76], [7, 1, 72],
      [8, 1.5, 74], [9.5, 0.5, 72], [10, 1, 69], [11, 1, 74],
      [12, 1, 71], [13, 1, 72], [14, 2, 68],
    ];
    for (const [start, length, number] of melody) {
      track.add({
        wave: "square",
        duty: 0.25,
        at: start * beat,
        length: length * beat - 0.04,
        freq: midi(number),
        volume: 0.26,
        attack: 0.01,
        release: 0.06,
        decay: length * beat * 1.6,
        vibrato: [5, 0.008],
      });
    }
    return track.finish(0.4, 0.075);
  },
};

function wavFile(samples: Float32Array): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, index) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32767), index * 2));
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function parseArguments(args: string[]): { only?: string[]; out: string } {
  let only: string[] | undefined;
  let out = DEFAULT_OUT;
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index + 1];
    if (args[index] === "--only" && value) only = value.split(",").map((name) => name.trim().replace(/\.wav$/, ""));
    else if (args[index] === "--out" && value) out = value;
    else usage(`Unknown option ${args[index]}.`);
    index += 1;
  }
  const unknown = only?.filter((name) => !(name in SOUNDS)) ?? [];
  if (unknown.length > 0) usage(`Unknown sound ${unknown.join(", ")}. Sounds: ${Object.keys(SOUNDS).join(", ")}.`);
  return { only, out };
}

function usage(problem: string): never {
  console.error(`${problem}\nUsage: npm run make:sounds -- [--only <name,...>] [--out <folder>]`);
  process.exit(2);
}

const options = parseArguments(process.argv.slice(2));
mkdirSync(resolve(options.out), { recursive: true });
for (const [name, make] of Object.entries(SOUNDS)) {
  if (options.only && !options.only.includes(name)) continue;
  const samples = make();
  writeFileSync(resolve(options.out, `${name}.wav`), wavFile(samples));
  console.log(`${name}.wav  ${(samples.length / RATE).toFixed(2)} s`);
}
