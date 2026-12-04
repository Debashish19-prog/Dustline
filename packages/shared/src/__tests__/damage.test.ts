import { describe, expect, it } from 'vitest';
import { DAMAGE_MULT, GRENADE, HITBOX, BODY } from '../config/game';
import { WEAPONS, WeaponId, fireIntervalTicks } from '../config/weapons';
import { bulletDamage, falloff, grenadeDamage } from '../sim/damage';
import { HitZone, rayVsPlayer, type PlayerHit } from '../sim/hitscan';

const W = (id: WeaponId) => WEAPONS[id]!;

describe('damage and falloff', () => {
  it('matches the spec table at point-blank range', () => {
    expect(bulletDamage(W(WeaponId.Ranger), 5, HitZone.Body)).toBe(26);
    expect(bulletDamage(W(WeaponId.Wasp), 5, HitZone.Body)).toBe(20);
    expect(bulletDamage(W(WeaponId.Longbow), 5, HitZone.Body)).toBe(90);
    expect(bulletDamage(W(WeaponId.Breacher), 3, HitZone.Body)).toBe(14);
    expect(bulletDamage(W(WeaponId.Anvil), 5, HitZone.Body)).toBe(24);
    expect(bulletDamage(W(WeaponId.P9), 5, HitZone.Body)).toBe(28);
  });

  it('falls off linearly between the start and end distances', () => {
    const ar = W(WeaponId.Ranger);
    expect(falloff(ar, 25)).toBe(1);
    expect(falloff(ar, 37.5)).toBeCloseTo(0.85, 6);
    expect(falloff(ar, 50)).toBeCloseTo(0.7, 6);
    expect(falloff(ar, 500)).toBeCloseTo(0.7, 6);
    expect(bulletDamage(ar, 50, HitZone.Body)).toBe(18); // 26 × 0.7 = 18.2
    const smg = W(WeaponId.Wasp);
    expect(bulletDamage(smg, 30, HitZone.Body)).toBe(12); // 20 × 0.6
    const sg = W(WeaponId.Breacher);
    expect(bulletDamage(sg, 15, HitZone.Body)).toBe(4); // 14 × 0.3 = 4.2
    expect(bulletDamage(sg, 10.5, HitZone.Body)).toBe(9); // halfway: 14 × 0.65 = 9.1
  });

  it('never falls off for the sniper', () => {
    const sn = W(WeaponId.Longbow);
    expect(bulletDamage(sn, 300, HitZone.Body)).toBe(90);
    expect(bulletDamage(sn, 300, HitZone.Head)).toBe(200);
  });

  it('applies ×2 to the head and ×0.85 to limbs', () => {
    expect(DAMAGE_MULT.head).toBe(2);
    expect(DAMAGE_MULT.limb).toBe(0.85);
    expect(bulletDamage(W(WeaponId.Ranger), 5, HitZone.Head)).toBe(52);
    expect(bulletDamage(W(WeaponId.Ranger), 5, HitZone.Limb)).toBe(22); // 22.1
    expect(bulletDamage(W(WeaponId.P9), 5, HitZone.Head)).toBe(56);
    expect(bulletDamage(W(WeaponId.Breacher), 3, HitZone.Head)).toBe(28);
  });

  it('gives the sniper a fixed 200 to the head, not ×2', () => {
    expect(bulletDamage(W(WeaponId.Longbow), 10, HitZone.Head)).toBe(200);
    expect(bulletDamage(W(WeaponId.Longbow), 10, HitZone.Limb)).toBe(77); // 76.5 rounds up
  });

  it('has the fire rates, magazines and reloads from the spec', () => {
    const rows: [WeaponId, number, number, number][] = [
      [WeaponId.Ranger, 600, 30, 2.1],
      [WeaponId.Wasp, 850, 32, 1.8],
      [WeaponId.Longbow, 55, 5, 3.0],
      [WeaponId.Breacher, 70, 6, 0.5],
      [WeaponId.Anvil, 700, 80, 4.5],
      [WeaponId.P9, 400, 12, 1.4],
    ];
    for (const [id, rpm, mag, reload] of rows) {
      expect(W(id).rpm).toBe(rpm);
      expect(W(id).magSize).toBe(mag);
      expect(W(id).reloadTime).toBe(reload);
    }
    expect(fireIntervalTicks(W(WeaponId.Ranger))).toBe(6);
    expect(W(WeaponId.Breacher).pellets).toBe(8);
    expect(W(WeaponId.Breacher).reloadPerShell).toBe(true);
  });
});

describe('grenade falloff', () => {
  it('does full damage inside 2 m and none at 6 m', () => {
    expect(grenadeDamage(0)).toBe(100);
    expect(grenadeDamage(2)).toBe(100);
    expect(grenadeDamage(4)).toBe(50);
    expect(grenadeDamage(5)).toBe(25);
    expect(grenadeDamage(6)).toBe(0);
    expect(grenadeDamage(9)).toBe(0);
    expect(GRENADE.fuse).toBe(2.5);
  });
});

describe('hit zones', () => {
  const hit: PlayerHit = { t: 0, zone: HitZone.Body };
  const H = BODY.standHeight;
  // shooter 10 m away on +Z, firing along -Z at a target standing at the origin
  const shoot = (y: number, x = 0, height: number = H) =>
    rayVsPlayer(x, y, 10, 0, 0, -1, 0, 0, 0, height, 100, hit) ? hit.zone : null;

  it('classifies head, body and limb by height', () => {
    expect(shoot(H - HITBOX.headDrop)).toBe(HitZone.Head);
    expect(shoot(1.2)).toBe(HitZone.Body);
    expect(shoot(0.4)).toBe(HitZone.Limb);
    expect(shoot(H + 0.3)).toBeNull();
  });

  it('counts the arms as limbs and misses beyond them', () => {
    expect(shoot(1.2, 0.31)).toBe(HitZone.Limb);
    expect(shoot(1.2, 0.5)).toBeNull();
  });

  it('follows the crouched height', () => {
    expect(shoot(1.6, 0, BODY.crouchHeight)).toBeNull();
    expect(shoot(BODY.crouchHeight - HITBOX.headDrop, 0, BODY.crouchHeight)).toBe(HitZone.Head);
  });

  it('reports the entry distance and respects max range', () => {
    expect(rayVsPlayer(0, 1.2, 10, 0, 0, -1, 0, 0, 0, H, 100, hit)).toBe(true);
    expect(hit.t).toBeCloseTo(10 - HITBOX.torsoRadius, 3);
    expect(rayVsPlayer(0, 1.2, 10, 0, 0, -1, 0, 0, 0, H, 5, hit)).toBe(false);
    // facing away
    expect(rayVsPlayer(0, 1.2, 10, 0, 0, 1, 0, 0, 0, H, 100, hit)).toBe(false);
  });
});
