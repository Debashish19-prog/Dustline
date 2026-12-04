/**
 * Sound playback. One AudioContext, a bus for effects and one for music, and a fixed pool of positional
 * voices so a firefight never creates panner nodes on the fly.
 */
import { Surface, WeaponId } from '@dustline/shared';
import { SOUND_RECIPES } from './synth';

const VOICES = 22;
/** Sounds further than this are not started at all. */
const MAX_DISTANCE = 110;

interface Voice {
  gain: GainNode;
  panner: PannerNode;
  source: AudioBufferSourceNode | null;
}

export interface PlayOptions {
  gain?: number;
  /** Playback speed; also shifts pitch. */
  rate?: number;
  /** Random pitch variation, ± this fraction. */
  vary?: number;
}

const SHOT_NAME: Record<number, string> = {
  [WeaponId.Ranger]: 'ar',
  [WeaponId.Wasp]: 'smg',
  [WeaponId.Longbow]: 'sniper',
  [WeaponId.Breacher]: 'shotgun',
  [WeaponId.Anvil]: 'lmg',
  [WeaponId.P9]: 'pistol',
};

const STEP_NAME: Record<number, string> = {
  [Surface.Sand]: 'sand',
  [Surface.Concrete]: 'concrete',
  [Surface.Metal]: 'metal',
  [Surface.Wood]: 'wood',
  [Surface.Cloth]: 'sand',
  [Surface.Water]: 'water',
};

const IMPACT_NAME: Record<number, string> = {
  [Surface.Sand]: 'impact_dirt',
  [Surface.Concrete]: 'impact_hard',
  [Surface.Metal]: 'impact_metal',
  [Surface.Wood]: 'impact_wood',
  [Surface.Cloth]: 'impact_dirt',
  [Surface.Water]: 'step_water_a',
  [Surface.Flesh]: 'impact_flesh',
};

