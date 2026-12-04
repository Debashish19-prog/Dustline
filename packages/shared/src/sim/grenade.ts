/** Grenade flight. Shared so the thrower's client can draw the arc and everyone sees the same bounces. */
import { DT, GRENADE, MOVE } from '../config/game';
import { dsqrt } from '../math/trig';
import { viewDir, type Vec3 } from '../math/util';
import type { PhysicsWorld } from './world';

const fr = Math.fround;

export class GrenadeState {
  id = 0;
  owner = 0;
  team = 0;
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  /** Ticks until it explodes. */
  fuse = 0;
  resting = false;
  active = false;
}

const dir: Vec3 = { x: 0, y: 0, z: 0 };

/** Sets a grenade flying from an eye position along the aim, with the thrower's velocity added in. */
export function launchGrenade(
  g: GrenadeState,
  eyeX: number,
  eyeY: number,
  eyeZ: number,
  yaw: number,
  pitch: number,
  ownerVx: number,
  ownerVz: number,
  fuseTicks: number,
): void {
  viewDir(yaw, pitch + GRENADE.throwLift, dir);
  g.x = fr(eyeX + dir.x * 0.4);
  g.y = fr(eyeY - 0.1 + dir.y * 0.4);
  g.z = fr(eyeZ + dir.z * 0.4);
  g.vx = fr(dir.x * GRENADE.throwSpeed + ownerVx * 0.5);
  g.vy = fr(dir.y * GRENADE.throwSpeed);
  g.vz = fr(dir.z * GRENADE.throwSpeed + ownerVz * 0.5);
  g.fuse = fuseTicks;
  g.resting = false;
  g.active = true;
}

/**
 * Advances a grenade one tick. Returns true on the tick it explodes.
 * `bounced` is set when it struck something this tick (for the clink sound).
 */
export function stepGrenade(g: GrenadeState, world: PhysicsWorld, info?: { bounced: boolean }): boolean {
  if (info) info.bounced = false;
  if (g.fuse <= 0) return true;
  g.fuse--;
  if (!g.resting) {
    g.vy -= MOVE.gravity * DT;
    let remaining = DT;
    for (let i = 0; i < 3 && remaining > 1e-5; i++) {
      const speed = dsqrt(g.vx * g.vx + g.vy * g.vy + g.vz * g.vz);
      if (speed < 1e-4) break;
      const dx = g.vx / speed;
      const dy = g.vy / speed;
      const dz = g.vz / speed;
      const dist = speed * remaining;
      if (!world.raycast(g.x, g.y, g.z, dx, dy, dz, dist + GRENADE.radius)) {
        g.x += dx * dist;
        g.y += dy * dist;
        g.z += dz * dist;
        break;
      }
      const h = world.hit;
      const travel = h.t - GRENADE.radius > 0 ? h.t - GRENADE.radius : 0;
      g.x += dx * travel;
      g.y += dy * travel;
      g.z += dz * travel;
      remaining -= travel / speed;
      // reflect, losing energy along the normal and a little along the surface
      const vn = g.vx * h.nx + g.vy * h.ny + g.vz * h.nz;
      const nx = h.nx * vn;
      const ny = h.ny * vn;
      const nz = h.nz * vn;
      g.vx = (g.vx - nx) * GRENADE.bounceFriction - nx * GRENADE.restitution;
      g.vy = (g.vy - ny) * GRENADE.bounceFriction - ny * GRENADE.restitution;
      g.vz = (g.vz - nz) * GRENADE.bounceFriction - nz * GRENADE.restitution;
      if (info && vn < -1.2) info.bounced = true;
      // settle once it is barely moving on something flat
      if (h.ny > 0.7 && g.vx * g.vx + g.vy * g.vy + g.vz * g.vz < 0.6) {
        g.vx = g.vy = g.vz = 0;
        g.resting = true;
        break;
      }
    }
    g.x = fr(g.x);
    g.y = fr(g.y);
    g.z = fr(g.z);
    g.vx = fr(g.vx);
    g.vy = fr(g.vy);
    g.vz = fr(g.vz);
  }
  return g.fuse <= 0;
}

/**
 * Fills `out` with the predicted path (x, y, z triples) for the aim-arc preview.
 * Returns the number of points written.
 */
export function previewGrenade(
  world: PhysicsWorld,
  eyeX: number,
  eyeY: number,
  eyeZ: number,
  yaw: number,
  pitch: number,
  ownerVx: number,
  ownerVz: number,
  fuseTicks: number,
  out: Float32Array,
  every = 3,
): number {
  const g = scratch;
  launchGrenade(g, eyeX, eyeY, eyeZ, yaw, pitch, ownerVx, ownerVz, fuseTicks);
  const max = Math.floor(out.length / 3);
  out[0] = g.x;
  out[1] = g.y;
  out[2] = g.z;
  let n = 1;
  for (let i = 1; i <= fuseTicks && n < max; i++) {
    const done = stepGrenade(g, world);
    if (i % every === 0 || done || g.resting) {
      out[n * 3] = g.x;
      out[n * 3 + 1] = g.y;
      out[n * 3 + 2] = g.z;
      n++;
    }
    if (done || g.resting) break;
  }
  return n;
}

const scratch = new GrenadeState();
