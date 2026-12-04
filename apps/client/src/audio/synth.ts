/**
 * Every sound in the game is synthesised here from noise and sine waves when the game starts. There are
 * no audio files: nothing to download, and nothing borrowed from anywhere.
 */

export const SFX_RATE = 32000;
export const MUSIC_RATE = 22050;

class Rand {
  private s: number;
  constructor(seed: number) {
    this.s = seed | 0 || 1;
  }
  /** Uniform in [-1, 1). */
  next(): number {
    let x = this.s;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.s = x | 0 || 1;
    return ((x >>> 0) / 2147483648) - 1;
  }
}

const TAU = Math.PI * 2;
const buf = (sec: number, rate = SFX_RATE): Float32Array => new Float32Array(Math.ceil(sec * rate));

function noise(out: Float32Array, seed: number, gain = 1): Float32Array {
  const r = new Rand(seed);
  for (let i = 0; i < out.length; i++) out[i] = r.next() * gain;
  return out;
}

/** One-pole low-pass, in place. The cutoff may move over the sound. */
function lowpass(a: Float32Array, hz: number | ((t: number) => number), rate = SFX_RATE): Float32Array {
  let y = 0;
  for (let i = 0; i < a.length; i++) {
    const f = typeof hz === 'number' ? hz : hz(i / rate);
    const k = 1 - Math.exp((-TAU * f) / rate);
    y += (a[i]! - y) * k;
    a[i] = y;
  }
  return a;
}

function highpass(a: Float32Array, hz: number, rate = SFX_RATE): Float32Array {
  const k = 1 - Math.exp((-TAU * hz) / rate);
  let y = 0;
  for (let i = 0; i < a.length; i++) {
    y += (a[i]! - y) * k;
    a[i] = a[i]! - y;
  }
  return a;
}

/** Two-pole band-pass (constant skirt gain), in place. */
function bandpass(a: Float32Array, hz: number, q: number, rate = SFX_RATE): Float32Array {
  const w = (TAU * hz) / rate;
  const alpha = Math.sin(w) / (2 * q);
  const b0 = alpha;
  const a0 = 1 + alpha;
  const a1 = -2 * Math.cos(w);
  const a2 = 1 - alpha;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = (b0 * x - b0 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    a[i] = y;
  }
  return a;
}

function envelope(a: Float32Array, fn: (t: number) => number, rate = SFX_RATE): Float32Array {
  for (let i = 0; i < a.length; i++) a[i] = a[i]! * fn(i / rate);
  return a;
}

const decay = (tau: number) => (t: number) => Math.exp(-t / tau);

function mix(dst: Float32Array, src: Float32Array, gain = 1, atSec = 0, rate = SFX_RATE): Float32Array {
  const off = Math.round(atSec * rate);
  const n = Math.min(src.length, dst.length - off);
  for (let i = 0; i < n; i++) dst[off + i] = dst[off + i]! + src[i]! * gain;
  return dst;
}

/** A sine whose pitch glides from f0 to f1 with the given time constant. */
function sweep(out: Float32Array, f0: number, f1: number, tau: number, rate = SFX_RATE): Float32Array {
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const f = f1 + (f0 - f1) * Math.exp(-(i / rate) / tau);
    ph += (TAU * f) / rate;
    out[i] = Math.sin(ph);
  }
  return out;
}

function tone(out: Float32Array, hz: number, rate = SFX_RATE): Float32Array {
  for (let i = 0; i < out.length; i++) out[i] = Math.sin((TAU * hz * i) / rate);
  return out;
}

function saturate(a: Float32Array, drive: number): Float32Array {
  for (let i = 0; i < a.length; i++) a[i] = Math.tanh(a[i]! * drive);
  return a;
}

function normalize(a: Float32Array, peak = 0.9): Float32Array {
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    const v = Math.abs(a[i]!);
    if (v > m) m = v;
  }
  if (m > 0) {
    const k = peak / m;
    for (let i = 0; i < a.length; i++) a[i] = a[i]! * k;
  }
  return a;
}

