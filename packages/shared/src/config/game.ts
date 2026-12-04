/**
 * Every gameplay number from section 3 of the brief lives in this folder so it can be tuned after playtests.
 * Nothing in the simulation hard-codes a rule value.
 */

/** Simulation rate. Client prediction and the server both step at this rate. */
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const TICK_MS = 1000 / TICK_RATE;
/** Snapshots per second sent to every client. */
export const SNAPSHOT_RATE = 30;
export const TICKS_PER_SNAPSHOT = TICK_RATE / SNAPSHOT_RATE;

export const secToTicks = (s: number): number => Math.max(1, Math.round(s * TICK_RATE));

export const MOVE = {
  walkSpeed: 5.0,
  sprintSpeed: 7.0,
  crouchSpeed: 2.5,
  /** Speed multiplier while fully aimed down sights. */
  adsSpeedMult: 0.65,
  jumpHeight: 1.1,
  gravity: 20,
  /** Kerbs and stair lips up to this height are stepped over without jumping. */
  stepUp: 0.35,
  /** Ground acceleration and braking in m/s². High values give the snappy arcade feel. */
  groundAccel: 70,
  groundBrake: 55,
  /** Air acceleration in m/s². Low, so jumps commit to a direction but can still be nudged. */
  airAccel: 16,
  /** Sprint needs the stick pushed at least this far forward. */
  sprintForwardMin: 0.6,
  maxSlopeDeg: 50,
  slideSlopeDeg: 45,
  snapToGround: 0.35,
  /** Gap kept between the capsule and geometry. */
  skin: 0.02,
} as const;

export const BODY = {
  radius: 0.35,
  standHeight: 1.8,
  crouchHeight: 1.2,
  eyeStand: 1.62,
  eyeCrouch: 1.05,
  /** Seconds to move between standing and crouched. */
  crouchTime: 0.15,
} as const;

/** Hit volumes, as fractions of the current body height where it makes sense. */
export const HITBOX = {
  headRadius: 0.17,
  /** Head centre sits this far below the top of the body. */
  headDrop: 0.17,
  torsoRadius: 0.25,
  /** Torso spans from this fraction of body height up to (height - torsoTopDrop). */
  torsoBottomFrac: 0.48,
  torsoTopDrop: 0.3,
  limbRadius: 0.37,
  limbTopDrop: 0.26,
} as const;

export const DAMAGE_MULT = {
  head: 2.0,
  body: 1.0,
  limb: 0.85,
} as const;

export const HEALTH = {
  max: 100,
  /** Seconds without taking damage before regeneration starts. */
  regenDelay: 5,
  /** HP per second once regenerating. */
  regenRate: 25,
  respawnTime: 4,
  /** Seconds of spawn protection. Ends early when the player fires. */
  spawnProtection: 2,
} as const;

export const SCORE = {
  kill: 100,
  assist: 50,
  /** Damage dealt to the victim needed to earn an assist. */
  assistMinDamage: 30,
  headshotBonus: 25,
} as const;

export const MATCH = {
  maxPlayers: 8,
  teamSize: 4,
  scoreLimit: 40,
  timeLimitSec: 8 * 60,
  /** Humans needed before the host can start a friends match. Practice rooms need one. */
  minHumansToStart: 2,
  countdownSec: 3,
  /** How long the results screen stays up before the room returns to the lobby on its own. */
  endScreenSec: 30,
  scoreLimitOptions: [20, 30, 40, 50, 75],
  timeLimitOptions: [5 * 60, 8 * 60, 10 * 60, 15 * 60],
} as const;

export const GRENADE = {
  fuse: 2.5,
  /** Full damage inside this radius… */
  innerRadius: 2,
  /** …falling linearly to zero at this radius. */
  outerRadius: 6,
  damage: 100,
  throwSpeed: 17,
  /** Extra upward tilt added to the throw direction, in radians. */
  throwLift: 0.18,
  radius: 0.08,
  restitution: 0.42,
  /** Fraction of tangential speed kept on each bounce. */
  bounceFriction: 0.72,
  perLife: 1,
  /** Seconds after a throw before the weapon can fire again. */
  recover: 0.45,
} as const;

export const KNIFE = {
  damage: 55,
  reach: 2,
  /** Swing duration in seconds; also the cooldown. */
  swing: 0.45,
  /** Seconds into the swing at which the hit is tested. */
  hitDelay: 0.1,
  /** Half-angle of the hit cone in radians. */
  cone: 0.5,
} as const;

/** Cosmetic progression. Levelling up changes nothing else in v1. */
export const XP = {
  winBonus: 250,
  drawBonus: 125,
  lossBonus: 75,
  /** XP needed to go from level n to n+1 is base + perLevel * (n - 1). */
  base: 600,
  perLevel: 150,
  maxLevel: 99,
} as const;

export function levelFromXp(xp: number): { level: number; into: number; need: number } {
  let level = 1;
  let rest = Math.max(0, Math.floor(xp));
  while (level < XP.maxLevel) {
    const need = XP.base + XP.perLevel * (level - 1);
    if (rest < need) return { level, into: rest, need };
    rest -= need;
    level++;
  }
  return { level, into: 0, need: 1 };
}
