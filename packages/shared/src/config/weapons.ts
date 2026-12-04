import { TICK_RATE } from './game';

export enum WeaponId {
  Ranger = 0,
  Wasp = 1,
  Longbow = 2,
  Breacher = 3,
  Anvil = 4,
  P9 = 5,
  /** Not selectable; used as the "weapon" in kill events. */
  Knife = 6,
  Grenade = 7,
}

export type WeaponKind = 'ar' | 'smg' | 'sniper' | 'shotgun' | 'lmg' | 'pistol' | 'knife' | 'grenade';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  kind: WeaponKind;
  /** One-line description for the loadout screen. */
  blurb: string;
  slot: 'primary' | 'secondary';
  /** Hold to fire. Semi-automatic weapons need a fresh press for each shot. */
  auto: boolean;
  /** Rounds per minute. */
  rpm: number;
  /** Body damage per pellet. */
  damage: number;
  /** Fixed head damage. When unset, head damage is damage × the global headshot multiplier. */
  headDamage?: number;
  pellets: number;
  /** Damage is full up to falloffStart metres, then falls linearly to falloffMin (a fraction) at falloffEnd. */
  falloffStart: number;
  falloffEnd: number;
  falloffMin: number;
  magSize: number;
  /** Spare rounds carried on each life. */
  reserve: number;
  /** Seconds for a full magazine reload, or per shell when reloadPerShell is set. */
  reloadTime: number;
  reloadPerShell: boolean;
  /** Hitscan range in metres. */
  range: number;

  /** Cone half-angles in radians. */
  hipSpread: number;
  adsSpread: number;
  /** Extra spread at full walking speed. */
  moveSpread: number;
  /** Extra spread while airborne. */
  airSpread: number;
  /** Spread added by each shot, capped at bloomMax, shrinking at bloomDecay rad/s. */
  bloomPerShot: number;
  bloomMax: number;
  bloomDecay: number;
  /** Fixed extra cone for every pellet of a multi-pellet weapon. */
  pelletSpread: number;

  /** Radians of upward kick per shot before the pattern multiplier. */
  recoilV: number;
  /** Radians of random sideways kick per shot (±). */
  recoilH: number;
  /** Per-shot vertical multipliers; the last entry repeats. */
  recoilPattern: readonly number[];
  /** Per-shot sideways drift as a fraction of recoilH; the last entries repeat as a loop. */
  recoilDrift: readonly number[];
  /** Fraction of the recoil offset removed per second once the gun settles. */
  recoilRecover: number;
  /** Recoil multiplier while aiming. */
  adsRecoilMult: number;

  /** Zoom factor when aimed. */
  adsZoom: number;
  /** Seconds to raise or lower the sights. */
  adsTime: number;
  /** A scoped weapon hides the view model and shows a scope overlay when fully aimed. */
  scoped: boolean;
  /** Seconds to bring the weapon up after a swap. */
  equipTime: number;
  /** Movement speed multiplier while holding it. */
  moveMult: number;
}

const base = {
  pellets: 1,
  reloadPerShell: false,
  range: 250,
  airSpread: 0.035,
  pelletSpread: 0,
  scoped: false,
  moveMult: 1,
} as const;