/** Fades the last few milliseconds so a buffer never ends on a click. */
function tail(a: Float32Array, sec = 0.012, rate = SFX_RATE): Float32Array {
  const n = Math.min(a.length, Math.round(sec * rate));
  for (let i = 0; i < n; i++) a[a.length - 1 - i] = a[a.length - 1 - i]! * (i / n);
  return a;
}

// --- weapons -----------------------------------------------------------------------------------------

interface ShotSpec {
  dur: number;
  crackHz: number;
  crackTau: number;
  thump0: number;
  thump1: number;
  thumpTau: number;
  thumpGain: number;
  tailHz: number;
  tailTau: number;
  tailGain: number;
  drive: number;
}

const SHOTS: Record<string, ShotSpec> = {
  ar: { dur: 0.5, crackHz: 2300, crackTau: 0.034, thump0: 190, thump1: 58, thumpTau: 0.07, thumpGain: 1, tailHz: 900, tailTau: 0.15, tailGain: 0.34, drive: 2.4 },
  smg: { dur: 0.34, crackHz: 3100, crackTau: 0.021, thump0: 240, thump1: 88, thumpTau: 0.045, thumpGain: 0.7, tailHz: 1250, tailTau: 0.09, tailGain: 0.28, drive: 2 },
  sniper: { dur: 1.3, crackHz: 1650, crackTau: 0.065, thump0: 130, thump1: 38, thumpTau: 0.17, thumpGain: 1.35, tailHz: 620, tailTau: 0.45, tailGain: 0.5, drive: 3.2 },
  shotgun: { dur: 0.9, crackHz: 1250, crackTau: 0.075, thump0: 112, thump1: 36, thumpTau: 0.15, thumpGain: 1.45, tailHz: 520, tailTau: 0.3, tailGain: 0.5, drive: 3.4 },
  lmg: { dur: 0.55, crackHz: 1850, crackTau: 0.042, thump0: 150, thump1: 48, thumpTau: 0.09, thumpGain: 1.15, tailHz: 760, tailTau: 0.2, tailGain: 0.38, drive: 2.7 },
  pistol: { dur: 0.36, crackHz: 2850, crackTau: 0.027, thump0: 210, thump1: 80, thumpTau: 0.05, thumpGain: 0.8, tailHz: 1050, tailTau: 0.11, tailGain: 0.28, drive: 2.1 },
};

function gunshot(s: ShotSpec, seed: number): Float32Array {
  const out = buf(s.dur);
  // the snap of the bullet leaving: a few milliseconds of raw noise
  mix(out, envelope(noise(buf(0.03), seed), decay(0.0035)), 0.9);
  // the crack: noise focused around the weapon's bark
  mix(out, envelope(bandpass(noise(buf(s.dur), seed + 1), s.crackHz, 0.9), decay(s.crackTau)), 2.4);
  // the thump felt in the chest
  mix(out, envelope(sweep(buf(s.dur), s.thump0, s.thump1, s.thumpTau * 0.6), decay(s.thumpTau)), s.thumpGain);
  // the air rushing back in
  mix(out, envelope(lowpass(noise(buf(s.dur), seed + 2), s.tailHz), decay(s.tailTau)), s.tailGain * 2.2);
  return tail(normalize(saturate(out, s.drive)));
}

/** The same shot heard from far away: duller, with the report coming back off the buildings. */
function distant(near: Float32Array, seed: number): Float32Array {
  const out = buf(near.length / SFX_RATE + 0.9);
  const dull = lowpass(Float32Array.from(near), 1100);
  mix(out, dull, 1);
  mix(out, lowpass(Float32Array.from(dull), 700), 0.42, 0.13 + (seed % 5) * 0.01);
  mix(out, lowpass(Float32Array.from(dull), 480), 0.26, 0.31);
  mix(out, lowpass(Float32Array.from(dull), 340), 0.15, 0.52);
  return tail(normalize(out, 0.8), 0.05);
}

