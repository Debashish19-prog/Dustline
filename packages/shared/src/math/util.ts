import { PI, TWO_PI, dcos, dsin } from './trig';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const DEG = PI / 180;

/** Wraps an angle into [0, 2π). */
export function wrapAngle(a: number): number {
  const r = a - TWO_PI * Math.floor(a / TWO_PI);
  return r >= TWO_PI ? 0 : r;
}

/** Signed shortest difference b - a, in (-π, π]. */
export function angleDiff(a: number, b: number): number {
  let d = (b - a) % TWO_PI;
  if (d > PI) d -= TWO_PI;
  else if (d <= -PI) d += TWO_PI;
  return d;
}

export function lerpAngle(a: number, b: number, t: number): number {
  return a + angleDiff(a, b) * t;
}

/**
 * View direction for a yaw and pitch. Yaw 0 looks down -Z (the three.js camera default) and grows
 * counter-clockwise seen from above; positive pitch looks up.
 */
export function viewDir(yaw: number, pitch: number, out: Vec3): Vec3 {
  const cp = dcos(pitch);
  out.x = -dsin(yaw) * cp;
  out.y = dsin(pitch);
  out.z = -dcos(yaw) * cp;
  return out;
}

/** Yaw that looks from (ax, az) toward (bx, bz). Not deterministic across engines; never use in the sim. */
export function yawTo(ax: number, az: number, bx: number, bz: number): number {
  return Math.atan2(-(bx - ax), -(bz - az));
}

/** Pitch that looks from a toward b. Not for sim use. */
export function pitchTo(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  return Math.atan2(by - ay, Math.sqrt(dx * dx + dz * dz));
}

export function dist3(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Maps v in [min, max] to an unsigned integer with the given number of bits. */
export function quantize(v: number, min: number, max: number, bits: number): number {
  const top = (1 << bits) - 1;
  const q = Math.round(((v - min) / (max - min)) * top);
  return q < 0 ? 0 : q > top ? top : q;
}

export function dequantize(q: number, min: number, max: number, bits: number): number {
  return min + (q / ((1 << bits) - 1)) * (max - min);
}

export const PITCH_LIMIT = 89 * DEG;

/** View angles are 16 bits on the wire. The sim uses the same rounded values on both sides. */
export function quantizeYaw(yaw: number): number {
  return Math.round((wrapAngle(yaw) / TWO_PI) * 65536) & 0xffff;
}
export function dequantizeYaw(q: number): number {
  return (q / 65536) * TWO_PI;
}
export function quantizePitch(pitch: number): number {
  return quantize(clamp(pitch, -PITCH_LIMIT, PITCH_LIMIT), -PITCH_LIMIT, PITCH_LIMIT, 16);
}
export function dequantizePitch(q: number): number {
  return dequantize(q, -PITCH_LIMIT, PITCH_LIMIT, 16);
}
