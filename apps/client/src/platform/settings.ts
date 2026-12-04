/**
 * Player settings. Kept in localStorage for an instant start and mirrored to Telegram's CloudStorage so
 * they follow the player to another device.
 */
import { DEFAULT_PRIMARY, isPrimary, type WeaponId } from '@dustline/shared';
import type { Quality } from '../render/quality';
import { tg } from './telegram';

export type Action =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'jump'
  | 'crouch'
  | 'sprint'
  | 'reload'
  | 'grenade'
  | 'melee'
  | 'swap'
  | 'scoreboard';

export const ACTION_LABELS: Record<Action, string> = {
  forward: 'Move forward',
  back: 'Move back',
  left: 'Strafe left',
  right: 'Strafe right',
  jump: 'Jump',
  crouch: 'Crouch',
  sprint: 'Sprint',
  reload: 'Reload',
  grenade: 'Grenade',
  melee: 'Knife',
  swap: 'Swap weapon',
  scoreboard: 'Scoreboard',
};

export const DEFAULT_KEYS: Record<Action, string> = {
  forward: 'KeyW',
  back: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  crouch: 'KeyC',
  sprint: 'ShiftLeft',
  reload: 'KeyR',
  grenade: 'KeyG',
  melee: 'KeyV',
  swap: 'KeyQ',
  scoreboard: 'Tab',
};

/** Where the player dragged a HUD control to, as an offset from its default place, and its size. */
export interface HudTweak {
  dx: number;
  dy: number;
  s: number;
}

export interface Settings {
  /** Look speed multiplier. */
  sensitivity: number;
  /** Extra multiplier while aiming down sights. */
  adsSensitivity: number;
  /** How much a fast swipe turns further than a slow one, 0–1. */
  lookAccel: number;
  /** 0 off, 1 light, 2 full. Touch only. */
  aimHelp: number;
  /** Fire by itself when the crosshair rests on an enemy. Touch only. */
  autoFire: boolean;
  invertY: boolean;
  quality: 'auto' | Quality;
  /** What the first-launch benchmark chose. */
  measured: Quality | null;
  showFps: boolean;
  master: number;
  sfx: number;
  music: number;
  blood: boolean;
  haptics: boolean;
  primary: WeaponId;
  hud: Record<string, HudTweak>;
  keys: Record<Action, string>;
}

export function defaultSettings(): Settings {
  return {
    sensitivity: 1,
    adsSensitivity: 0.7,
    lookAccel: 0.35,
    aimHelp: 2,
    autoFire: false,
    invertY: false,
    quality: 'auto',
    measured: null,
    showFps: false,
    master: 0.8,
    sfx: 1,
    music: 0.5,
    blood: true,
    haptics: true,
    primary: DEFAULT_PRIMARY,
    hud: {},
    keys: { ...DEFAULT_KEYS },
  };
}

const LOCAL_KEY = 'dustline.settings.v1';
const CLOUD_KEY = 'settings_v1';

const num = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const isQuality = (v: unknown): v is Quality => v === 'low' || v === 'medium' || v === 'high';

/** Builds valid settings from anything that was stored, field by field. */
function sanitize(raw: unknown): Settings {
  const d = defaultSettings();
  if (typeof raw !== 'object' || raw === null) return d;
  const r = raw as Record<string, unknown>;
  const s: Settings = {
    sensitivity: num(r.sensitivity, 0.2, 3, d.sensitivity),
    adsSensitivity: num(r.adsSensitivity, 0.2, 1.5, d.adsSensitivity),
    lookAccel: num(r.lookAccel, 0, 1, d.lookAccel),
    aimHelp: Math.round(num(r.aimHelp, 0, 2, d.aimHelp)),
    autoFire: bool(r.autoFire, d.autoFire),
    invertY: bool(r.invertY, d.invertY),
    quality: r.quality === 'auto' || isQuality(r.quality) ? r.quality : d.quality,
    measured: isQuality(r.measured) ? r.measured : null,
    showFps: bool(r.showFps, d.showFps),
    master: num(r.master, 0, 1, d.master),
    sfx: num(r.sfx, 0, 1, d.sfx),
    music: num(r.music, 0, 1, d.music),
    blood: bool(r.blood, d.blood),
    haptics: bool(r.haptics, d.haptics),
    primary: typeof r.primary === 'number' && isPrimary(r.primary) ? (r.primary as WeaponId) : d.primary,
    hud: {},
    keys: { ...d.keys },
  };
  if (typeof r.hud === 'object' && r.hud !== null) {
    for (const [k, v] of Object.entries(r.hud as Record<string, unknown>)) {
      if (k.length > 24 || typeof v !== 'object' || v === null) continue;
      const t = v as Record<string, unknown>;
      s.hud[k] = { dx: num(t.dx, -900, 900, 0), dy: num(t.dy, -500, 500, 0), s: num(t.s, 0.6, 1.6, 1) };
    }
  }
  if (typeof r.keys === 'object' && r.keys !== null) {
    for (const a of Object.keys(d.keys) as Action[]) {
      const v = (r.keys as Record<string, unknown>)[a];
      if (typeof v === 'string' && v.length > 0 && v.length < 24) s.keys[a] = v;
    }
  }
  return s;
}

class SettingsStore {
  current: Settings = defaultSettings();
  private timer: number | null = null;
  private readonly listeners = new Set<(s: Settings) => void>();

  /** Reads what this device remembers. Synchronous, so the first frame already uses it. */
  loadLocal(): void {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (raw) this.current = sanitize(JSON.parse(raw));
    } catch {
      /* corrupt or blocked storage: keep the defaults */
    }
  }

  /** Fetches the copy kept by Telegram. It wins over the local one, which may be from another account. */
  async loadCloud(): Promise<void> {
    const raw = await tg.cloudGet(CLOUD_KEY);
    if (!raw) return;
    try {
      const measured = this.current.measured;
      this.current = sanitize(JSON.parse(raw));
      // how fast this device is has nothing to do with the account
      this.current.measured = measured;
      this.emit();
    } catch {
      /* ignore a corrupt cloud copy */
    }
  }

  onChange(fn: (s: Settings) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Changes settings, tells everything that listens, and saves shortly afterwards. */
  update(patch: Partial<Settings>): void {
    Object.assign(this.current, patch);
    this.emit();
    this.saveSoon();
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this.current);
  }

  private saveSoon(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      const json = JSON.stringify(this.current);
      try {
        localStorage.setItem(LOCAL_KEY, json);
      } catch {
        /* storage full or blocked */
      }
      tg.cloudSet(CLOUD_KEY, json);
    }, 400);
  }

  /** The preset actually in use: the player's choice, or the measured one when set to Auto. */
  get quality(): Quality {
    const q = this.current.quality;
    return q === 'auto' ? (this.current.measured ?? 'medium') : q;
  }
}

export const settings = new SettingsStore();
