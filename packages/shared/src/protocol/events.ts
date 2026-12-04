import type { Aabb } from '../maps/types';
import { dequantize, quantize } from '../math/util';
import type { ByteReader, ByteWriter } from './bytes';

export enum Ev {
  Shot = 1,
  Hit = 2,
  Kill = 3,
  GrenadeThrow = 4,
  Explosion = 5,
  Spawn = 6,
  Melee = 7,
  Reload = 8,
}

export const MAX_PELLETS = 8;
/** "Nobody" in a player-id field (world kills, no assist). */
export const NO_PLAYER = 255;

export const HIT_KILLED = 0x80;
export const KILL_HEADSHOT = 1;

/**
 * One event in flat form. Which fields mean what depends on `type`:
 *
 *   Shot          a shooter, b weapon, n pellets, pts end points, surf surface per pellet
 *   Hit           a attacker, b victim, c damage, d zone (| HIT_KILLED), x y z attacker position
 *   Kill          a killer (or NO_PLAYER), b victim, c weapon, d flags, e distance in metres, f assister
 *   GrenadeThrow  a grenade id, b owner, c fuse ticks, x y z position, vx vy vz velocity
 *   Explosion     a grenade id, b owner, x y z position
 *   Spawn         a player, c view yaw (16-bit) they spawn facing
 *   Melee         a player, b 1 when it connected
 *   Reload        a player
 */
export class NetEvent {
  type = 0;
  a = 0;
  b = 0;
  c = 0;
  d = 0;
  e = 0;
  f = 0;
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  n = 0;
  readonly pts = new Float32Array(MAX_PELLETS * 3);
  readonly surf = new Uint8Array(MAX_PELLETS);
}

/** A growable pool of events that is cleared and refilled instead of reallocated. */
export class EventBuffer {
  readonly items: NetEvent[] = [];
  count = 0;

  clear(): void {
    this.count = 0;
  }

  /** Hands out the next pooled event, with its type set. */
  add(type: Ev): NetEvent {
    let e = this.items[this.count];
    if (!e) {
      e = new NetEvent();
      this.items.push(e);
    }
    e.type = type;
    this.count++;
    return e;
  }
}

const VEL_SCALE = 256;

function writePos(w: ByteWriter, x: number, y: number, z: number, b: Aabb): void {
  w.u16(quantize(x, b.minX, b.maxX, 16));
  w.u16(quantize(y, b.minY, b.maxY, 16));
  w.u16(quantize(z, b.minZ, b.maxZ, 16));
}

/** Rounds a position to exactly what the wire can carry, so both sides can start a sim from it. */
export function snapPos(v: number, min: number, max: number): number {
  return Math.fround(dequantize(quantize(v, min, max, 16), min, max, 16));
}

export function snapVel(v: number): number {
  const q = Math.max(-32767, Math.min(32767, Math.round(v * VEL_SCALE)));
  return Math.fround(q / VEL_SCALE);
}

export function encodeEvent(w: ByteWriter, e: NetEvent, bounds: Aabb): void {
  w.u8(e.type);
  switch (e.type) {
    case Ev.Shot:
      w.u8(e.a);
      w.u8(e.b);
      w.u8(e.n);
      for (let i = 0; i < e.n; i++) {
        writePos(w, e.pts[i * 3]!, e.pts[i * 3 + 1]!, e.pts[i * 3 + 2]!, bounds);
        w.u8(e.surf[i]!);
      }
      break;
    case Ev.Hit:
      w.u8(e.a);
      w.u8(e.b);
      w.u8(e.c > 255 ? 255 : e.c);
      w.u8(e.d);
      writePos(w, e.x, e.y, e.z, bounds);
      break;
    case Ev.Kill:
      w.u8(e.a);
      w.u8(e.b);
      w.u8(e.c);
      w.u8(e.d);
      w.u8(e.e > 255 ? 255 : e.e);
      w.u8(e.f);
      break;
    case Ev.GrenadeThrow:
      w.u8(e.a);
      w.u8(e.b);
      w.u8(e.c);
      writePos(w, e.x, e.y, e.z, bounds);
      w.i16(Math.round(e.vx * VEL_SCALE));
      w.i16(Math.round(e.vy * VEL_SCALE));
      w.i16(Math.round(e.vz * VEL_SCALE));
      break;
    case Ev.Explosion:
      w.u8(e.a);
      w.u8(e.b);
      writePos(w, e.x, e.y, e.z, bounds);
      break;
    case Ev.Spawn:
      w.u8(e.a);
      w.u16(e.c);
      break;
    case Ev.Reload:
      w.u8(e.a);
      break;
    case Ev.Melee:
      w.u8(e.a);
      w.u8(e.b);
      break;
    default:
      throw new Error(`Unknown event type ${e.type}`);
  }
}