export const WEAPONS: Readonly<Record<number, WeaponDef>> = {
  [WeaponId.Ranger]: {
    ...base,
    id: WeaponId.Ranger,
    name: 'Ranger AR',
    kind: 'ar',
    blurb: 'Dependable all-rounder. Good at every range, best at none.',
    slot: 'primary',
    auto: true,
    rpm: 600,
    damage: 26,
    falloffStart: 25,
    falloffEnd: 50,
    falloffMin: 0.7,
    magSize: 30,
    reserve: 90,
    reloadTime: 2.1,
    hipSpread: 0.022,
    adsSpread: 0.0022,
    moveSpread: 0.012,
    bloomPerShot: 0.0045,
    bloomMax: 0.03,
    bloomDecay: 0.16,
    recoilV: 0.0105,
    recoilH: 0.0042,
    recoilPattern: [1.5, 1.25, 1.1, 1.0, 1.0, 0.95, 0.9, 0.85, 0.8],
    recoilDrift: [0, 0.2, 0.5, 0.7, 0.4, -0.2, -0.6, -0.7, -0.3, 0.3],
    recoilRecover: 7,
    adsRecoilMult: 0.72,
    adsZoom: 1.25,
    adsTime: 0.2,
    equipTime: 0.45,
  },
  [WeaponId.Wasp]: {
    ...base,
    id: WeaponId.Wasp,
    name: 'Wasp',
    kind: 'smg',
    blurb: 'Fast-firing and light on its feet. Rules the alleys, fades at range.',
    slot: 'primary',
    auto: true,
    rpm: 850,
    damage: 20,
    falloffStart: 12,
    falloffEnd: 30,
    falloffMin: 0.6,
    magSize: 32,
    reserve: 128,
    reloadTime: 1.8,
    hipSpread: 0.018,
    adsSpread: 0.004,
    moveSpread: 0.006,
    airSpread: 0.02,
    bloomPerShot: 0.0035,
    bloomMax: 0.028,
    bloomDecay: 0.18,
    recoilV: 0.0078,
    recoilH: 0.0058,
    recoilPattern: [1.3, 1.1, 1.0, 1.0, 0.95, 0.9, 0.9, 0.85],
    recoilDrift: [0, -0.3, -0.6, -0.2, 0.4, 0.7, 0.3, -0.4],
    recoilRecover: 9,
    adsRecoilMult: 0.8,
    adsZoom: 1.25,
    adsTime: 0.15,
    equipTime: 0.35,
    moveMult: 1,
  },
  [WeaponId.Longbow]: {
    ...base,
    id: WeaponId.Longbow,
    name: 'Longbow',
    kind: 'sniper',
    blurb: 'Bolt-action. One to the head ends it. Useless from the hip.',
    slot: 'primary',
    auto: false,
    rpm: 55,
    damage: 90,
    headDamage: 200,
    falloffStart: 1000,
    falloffEnd: 1000,
    falloffMin: 1,
    magSize: 5,
    reserve: 25,
    reloadTime: 3.0,
    range: 400,
    hipSpread: 0.11,
    adsSpread: 0,
    moveSpread: 0.03,
    airSpread: 0.12,
    bloomPerShot: 0,
    bloomMax: 0,
    bloomDecay: 1,
    recoilV: 0.06,
    recoilH: 0.012,
    recoilPattern: [1],
    recoilDrift: [0],
    recoilRecover: 5,
    adsRecoilMult: 1,
    adsZoom: 4,
    adsTime: 0.32,
    scoped: true,
    equipTime: 0.6,
  },
  [WeaponId.Breacher]: {
    ...base,
    id: WeaponId.Breacher,
    name: 'Breacher',
    kind: 'shotgun',
    blurb: 'Pump shotgun. Eight pellets that settle arguments in doorways.',
    slot: 'primary',
    auto: false,
    rpm: 70,
    damage: 14,
    pellets: 8,
    falloffStart: 6,
    falloffEnd: 15,
    falloffMin: 0.3,
    magSize: 6,
    reserve: 30,
    reloadTime: 0.5,
    reloadPerShell: true,
    range: 60,
    hipSpread: 0.012,
    adsSpread: 0.006,
    moveSpread: 0.006,
    bloomPerShot: 0,
    bloomMax: 0,
    bloomDecay: 1,
    pelletSpread: 0.05,
    recoilV: 0.05,
    recoilH: 0.014,
    recoilPattern: [1],
    recoilDrift: [0],
    recoilRecover: 6,
    adsRecoilMult: 0.9,
    adsZoom: 1.15,
    adsTime: 0.2,
    equipTime: 0.5,
  },
  [WeaponId.Anvil]: {
    ...base,
    id: WeaponId.Anvil,
    name: 'Anvil',
    kind: 'lmg',
    blurb: 'Eighty rounds of suppression. Slow to reload, slow to aim.',
    slot: 'primary',
    auto: true,
    rpm: 700,
    damage: 24,
    falloffStart: 30,
    falloffEnd: 60,
    falloffMin: 0.7,
    magSize: 80,
    reserve: 160,
    reloadTime: 4.5,
    hipSpread: 0.03,
    adsSpread: 0.004,
    moveSpread: 0.02,
    bloomPerShot: 0.004,
    bloomMax: 0.036,
    bloomDecay: 0.12,
    recoilV: 0.0118,
    recoilH: 0.0062,
    recoilPattern: [1.7, 1.4, 1.2, 1.05, 1.0, 0.95, 0.9, 0.85, 0.8, 0.75],
    recoilDrift: [0, 0.4, 0.7, 0.5, 0.1, -0.4, -0.7, -0.5, -0.1, 0.3],
    recoilRecover: 5.5,
    adsRecoilMult: 0.7,
    adsZoom: 1.25,
    adsTime: 0.3,
    equipTime: 0.7,
    moveMult: 0.92,
  },
  [WeaponId.P9]: {
    ...base,
    id: WeaponId.P9,
    name: 'P9',
    kind: 'pistol',
    blurb: 'Sidearm. Faster to draw than a reload is to finish.',
    slot: 'secondary',
    auto: false,
    rpm: 400,
    damage: 28,
    falloffStart: 15,
    falloffEnd: 35,
    falloffMin: 0.6,
    magSize: 12,
    reserve: 48,
    reloadTime: 1.4,
    hipSpread: 0.012,
    adsSpread: 0.003,
    moveSpread: 0.006,
    airSpread: 0.025,
    bloomPerShot: 0.006,
    bloomMax: 0.03,
    bloomDecay: 0.2,
    recoilV: 0.018,
    recoilH: 0.006,
    recoilPattern: [1],
    recoilDrift: [0],
    recoilRecover: 10,
    adsRecoilMult: 0.8,
    adsZoom: 1.25,
    adsTime: 0.12,
    equipTime: 0.3,
  },
};

export const PRIMARY_WEAPONS: readonly WeaponId[] = [
  WeaponId.Ranger,
  WeaponId.Wasp,
  WeaponId.Longbow,
  WeaponId.Breacher,
  WeaponId.Anvil,
];
export const SECONDARY_WEAPON = WeaponId.P9;
export const DEFAULT_PRIMARY = WeaponId.Ranger;

export const WEAPON_NAMES: Readonly<Record<number, string>> = {
  [WeaponId.Ranger]: 'Ranger AR',
  [WeaponId.Wasp]: 'Wasp',
  [WeaponId.Longbow]: 'Longbow',
  [WeaponId.Breacher]: 'Breacher',
  [WeaponId.Anvil]: 'Anvil',
  [WeaponId.P9]: 'P9',
  [WeaponId.Knife]: 'Knife',
  [WeaponId.Grenade]: 'Frag grenade',
};

export function isPrimary(id: number): boolean {
  return PRIMARY_WEAPONS.includes(id as WeaponId);
}

/** Ticks between shots. Fractional, so 850 rpm averages out correctly. */
export function fireIntervalTicks(w: WeaponDef): number {
  return (60 / w.rpm) * TICK_RATE;
}