function click(hz: number, tau: number, seed: number, body = 0.4): Float32Array {
  const out = buf(tau * 6 + 0.01);
  mix(out, envelope(bandpass(noise(buf(out.length / SFX_RATE), seed), hz, 2.5), decay(tau)), 3);
  mix(out, envelope(tone(buf(out.length / SFX_RATE), hz * 0.31), decay(tau * 1.4)), body);
  return tail(normalize(out, 0.8), 0.004);
}

function slide(seed: number, dur: number, hz0: number, hz1: number): Float32Array {
  const out = noise(buf(dur), seed);
  lowpass(out, (t) => hz0 + (hz1 - hz0) * (t / dur));
  highpass(out, 500);
  envelope(out, (t) => Math.sin((Math.PI * t) / dur) ** 0.7);
  return tail(normalize(out, 0.5));
}

// --- movement ----------------------------------------------------------------------------------------

function footstep(kind: 'sand' | 'concrete' | 'metal' | 'wood' | 'water', seed: number): Float32Array {
  const out = buf(kind === 'metal' ? 0.26 : 0.16);
  const sec = out.length / SFX_RATE;
  switch (kind) {
    case 'sand':
      mix(out, envelope(lowpass(noise(buf(sec), seed), 1500), (t) => Math.exp(-t / 0.035) * Math.min(1, t / 0.006)), 2);
      mix(out, envelope(sweep(buf(sec), 110, 60, 0.03), decay(0.03)), 0.5);
      break;
    case 'concrete':
      mix(out, envelope(sweep(buf(sec), 150, 70, 0.02), decay(0.028)), 1);
      mix(out, envelope(bandpass(noise(buf(sec), seed), 2600, 1.2), decay(0.012)), 2.2);
      break;
    case 'metal':
      mix(out, envelope(sweep(buf(sec), 170, 90, 0.02), decay(0.03)), 0.8);
      mix(out, envelope(tone(buf(sec), 523 + (seed % 3) * 31), decay(0.07)), 0.4);
      mix(out, envelope(tone(buf(sec), 1187 + (seed % 5) * 23), decay(0.05)), 0.25);
      mix(out, envelope(bandpass(noise(buf(sec), seed), 3400, 2), decay(0.01)), 1.4);
      break;
    case 'wood':
      mix(out, envelope(sweep(buf(sec), 230, 150, 0.03), decay(0.035)), 1);
      mix(out, envelope(tone(buf(sec), 420), decay(0.022)), 0.4);
      mix(out, envelope(bandpass(noise(buf(sec), seed), 1800, 1.5), decay(0.01)), 1);
      break;
    case 'water':
      mix(out, envelope(bandpass(noise(buf(sec), seed), 900, 0.7), (t) => Math.exp(-t / 0.05) * Math.min(1, t / 0.01)), 2.5);
      break;
  }
  return tail(normalize(out, 0.7));
}

// --- combat feedback ---------------------------------------------------------------------------------

function hitTick(): Float32Array {
  const out = buf(0.07);
  mix(out, envelope(tone(buf(0.07), 1900), decay(0.012)), 0.7);
  mix(out, envelope(bandpass(noise(buf(0.07), 71), 4200, 3), decay(0.008)), 2);
  return tail(normalize(out, 0.7), 0.004);
}

function headDing(): Float32Array {
  const out = buf(0.32);
  mix(out, envelope(tone(buf(0.32), 1568), decay(0.07)), 0.6);
  mix(out, envelope(tone(buf(0.32), 2349), decay(0.05)), 0.45);
  mix(out, envelope(tone(buf(0.32), 3729), decay(0.03)), 0.2);
  mix(out, envelope(bandpass(noise(buf(0.05), 72), 5000, 3), decay(0.006)), 1.6);
  return tail(normalize(out, 0.75));
}