function readPos(r: ByteReader, e: NetEvent, b: Aabb): void {
  e.x = Math.fround(dequantize(r.u16(), b.minX, b.maxX, 16));
  e.y = Math.fround(dequantize(r.u16(), b.minY, b.maxY, 16));
  e.z = Math.fround(dequantize(r.u16(), b.minZ, b.maxZ, 16));
}

/** Decodes one event into the buffer. Returns false on an unknown type. */
export function decodeEvent(r: ByteReader, into: EventBuffer, bounds: Aabb): boolean {
  const type = r.u8();
  if (type < Ev.Shot || type > Ev.Reload) return false;
  const e = into.add(type);
  switch (type) {
    case Ev.Shot: {
      e.a = r.u8();
      e.b = r.u8();
      const n = r.u8();
      e.n = n > MAX_PELLETS ? MAX_PELLETS : n;
      for (let i = 0; i < n; i++) {
        const x = dequantize(r.u16(), bounds.minX, bounds.maxX, 16);
        const y = dequantize(r.u16(), bounds.minY, bounds.maxY, 16);
        const z = dequantize(r.u16(), bounds.minZ, bounds.maxZ, 16);
        const s = r.u8();
        if (i < MAX_PELLETS) {
          e.pts[i * 3] = x;
          e.pts[i * 3 + 1] = y;
          e.pts[i * 3 + 2] = z;
          e.surf[i] = s;
        }
      }
      break;
    }
    case Ev.Hit:
      e.a = r.u8();
      e.b = r.u8();
      e.c = r.u8();
      e.d = r.u8();
      readPos(r, e, bounds);
      break;
    case Ev.Kill:
      e.a = r.u8();
      e.b = r.u8();
      e.c = r.u8();
      e.d = r.u8();
      e.e = r.u8();
      e.f = r.u8();
      break;
    case Ev.GrenadeThrow:
      e.a = r.u8();
      e.b = r.u8();
      e.c = r.u8();
      readPos(r, e, bounds);
      e.vx = Math.fround(r.i16() / VEL_SCALE);
      e.vy = Math.fround(r.i16() / VEL_SCALE);
      e.vz = Math.fround(r.i16() / VEL_SCALE);
      break;
    case Ev.Explosion:
      e.a = r.u8();
      e.b = r.u8();
      readPos(r, e, bounds);
      break;
    case Ev.Spawn:
      e.a = r.u8();
      e.c = r.u16();
      break;
    case Ev.Reload:
      e.a = r.u8();
      break;
    case Ev.Melee:
      e.a = r.u8();
      e.b = r.u8();
      break;
  }
  return true;
}

/** Whether a player should be told about an event. Keeps private information and bandwidth down. */
export function eventVisibleTo(e: NetEvent, player: number): boolean {
  if (e.type === Ev.Hit) return e.a === player || e.b === player;
  // the shooter already drew their own shot from prediction
  if (e.type === Ev.Shot) return e.a !== player;
  return true;
}