class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private musicBus!: GainNode;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly voices: Voice[] = [];
  private next = 0;
  private music: AudioBufferSourceNode | null = null;
  private musicGain: GainNode | null = null;
  private ambience: AudioBufferSourceNode | null = null;
  private ambienceGain: GainNode | null = null;
  private wantMusic = false;
  private wantAmbience = false;
  private volumes = { master: 0.8, sfx: 1, music: 0.5 };
  private lx = 0;
  private ly = 0;
  private lz = 0;
  private preparing: Promise<void> | null = null;
  /** True once the browser has let the context start (after the first tap). */
  unlocked = false;

  /** Creates the audio graph. Safe to call before any user gesture: the context starts suspended. */
  init(): void {
    if (this.ctx) return;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor({ latencyHint: 'interactive' });
    } catch {
      return;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    // a gentle limiter, so eight rifles at once do not clip
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 12;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.18;
    this.master.connect(limiter).connect(ctx.destination);
    this.sfxBus = ctx.createGain();
    this.musicBus = ctx.createGain();
    this.sfxBus.connect(this.master);
    this.musicBus.connect(this.master);
    for (let i = 0; i < VOICES; i++) {
      const gain = ctx.createGain();
      const panner = ctx.createPanner();
      panner.panningModel = 'equalpower';
      panner.distanceModel = 'inverse';
      panner.refDistance = 5;
      panner.rolloffFactor = 1.15;
      panner.maxDistance = 400;
      gain.connect(panner).connect(this.sfxBus);
      this.voices.push({ gain, panner, source: null });
    }
    this.applyVolumes();

    const unlock = (): void => {
      void ctx.resume().then(() => {
        this.unlocked = ctx.state === 'running';
        if (this.unlocked) {
          window.removeEventListener('pointerdown', unlock, true);
          window.removeEventListener('keydown', unlock, true);
          this.syncLoops();
        }
      });
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void ctx.suspend();
      else if (this.unlocked) void ctx.resume();
    });
  }

  /** Synthesises every sound, a few per frame. Resolves when all are ready. */
  prepare(): Promise<void> {
    if (this.preparing) return this.preparing;
    const ctx = this.ctx;
    if (!ctx) return Promise.resolve();
    this.preparing = (async () => {
      const names = Object.keys(SOUND_RECIPES);
      let spent = performance.now();
      for (const name of names) {
        const data = SOUND_RECIPES[name]!();
        const b = ctx.createBuffer(data.channels.length, data.channels[0]!.length, data.rate);
        data.channels.forEach((ch, i) => b.getChannelData(i).set(ch));
        this.buffers.set(name, b);
        // give the frame back every few milliseconds
        if (performance.now() - spent > 6) {
          await new Promise<void>((r) => setTimeout(r, 0));
          spent = performance.now();
        }
      }
      this.syncLoops();
    })();
    return this.preparing;
  }

  setVolumes(master: number, sfx: number, music: number): void {
    this.volumes = { master, sfx, music };
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.volumes.master, t, 0.03);
    this.sfxBus.gain.setTargetAtTime(this.volumes.sfx, t, 0.03);
    this.musicBus.gain.setTargetAtTime(this.volumes.music, t, 0.03);
  }

  /** Where the player's ears are, and which way they face. */
  setListener(x: number, y: number, z: number, fx: number, fy: number, fz: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.lx = x;
    this.ly = y;
    this.lz = z;
    const l = ctx.listener;
    if (l.positionX) {
      l.positionX.value = x;
      l.positionY.value = y;
      l.positionZ.value = z;
      l.forwardX.value = fx;
      l.forwardY.value = fy;
      l.forwardZ.value = fz;
      l.upX.value = 0;
      l.upY.value = 1;
      l.upZ.value = 0;
    } else {
      // older Safari and Firefox
      (l as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(x, y, z);
      (l as unknown as { setOrientation(...a: number[]): void }).setOrientation(fx, fy, fz, 0, 1, 0);
    }
  }

  private source(name: string, o?: PlayOptions): AudioBufferSourceNode | null {
    const ctx = this.ctx;
    if (!ctx || !this.unlocked) return null;
    const b = this.buffers.get(name);
    if (!b) return null;
    const src = ctx.createBufferSource();
    src.buffer = b;
    let rate = o?.rate ?? 1;
    if (o?.vary) rate *= 1 + (Math.random() * 2 - 1) * o.vary;
    src.playbackRate.value = rate;
    return src;
  }

  /** Plays a sound with no position: interface, the player's own weapon, feedback. */
  play(name: string, o?: PlayOptions): void {
    const src = this.source(name, o);
    if (!src || !this.ctx) return;
    const g = this.ctx.createGain();
    g.gain.value = o?.gain ?? 1;
    src.connect(g).connect(this.sfxBus);
    src.onended = () => {
      src.disconnect();
      g.disconnect();
    };
    src.start();
  }

  /** Plays a sound at a place in the world. */
  playAt(name: string, x: number, y: number, z: number, o?: PlayOptions): void {
    const dx = x - this.lx;
    const dy = y - this.ly;
    const dz = z - this.lz;
    if (dx * dx + dy * dy + dz * dz > MAX_DISTANCE * MAX_DISTANCE) return;
    const src = this.source(name, o);
    if (!src) return;
    const v = this.voices[this.next]!;
    this.next = (this.next + 1) % this.voices.length;
    if (v.source) {
      // steal the oldest voice
      try {
        v.source.onended = null;
        v.source.stop();
        v.source.disconnect();
      } catch {
        /* already stopped */
      }
    }
    v.gain.gain.value = o?.gain ?? 1;
    const p = v.panner;
    if (p.positionX) {
      p.positionX.value = x;
      p.positionY.value = y;
      p.positionZ.value = z;
    } else {
      (p as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(x, y, z);
    }
    src.connect(v.gain);
    v.source = src;
    src.onended = () => {
      src.disconnect();
      if (v.source === src) v.source = null;
    };
    src.start();
  }

  /** The player's own shot: loud, centred, slightly different each time. */
  ownShot(weapon: number): void {
    const n = SHOT_NAME[weapon];
    if (n) this.play(`shot_${n}`, { gain: 0.85, vary: 0.035 });
  }

  /** Somebody else's shot: the close sound nearby, crossing over to the distant one with its echo. */
  shotAt(weapon: number, x: number, y: number, z: number): void {
    const n = SHOT_NAME[weapon];
    if (!n) return;
    const dx = x - this.lx;
    const dy = y - this.ly;
    const dz = z - this.lz;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const far = Math.min(1, Math.max(0, (d - 14) / 36));
    if (far < 1) this.playAt(`shot_${n}`, x, y, z, { gain: 1.5 * (1 - far), vary: 0.04 });
    if (far > 0) this.playAt(`far_${n}`, x, y, z, { gain: 2.6 * far, vary: 0.04 });
  }

  footstep(surface: number, x: number, y: number, z: number, own: boolean, loud: number): void {
    const n = STEP_NAME[surface] ?? 'concrete';
    const name = `step_${n}_${Math.random() < 0.5 ? 'a' : 'b'}`;
    if (own) this.play(name, { gain: 0.28 * loud, vary: 0.12 });
    else this.playAt(name, x, y, z, { gain: 1.1 * loud, vary: 0.12 });
  }

  impact(surface: number, x: number, y: number, z: number): void {
    const n = IMPACT_NAME[surface];
    if (n) this.playAt(n, x, y, z, { gain: 0.8, vary: 0.2 });
  }

  private loop(name: string, bus: GainNode, level: number): { src: AudioBufferSourceNode; gain: GainNode } | null {
    const ctx = this.ctx;
    const b = this.buffers.get(name);
    if (!ctx || !b || !this.unlocked) return null;
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(level, ctx.currentTime, 0.6);
    src.connect(gain).connect(bus);
    src.start();
    return { src, gain };
  }

  private fadeOut(src: AudioBufferSourceNode | null, gain: GainNode | null): void {
    if (!src || !gain || !this.ctx) return;
    gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.25);
    setTimeout(() => {
      try {
        src.stop();
        src.disconnect();
        gain.disconnect();
      } catch {
        /* already gone */
      }
    }, 1200);
  }

  /** Starts or stops the loops so they match what was last asked for. */
  private syncLoops(): void {
    if (this.wantMusic && !this.music) {
      const l = this.loop('music', this.musicBus, 0.9);
      if (l) {
        this.music = l.src;
        this.musicGain = l.gain;
      }
    } else if (!this.wantMusic && this.music) {
      this.fadeOut(this.music, this.musicGain);
      this.music = null;
      this.musicGain = null;
    }
    if (this.wantAmbience && !this.ambience) {
      const l = this.loop('wind', this.sfxBus, 0.5);
      if (l) {
        this.ambience = l.src;
        this.ambienceGain = l.gain;
      }
    } else if (!this.wantAmbience && this.ambience) {
      this.fadeOut(this.ambience, this.ambienceGain);
      this.ambience = null;
      this.ambienceGain = null;
    }
  }

  setMusic(on: boolean): void {
    this.wantMusic = on;
    this.syncLoops();
  }

  setAmbience(on: boolean): void {
    this.wantAmbience = on;
    this.syncLoops();
  }
}

export const audio = new AudioEngine();