function killThud(): Float32Array {
  const out = buf(0.4);
  mix(out, envelope(sweep(buf(0.4), 320, 110, 0.05), decay(0.07)), 1);
  mix(out, envelope(tone(buf(0.4), 880), decay(0.09)), 0.35);
  mix(out, envelope(tone(buf(0.4), 1320), decay(0.12)), 0.3);
  return tail(normalize(out, 0.8));
}

function hurt(): Float32Array {
  const out = buf(0.22);
  mix(out, envelope(sweep(buf(0.22), 140, 55, 0.04), decay(0.05)), 1.2);
  mix(out, envelope(lowpass(noise(buf(0.22), 73), 900), decay(0.03)), 1.4);
  return tail(normalize(saturate(out, 1.8), 0.85));
}

function whoosh(seed: number, dur: number, hz: number): Float32Array {
  const out = noise(buf(dur), seed);
  bandpass(out, hz, 1.2);
  envelope(out, (t) => Math.sin((Math.PI * t) / dur) ** 2);
  return tail(normalize(out, 0.6));
}

function clink(seed: number): Float32Array {
  const out = buf(0.16);
  mix(out, envelope(tone(buf(0.16), 1240 + (seed % 4) * 60), decay(0.03)), 0.6);
  mix(out, envelope(tone(buf(0.16), 2890), decay(0.02)), 0.4);
  mix(out, envelope(bandpass(noise(buf(0.03), seed), 5200, 3), decay(0.004)), 1.5);
  return tail(normalize(out, 0.6));
}

function explosion(): Float32Array {
  const out = buf(2.4);
  mix(out, envelope(noise(buf(0.05), 81), decay(0.006)), 1);
  mix(out, envelope(lowpass(noise(buf(2.4), 82), (t) => 260 + 5200 * Math.exp(-t / 0.09)), decay(0.34)), 3.2);
  mix(out, envelope(sweep(buf(1.2), 95, 28, 0.16), decay(0.3)), 1.9);
  // debris pattering down afterwards
  mix(out, envelope(bandpass(noise(buf(2.2), 83), 1900, 0.6), (t) => Math.exp(-t / 0.7) * Math.min(1, t / 0.25)), 0.5, 0.15);
  return tail(normalize(saturate(out, 2.6), 0.95), 0.1);
}

// --- interface ---------------------------------------------------------------------------------------

function blip(f0: number, f1: number, dur: number, gain = 0.5): Float32Array {
  const out = sweep(buf(dur), f0, f1, dur * 0.4);
  envelope(out, (t) => Math.min(1, t / 0.004) * Math.exp(-t / (dur * 0.35)));
  return tail(normalize(out, gain));
}

function chord(notes: number[], dur: number, tau: number, gain: number): Float32Array {
  const out = buf(dur);
  notes.forEach((hz, i) => {
    const part = buf(dur - i * 0.07);
    for (let k = 0; k < part.length; k++) {
      const t = k / SFX_RATE;
      part[k] = (Math.sin(TAU * hz * t) + 0.35 * Math.sin(TAU * hz * 2 * t) + 0.12 * Math.sin(TAU * hz * 3 * t)) * Math.min(1, t / 0.01) * Math.exp(-t / tau);
    }
    mix(out, part, 1, i * 0.07);
  });
  return tail(normalize(out, gain), 0.05);
}

// --- loops -------------------------------------------------------------------------------------------

/** Makes the end of a loop blend into its start. */
function seamless(a: Float32Array, fadeSec: number, rate: number): Float32Array {
  const n = Math.round(fadeSec * rate);
  const out = a.subarray(0, a.length - n).slice();
  for (let i = 0; i < n; i++) {
    const k = i / n;
    out[i] = out[i]! * k + a[a.length - n + i]! * (1 - k);
  }
  return out;
}

