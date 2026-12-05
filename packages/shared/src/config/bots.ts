export type BotDifficulty = 'easy' | 'normal' | 'hard';

export interface BotTuning {
  /** Seconds between first seeing an enemy and starting to aim at them. */
  reaction: number;
  /** Standard aim error in radians, re-rolled a few times per second. */
  aimError: number;
  /** How quickly the aim closes on the target: fraction of the remaining angle per second. */
  trackRate: number;
  /** Maximum turn speed in radians per second. */
  turnSpeed: number;
  /** Bots fire in bursts of this many shots (automatic weapons)… */
  burst: [number, number];
  /** …and rest this many seconds between bursts. */
  burstPause: [number, number];
  /** Furthest distance at which an enemy is noticed, in metres. */
  viewDistance: number;
  /** Half field of view in radians. */
  halfFov: number;
  /** Chance per second of strafing while fighting. */
  strafe: number;
  /** Chance to throw a grenade when an enemy is seen at medium range. */
  grenadeChance: number;
  /** Below this much health a bot in a fight looks for cover. */
  coverHealth: number;
  /** Chance that it does, each time it has a reason to (hurt, or caught with an empty gun). */
  coverChance: number;
}

export const BOT_TUNING: Readonly<Record<BotDifficulty, BotTuning>> = {
  easy: {
    reaction: 0.55,
    aimError: 0.075,
    trackRate: 3.5,
    turnSpeed: 3.2,
    burst: [2, 4],
    burstPause: [0.5, 1.0],
    viewDistance: 38,
    halfFov: 0.9,
    strafe: 0.3,
    grenadeChance: 0.03,
    coverHealth: 25,
    coverChance: 0.3,
  },
  normal: {
    reaction: 0.32,
    aimError: 0.04,
    trackRate: 6,
    turnSpeed: 5,
    burst: [3, 6],
    burstPause: [0.3, 0.65],
    viewDistance: 55,
    halfFov: 1.05,
    strafe: 0.6,
    grenadeChance: 0.07,
    coverHealth: 40,
    coverChance: 0.7,
  },
  hard: {
    reaction: 0.18,
    aimError: 0.02,
    trackRate: 10,
    turnSpeed: 7.5,
    burst: [4, 9],
    burstPause: [0.15, 0.4],
    viewDistance: 75,
    halfFov: 1.2,
    strafe: 0.9,
    grenadeChance: 0.12,
    coverHealth: 50,
    coverChance: 0.95,
  },
};

export const BOT_NAMES = [
  'Brick',
  'Juno',
  'Marlow',
  'Pike',
  'Sable',
  'Tamsin',
  'Vesper',
  'Wren',
  'Calder',
  'Dune',
  'Ember',
  'Flint',
  'Gale',
  'Harrow',
  'Indigo',
  'Kestrel',
] as const;
