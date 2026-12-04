import type { Aabb } from '../maps/types';
import { lerpAngle } from '../math/util';
import { TICK_RATE } from '../config/game';
import { EntFlag, type FrameRing } from '../protocol/snapshot';

export interface RemoteSample {
  present: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  /** Horizontal velocity estimated from the two snapshots, for animation. */
  vx: number;
  vz: number;
  health: number;
  flags: number;
  weapon: number;
}

export function makeRemoteSample(): RemoteSample {
  return { present: false, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, health: 0, flags: 0, weapon: 0 };
}

const TELEPORT_DIST2 = 36;

/**
 * Draws other players a little in the past, blending between the two snapshots either side of the render
 * time, so they move smoothly however unevenly snapshots arrive.
 */
export class Interpolator {
  private readonly ticks: number[] = [];
  private readonly maxTicks: number;

  constructor(
    private readonly ring: FrameRing,
    private readonly bounds: Aabb,
  ) {
    this.maxTicks = Math.min(48, ring.size - 2);
  }

  /** Call when a snapshot for `tick` has been decoded into the ring. */
  onSnapshot(tick: number): void {
    const t = this.ticks;
    if (t.length && tick <= t[t.length - 1]!) return;
    t.push(tick);
    if (t.length > this.maxTicks) t.shift();
  }

  get newestTick(): number {
    return this.ticks.length ? this.ticks[this.ticks.length - 1]! : 0;
  }

  reset(): void {
    this.ticks.length = 0;
  }

  /** Samples one player at a (fractional) server tick. */
  sample(renderTick: number, slot: number, out: RemoteSample): boolean {
    const t = this.ticks;
    out.present = false;
    if (t.length === 0) return false;
    // newest snapshot at or before the render time
    let i = t.length - 1;
    while (i > 0 && t[i]! > renderTick) i--;
    const ta = t[i]!;
    const a = this.ring.get(ta);
    if (!a || !a.has(slot)) {
      // not in the older frame: show the newer one as soon as it exists
      const bOnly = i + 1 < t.length ? this.ring.get(t[i + 1]!) : null;
      if (!bOnly || !bOnly.has(slot)) return false;
      return this.fill(out, bOnly, slot);
    }
    const b = i + 1 < t.length ? this.ring.get(t[i + 1]!) : null;
    this.fill(out, a, slot);
    if (!b || !b.has(slot) || renderTick <= ta) return true;
    const tb = b.tick;
    let k = (renderTick - ta) / (tb - ta);
    if (k > 1) k = 1;
    const bd = this.bounds;
    const bx = b.x(slot, bd);
    const by = b.y(slot, bd);
    const bz = b.z(slot, bd);
    const dx = bx - out.x;
    const dy = by - out.y;
    const dz = bz - out.z;
    const aliveA = (out.flags & EntFlag.Alive) !== 0;
    const aliveB = (b.flags(slot) & EntFlag.Alive) !== 0;
    if (dx * dx + dy * dy + dz * dz > TELEPORT_DIST2 || aliveA !== aliveB) {
      // respawn or teleport: jump, do not slide across the map
      if (k >= 0.5) this.fill(out, b, slot);
      return true;
    }
    const span = (tb - ta) / TICK_RATE;
    out.vx = dx / span;
    out.vz = dz / span;
    out.x += dx * k;
    out.y += dy * k;
    out.z += dz * k;
    out.yaw = lerpAngle(out.yaw, b.yaw(slot), k);
    out.pitch += (b.pitch(slot) - out.pitch) * k;
    return true;
  }

  private fill(out: RemoteSample, f: NonNullable<ReturnType<FrameRing['get']>>, slot: number): boolean {
    const bd = this.bounds;
    out.present = true;
    out.x = f.x(slot, bd);
    out.y = f.y(slot, bd);
    out.z = f.z(slot, bd);
    out.yaw = f.yaw(slot);
    out.pitch = f.pitch(slot);
    out.vx = 0;
    out.vz = 0;
    out.health = f.health(slot);
    out.flags = f.flags(slot);
    out.weapon = f.weapon(slot);
    return true;
  }
}