function wind(): Float32Array {
  const rate = MUSIC_RATE;
  const sec = 9;
  const raw = noise(buf(sec, rate), 91);
  // brown-ish noise, then a slow gusting band
  lowpass(raw, 500, rate);
  const gust = noise(buf(sec, rate), 92);
  lowpass(gust, 0.35, rate);
  const hiss = bandpass(noise(buf(sec, rate), 93), 950, 0.5, rate);
  for (let i = 0; i < raw.length; i++) {
    const g = 0.55 + Math.max(-0.4, Math.min(0.45, gust[i]! * 40));
    raw[i] = raw[i]! * 4 * g + hiss[i]! * 0.5 * g * g;
  }
  return normalize(seamless(raw, 1.2, rate), 0.5);
}

/** Sixteen seconds of menu music: a slow minor progression, a low pulse, a few plucked notes. Stereo. */
function music(): [Float32Array, Float32Array] {
  const rate = MUSIC_RATE;
  const beat = 60 / 90;
  const bars = 4;
  const barSec = beat * 6;
  const total = Math.round(bars * barSec * rate);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  // one cycle of a soft saw: harmonics fall off quickly, so it never sounds harsh
  const table = new Float32Array(2048);
  for (let i = 0; i < table.length; i++) {
    let v = 0;
    for (let h = 1; h <= 7; h++) v += Math.sin((TAU * h * i) / table.length) / (h * h * 0.6 + 0.4);
    table[i] = v * 0.5;
  }
  const add = (ch: Float32Array, at: number, hz: number, dur: number, gain: number, attack: number, release: number): void => {
    const start = Math.round(at * rate);
    const n = Math.round((dur + release) * rate);
    let ph = 0;
    const inc = (hz * table.length) / rate;
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      const env = t < attack ? t / attack : t > dur ? Math.max(0, 1 - (t - dur) / release) : 1;
      // the tail of the last chord wraps round into the first bar, so the loop has no seam
      const j = (start + i) % total;
      ch[j] = ch[j]! + table[ph | 0]! * env * env * gain;
      ph += inc;
      if (ph >= table.length) ph -= table.length;
    }
  };
  const hz = (semitone: number): number => 146.83 * 2 ** (semitone / 12); // from D3
  // D minor, B flat, F, C: each chord as semitones above D3
  const chords = [
    [0, 7, 12, 15],
    [-4, 3, 8, 12],
    [3, 7, 12, 15],
    [-2, 5, 10, 14],
  ];
  const melody = [24, -1, 19, -1, 22, 19, 17, -1, 15, -1, 19, 17, 15, -1, 12, 14];
  chords.forEach((notes, bar) => {
    const at = bar * barSec;
    for (const n of notes) {
      add(left, at, hz(n) * 0.997, barSec - 0.3, 0.085, 1.1, 1.4);
      add(right, at, hz(n) * 1.003, barSec - 0.3, 0.085, 1.1, 1.4);
    }
    // bass on every other beat
    for (let b = 0; b < 6; b += 2) {
      add(left, at + b * beat, hz(notes[0]! - 12), beat * 0.9, 0.2, 0.02, 0.5);
      add(right, at + b * beat, hz(notes[0]! - 12), beat * 0.9, 0.2, 0.02, 0.5);
    }
  });
  melody.forEach((n, i) => {
    if (n < 0) return;
    const at = i * beat * 1.5;
    add(left, at, hz(n), 0.08, 0.07, 0.004, 1.1);
    add(right, at + 0.012, hz(n), 0.08, 0.055, 0.004, 1.1);
  });
  // a heartbeat of a drum on the first and fourth beat
  const kick = envelope(sweep(buf(0.3, rate), 120, 42, 0.04, rate), decay(0.09), rate);
  const hat = envelope(highpass(noise(buf(0.05, rate), 95), 5000, rate), decay(0.012), rate);
  for (let b = 0; b < bars * 6; b++) {
    const at = Math.round(b * beat * rate);
    if (b % 3 === 0)
      for (let i = 0; i < kick.length; i++) {
        const j = (at + i) % total;
        left[j] = left[j]! + kick[i]! * 0.32;
        right[j] = right[j]! + kick[i]! * 0.32;
      }
    const off = Math.round((b + 0.5) * beat * rate);
    for (let i = 0; i < hat.length; i++) {
      const j = (off + i) % total;
      left[j] = left[j]! + hat[i]! * 0.05;
      right[j] = right[j]! + hat[i]! * 0.07;
    }
  }
  lowpass(left, 3200, rate);
  lowpass(right, 3200, rate);
  let peak = 0;
  for (let i = 0; i < total; i++) peak = Math.max(peak, Math.abs(left[i]!), Math.abs(right[i]!));
  const k = 0.7 / (peak || 1);
  for (let i = 0; i < total; i++) {
    left[i] = left[i]! * k;
    right[i] = right[i]! * k;
  }
  return [left, right];
}

