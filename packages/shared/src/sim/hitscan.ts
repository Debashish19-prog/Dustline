/** Ray tests against player hit volumes. Pure maths, no physics engine, so rewinding is just a lookup. */
import { HITBOX } from '../config/game';

export enum HitZone {
  Body = 0,
  Head = 1,
  Limb = 2,
}

export interface PlayerHit {
  t: number;
  zone: HitZone;
}

/** Entry distance of a ray into a sphere, or -1. */
function raySphere(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cy: number,
  cz: number,
  r: number,
): number {
  const mx = ox - cx;
  const my = oy - cy;
  const mz = oz - cz;
  const b = mx * dx + my * dy + mz * dz;
  const c = mx * mx + my * my + mz * mz - r * r;
  if (c > 0 && b > 0) return -1;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const t = -b - Math.sqrt(disc);
  return t < 0 ? 0 : t;
}

/** Entry distance of a ray into an upright capped cylinder centred on (cx, cz) spanning y0..y1, or -1. */
function rayCylinder(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cz: number,
  r: number,
  y0: number,
  y1: number,
): number {
  let tMin = 0;
  let tMax = Infinity;
  // side
  const mx = ox - cx;
  const mz = oz - cz;
  const a = dx * dx + dz * dz;
  const c = mx * mx + mz * mz - r * r;
  if (a < 1e-12) {
    if (c > 0) return -1;
  } else {
    const b = mx * dx + mz * dz;
    const disc = b * b - a * c;
    if (disc < 0) return -1;
    const sq = Math.sqrt(disc);
    const t0 = (-b - sq) / a;
    const t1 = (-b + sq) / a;
    if (t0 > tMin) tMin = t0;
    if (t1 < tMax) tMax = t1;
  }
  // caps
  if (dy > 1e-12 || dy < -1e-12) {
    let ta = (y0 - oy) / dy;
    let tb = (y1 - oy) / dy;
    if (ta > tb) {
      const tmp = ta;
      ta = tb;
      tb = tmp;
    }
    if (ta > tMin) tMin = ta;
    if (tb < tMax) tMax = tb;
  } else if (oy < y0 || oy > y1) return -1;
  return tMin <= tMax ? tMin : -1;
}

/**
 * Tests a ray against one player standing at feet position (px, py, pz) with the given body height.
 * Head beats torso beats limbs, because the limb volume wraps the other two.
 * Returns true and fills `out` on a hit within maxDist.
 */
export function rayVsPlayer(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  px: number,
  py: number,
  pz: number,
  height: number,
  maxDist: number,
  out: PlayerHit,
): boolean {
  // cheap reject: closest approach of the ray to the body's centre line
  const cy = py + height / 2;
  const mx = px - ox;
  const my = cy - oy;
  const mz = pz - oz;
  const along = mx * dx + my * dy + mz * dz;
  if (along < -1.5 || along > maxDist + 1.5) return false;
  const reach = height / 2 + 0.4;
  const perp2 = mx * mx + my * my + mz * mz - along * along;
  if (perp2 > reach * reach) return false;

  const head = raySphere(ox, oy, oz, dx, dy, dz, px, py + height - HITBOX.headDrop, pz, HITBOX.headRadius);
  if (head >= 0 && head <= maxDist) {
    out.t = head;
    out.zone = HitZone.Head;
    return true;
  }
  const torso = rayCylinder(
    ox,
    oy,
    oz,
    dx,
    dy,
    dz,
    px,
    pz,
    HITBOX.torsoRadius,
    py + height * HITBOX.torsoBottomFrac,
    py + height - HITBOX.torsoTopDrop,
  );
  if (torso >= 0 && torso <= maxDist) {
    out.t = torso;
    out.zone = HitZone.Body;
    return true;
  }
  const limb = rayCylinder(
    ox,
    oy,
    oz,
    dx,
    dy,
    dz,
    px,
    pz,
    HITBOX.limbRadius,
    py,
    py + height - HITBOX.limbTopDrop,
  );
  if (limb >= 0 && limb <= maxDist) {
    out.t = limb;
    out.zone = HitZone.Limb;
    return true;
  }
  return false;
}
