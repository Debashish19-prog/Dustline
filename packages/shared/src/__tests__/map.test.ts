import { beforeAll, describe, expect, it } from 'vitest';
import { BODY } from '../config/game';
import { MAP_IDS, getMap } from '../maps';
import { PhysicsWorld, createPhysicsWorld, initPhysics } from '../sim/world';

beforeAll(async () => {
  await initPhysics();
});

describe.each(MAP_IDS)('map %s', (id) => {
  const map = getMap(id);
  let world: PhysicsWorld;
  beforeAll(() => {
    world = createPhysicsWorld(map);
  });

  it('has enough spawns at opposite ends', () => {
    expect(map.spawns.blue.length).toBeGreaterThanOrEqual(4);
    expect(map.spawns.red.length).toBeGreaterThanOrEqual(4);
    const avg = (s: { x: number; z: number }[]) => ({
      x: s.reduce((a, p) => a + p.x, 0) / s.length,
      z: s.reduce((a, p) => a + p.z, 0) / s.length,
    });
    const b = avg(map.spawns.blue);
    const r = avg(map.spawns.red);
    expect(Math.hypot(b.x - r.x, b.z - r.z)).toBeGreaterThan(40);
  });

  it('puts every spawn on solid ground with room to stand, inside the bounds', () => {
    for (const s of [...map.spawns.blue, ...map.spawns.red]) {
      const ground = world.groundBelow(s.x, s.y + 1, s.z, 3);
      expect(ground, `spawn ${s.x},${s.z} has ground`).not.toBeNull();
      expect(Math.abs(ground! - s.y)).toBeLessThan(0.1);
      expect(world.canStand(s.x, s.y + 0.03, s.z), `spawn ${s.x},${s.z} is clear`).toBe(true);
      expect(s.x).toBeGreaterThan(map.bounds.minX);
      expect(s.x).toBeLessThan(map.bounds.maxX);
      expect(s.z).toBeGreaterThan(map.bounds.minZ);
      expect(s.z).toBeLessThan(map.bounds.maxZ);
    }
  });

  it("gives no long sightline from one team's spawn area into the other", () => {
    const eye = BODY.eyeStand;
    for (const a of map.spawns.blue)
      for (const b of map.spawns.red) {
        expect(world.lineOfSight(a.x, a.y + eye, a.z, b.x, b.y + eye, b.z)).toBe(false);
      }
  });

  it('keeps hotspots reachable: on the ground and clear', () => {
    for (const h of map.hotspots) {
      const ground = world.groundBelow(h.x, h.y + 1, h.z, 3);
      expect(ground, `hotspot ${h.x},${h.y},${h.z}`).not.toBeNull();
      expect(Math.abs(ground! - h.y), `hotspot ${h.x},${h.y},${h.z} sits on the ground`).toBeLessThan(0.3);
      expect(world.canStand(h.x, ground! + 0.03, h.z), `hotspot ${h.x},${h.z} is clear`).toBe(true);
    }
  });

  it('stays within a sensible primitive budget', () => {
    const colliders = map.prims.filter((p) => p.collide).length;
    expect(colliders).toBeGreaterThan(40);
    expect(colliders).toBeLessThan(900);
    expect(map.prims.length).toBeLessThan(6000);
  });
});