// --- the catalogue -----------------------------------------------------------------------------------

export interface SoundData {
  rate: number;
  channels: Float32Array[];
}

const mono = (a: Float32Array, rate = SFX_RATE): SoundData => ({ rate, channels: [a] });

/** Each entry builds one sound. They are run a few at a time so start-up never stalls. */
export const SOUND_RECIPES: Record<string, () => SoundData> = {
  shot_ar: () => mono(gunshot(SHOTS.ar!, 11)),
  shot_smg: () => mono(gunshot(SHOTS.smg!, 12)),
  shot_sniper: () => mono(gunshot(SHOTS.sniper!, 13)),
  shot_shotgun: () => mono(gunshot(SHOTS.shotgun!, 14)),
  shot_lmg: () => mono(gunshot(SHOTS.lmg!, 15)),
  shot_pistol: () => mono(gunshot(SHOTS.pistol!, 16)),
  far_ar: () => mono(distant(gunshot(SHOTS.ar!, 11), 1)),
  far_smg: () => mono(distant(gunshot(SHOTS.smg!, 12), 2)),
  far_sniper: () => mono(distant(gunshot(SHOTS.sniper!, 13), 3)),
  far_shotgun: () => mono(distant(gunshot(SHOTS.shotgun!, 14), 4)),
  far_lmg: () => mono(distant(gunshot(SHOTS.lmg!, 15), 5)),
  far_pistol: () => mono(distant(gunshot(SHOTS.pistol!, 16), 6)),
  dry: () => mono(click(2600, 0.006, 21, 0.2)),
  mag_out: () => {
    const out = buf(0.26);
    mix(out, click(1700, 0.01, 22), 0.9);
    mix(out, slide(23, 0.16, 3000, 900), 0.6, 0.05);
    return mono(tail(out));
  },
  mag_in: () => {
    const out = buf(0.24);
    mix(out, slide(24, 0.1, 900, 2600), 0.5);
    mix(out, click(1400, 0.012, 25, 0.7), 1, 0.09);
    return mono(tail(out));
  },
  bolt: () => {
    const out = buf(0.28);
    mix(out, click(2100, 0.009, 26), 0.9);
    mix(out, slide(27, 0.09, 1200, 3200), 0.4, 0.03);
    mix(out, click(1500, 0.013, 28, 0.6), 1, 0.13);
    return mono(tail(out));
  },
  shell: () => mono(click(1250, 0.014, 29, 0.8)),
  pump: () => {
    const out = buf(0.36);
    mix(out, slide(30, 0.1, 2400, 800), 0.6);
    mix(out, click(900, 0.016, 31, 0.9), 1, 0.08);
    mix(out, slide(32, 0.1, 800, 2400), 0.6, 0.16);
    mix(out, click(1100, 0.014, 33, 0.9), 1, 0.25);
    return mono(tail(out));
  },
  equip: () => {
    const out = buf(0.2);
    mix(out, whoosh(34, 0.14, 900), 0.5);
    mix(out, click(1600, 0.01, 35), 0.6, 0.1);
    return mono(tail(out));
  },
  step_sand_a: () => mono(footstep('sand', 41)),
  step_sand_b: () => mono(footstep('sand', 42)),
  step_concrete_a: () => mono(footstep('concrete', 43)),
  step_concrete_b: () => mono(footstep('concrete', 44)),
  step_metal_a: () => mono(footstep('metal', 45)),
  step_metal_b: () => mono(footstep('metal', 46)),
  step_wood_a: () => mono(footstep('wood', 47)),
  step_wood_b: () => mono(footstep('wood', 48)),
  step_water_a: () => mono(footstep('water', 49)),
  step_water_b: () => mono(footstep('water', 50)),
  land: () => {
    const out = buf(0.24);
    mix(out, footstep('concrete', 51), 1);
    mix(out, envelope(sweep(buf(0.22), 120, 50, 0.04), decay(0.05)), 0.9);
    return mono(tail(normalize(out, 0.8)));
  },
  jump: () => mono(whoosh(52, 0.16, 500)),
  hit: () => mono(hitTick()),
  headshot: () => mono(headDing()),
  kill: () => mono(killThud()),
  hurt: () => mono(hurt()),
  impact_dirt: () => mono(tail(normalize(envelope(lowpass(noise(buf(0.14), 61), 1800), decay(0.03)), 0.6))),
  impact_hard: () => mono(tail(normalize(envelope(bandpass(noise(buf(0.12), 62), 3000, 1), decay(0.018)), 0.6))),
  impact_metal: () => {
    const out = buf(0.3);
    mix(out, clink(63), 1);
    mix(out, envelope(tone(buf(0.3), 2140), decay(0.06)), 0.25);
    return mono(tail(normalize(out, 0.6)));
  },
  impact_wood: () => mono(footstep('wood', 64)),
  impact_flesh: () => mono(tail(normalize(envelope(lowpass(noise(buf(0.12), 65), 700), decay(0.025)), 0.7))),
  whiz: () => mono(whoosh(66, 0.12, 2600)),
  knife: () => mono(whoosh(67, 0.2, 1700)),
  knife_hit: () => {
    const out = buf(0.2);
    mix(out, envelope(lowpass(noise(buf(0.2), 68), 900), decay(0.03)), 2);
    mix(out, envelope(sweep(buf(0.2), 180, 70, 0.03), decay(0.04)), 0.8);
    return mono(tail(normalize(out, 0.8)));
  },
  pin: () => mono(click(3300, 0.008, 69, 0.2)),
  throw: () => mono(whoosh(70, 0.22, 800)),
  bounce: () => mono(clink(74)),
  explosion: () => mono(explosion()),
  ui_click: () => mono(blip(900, 640, 0.07, 0.35)),
  ui_back: () => mono(blip(520, 380, 0.09, 0.3)),
  ui_toggle: () => mono(blip(700, 980, 0.06, 0.3)),
  ui_error: () => mono(blip(220, 160, 0.2, 0.4)),
  ui_ready: () => mono(chord([523.25, 783.99], 0.4, 0.12, 0.4)),
  count: () => mono(blip(660, 660, 0.14, 0.45)),
  go: () => mono(chord([659.25, 987.77, 1318.5], 0.7, 0.2, 0.5)),
  spawn: () => mono(chord([392, 587.33], 0.5, 0.14, 0.35)),
  victory: () => mono(chord([392, 493.88, 587.33, 783.99], 2.2, 0.7, 0.6)),
  defeat: () => mono(chord([293.66, 349.23, 220, 174.61], 2.2, 0.7, 0.55)),
  levelup: () => mono(chord([523.25, 659.25, 783.99, 1046.5], 1.2, 0.35, 0.5)),
  wind: () => mono(wind(), MUSIC_RATE),
  music: () => ({ rate: MUSIC_RATE, channels: music() }),
};
