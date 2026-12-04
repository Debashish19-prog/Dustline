import { DAMAGE_MULT, GRENADE } from '../config/game';
import type { WeaponDef } from '../config/weapons';
import { HitZone } from './hitscan';

/** Fraction of full damage left at a distance. */
export function falloff(w: WeaponDef, distance: number): number {
  if (distance <= w.falloffStart || w.falloffMin >= 1) return 1;
  if (distance >= w.falloffEnd) return w.falloffMin;
  const t = (distance - w.falloffStart) / (w.falloffEnd - w.falloffStart);
  return 1 + (w.falloffMin - 1) * t;
}

/** Damage of one pellet, as a whole number of hit points (at least 1). */
export function bulletDamage(w: WeaponDef, distance: number, zone: HitZone): number {
  let dmg: number;
  if (zone === HitZone.Head) dmg = w.headDamage ?? w.damage * DAMAGE_MULT.head;
  else if (zone === HitZone.Limb) dmg = w.damage * DAMAGE_MULT.limb;
  else dmg = w.damage * DAMAGE_MULT.body;
  const out = Math.round(dmg * falloff(w, distance));
  return out < 1 ? 1 : out;
}

/** Grenade damage at a distance from the blast: full inside the inner radius, zero at the outer. */
export function grenadeDamage(distance: number): number {
  if (distance <= GRENADE.innerRadius) return GRENADE.damage;
  if (distance >= GRENADE.outerRadius) return 0;
  const t = (distance - GRENADE.innerRadius) / (GRENADE.outerRadius - GRENADE.innerRadius);
  return Math.round(GRENADE.damage * (1 - t));
}
