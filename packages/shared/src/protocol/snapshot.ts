/**
 * World snapshots.
 *
 * Every snapshot tick the server quantises each player's public state into an EntityFrame. A client is
 * sent only the fields that differ from a frame it has confirmed receiving (its "baseline"), so a quiet
 * moment costs a few bytes and a busy one still fits well inside the bandwidth budget.
 */
import { MATCH } from '../config/game';
import type { Aabb } from '../maps/types';
import { dequantize, dequantizePitch, dequantizeYaw, quantize } from '../math/util';
import { PlayerState } from '../sim/player';
import type { ByteReader, ByteWriter } from './bytes';
import { EventBuffer, decodeEvent, encodeEvent, eventVisibleTo } from './events';
import { decodePlayerState, encodePlayerState } from './state';

export const MAX_PLAYERS = MATCH.maxPlayers;
/** Ints stored per entity in a frame. */
export const ENT_FIELDS = 8;
export const F_X = 0;
export const F_Y = 1;
export const F_Z = 2;
export const F_YAW = 3;
export const F_PITCH = 4;
export const F_HEALTH = 5;
export const F_FLAGS = 6;
export const F_WEAPON = 7;

/** Bits of the per-entity flags field. */
export const EntFlag = {
  Alive: 1,
  Crouched: 2,
  Sprinting: 4,
  Ads: 8,
  Reloading: 16,
  Grounded: 32,
  Protected: 64,
  Cooking: 128,
  Melee: 256,
  Red: 512,
  Bot: 1024,
} as const;

const M_POS = 1;
const M_ANG = 2;
const M_HEALTH = 4;
const M_FLAGS = 8;
const M_WEAPON = 16;
const M_ALL = 31;

export enum MatchPhase {
  /** Players are in the world but the clock has not started. */
  Countdown = 0,
  Playing = 1,
  Ended = 2,
}

const H_OWN_ALIVE = 16;
const H_OWN_PROTECTED = 32;
const H_OWN_PRESENT = 64;

/** Public state of all players at one tick, quantised exactly as it travels. */
export class EntityFrame {
  tick = -1;
  /** Bit per player slot that exists in the world. */
  present = 0;
  readonly data = new Int32Array(MAX_PLAYERS * ENT_FIELDS);

  copyFrom(o: EntityFrame): void {
    this.tick = o.tick;
    this.present = o.present;
    this.data.set(o.data);
  }

  set(
    slot: number,
    bounds: Aabb,
    x: number,
    y: number,
    z: number,
    yawQ: number,
    pitchQ: number,
    health: number,
    flags: number,
    weapon: number,
  ): void {
    const d = this.data;
    const o = slot * ENT_FIELDS;
    d[o + F_X] = quantize(x, bounds.minX, bounds.maxX, 16);
    d[o + F_Y] = quantize(y, bounds.minY, bounds.maxY, 16);
    d[o + F_Z] = quantize(z, bounds.minZ, bounds.maxZ, 16);
    d[o + F_YAW] = yawQ;
    d[o + F_PITCH] = pitchQ;
    d[o + F_HEALTH] = health < 0 ? 0 : health > 255 ? 255 : Math.ceil(health);
    d[o + F_FLAGS] = flags;
    d[o + F_WEAPON] = weapon;
    this.present |= 1 << slot;
  }

  x(slot: number, b: Aabb): number {
    return dequantize(this.data[slot * ENT_FIELDS + F_X]!, b.minX, b.maxX, 16);
  }
  y(slot: number, b: Aabb): number {
    return dequantize(this.data[slot * ENT_FIELDS + F_Y]!, b.minY, b.maxY, 16);
  }
  z(slot: number, b: Aabb): number {
    return dequantize(this.data[slot * ENT_FIELDS + F_Z]!, b.minZ, b.maxZ, 16);
  }
  yaw(slot: number): number {
    return dequantizeYaw(this.data[slot * ENT_FIELDS + F_YAW]!);
  }
  pitch(slot: number): number {
    return dequantizePitch(this.data[slot * ENT_FIELDS + F_PITCH]!);
  }
  health(slot: number): number {
    return this.data[slot * ENT_FIELDS + F_HEALTH]!;
  }
  flags(slot: number): number {
    return this.data[slot * ENT_FIELDS + F_FLAGS]!;
  }
  weapon(slot: number): number {
    return this.data[slot * ENT_FIELDS + F_WEAPON]!;
  }
  has(slot: number): boolean {
    return (this.present & (1 << slot)) !== 0;
  }
}

/** Ring of recent frames, looked up by tick. Used on both sides for delta baselines. */
export class FrameRing {
  private readonly frames: EntityFrame[] = [];
  constructor(readonly size: number) {
    for (let i = 0; i < size; i++) this.frames.push(new EntityFrame());
  }
  /** The frame slot for a tick, to be overwritten. */
  claim(tick: number): EntityFrame {
    const f = this.frames[tick % this.size]!;
    f.tick = tick;
    f.present = 0;
    return f;
  }
  get(tick: number): EntityFrame | null {
    if (tick <= 0) return null;
    const f = this.frames[tick % this.size]!;
    return f.tick === tick ? f : null;
  }
  clear(): void {
    for (const f of this.frames) f.tick = -1;
  }
}

/** Everything about the receiving player and the match that rides along with the entities. */
export interface SnapshotHeader {
  tick: number;
  /** Last input sequence number the server has simulated for this client. */
  ackSeq: number;
  phase: MatchPhase;
  scoreBlue: number;
  scoreRed: number;
  /** Seconds left on the match clock. */
  timeLeft: number;
  ownPresent: boolean;
  ownAlive: boolean;
  ownProtected: boolean;
  ownHealth: number;
  /** Ticks until respawn while dead. */
  ownRespawnTicks: number;
}

export function makeSnapshotHeader(): SnapshotHeader {
  return {
    tick: 0,
    ackSeq: 0,
    phase: MatchPhase.Countdown,
    scoreBlue: 0,
    scoreRed: 0,
    timeLeft: 0,
    ownPresent: false,
    ownAlive: false,
    ownProtected: false,
    ownHealth: 0,
    ownRespawnTicks: 0,
  };
}

/**
 * Encodes a snapshot for one client.
 * @param baseline frame the client has confirmed, or null for a full snapshot
 * @param ownSlot  the receiving player's slot; their entity is carried by `own` instead
 */
export function encodeSnapshot(
  w: ByteWriter,
  h: SnapshotHeader,
  own: PlayerState | null,
  frame: EntityFrame,
  baseline: EntityFrame | null,
  ownSlot: number,
  events: EventBuffer,
  bounds: Aabb,
): void {
  const baseDelta = baseline ? h.tick - baseline.tick : 0;
  const useBase = baseline !== null && baseDelta > 0 && baseDelta <= 255;
  w.u32(h.tick);
  w.u8(useBase ? baseDelta : 0);
  w.u32(h.ackSeq);
  w.u8(
    (h.phase & 3) |
      (h.ownAlive ? H_OWN_ALIVE : 0) |
      (h.ownProtected ? H_OWN_PROTECTED : 0) |
      (h.ownPresent ? H_OWN_PRESENT : 0),
  );
  w.u8(h.scoreBlue > 255 ? 255 : h.scoreBlue);
  w.u8(h.scoreRed > 255 ? 255 : h.scoreRed);
  w.u16(h.timeLeft);
  if (h.ownPresent) {
    w.u8(h.ownHealth < 0 ? 0 : Math.ceil(h.ownHealth));
    w.u16(h.ownRespawnTicks);
    if (h.ownAlive && own) encodePlayerState(w, own);
  }

  // entities
  w.u8(frame.present);
  const changedAt = w.pos;
  w.u8(0);
  let changed = 0;
  const d = frame.data;
  const bd = useBase ? baseline!.data : null;
  for (let slot = 0; slot < MAX_PLAYERS; slot++) {
    const bit = 1 << slot;
    if (!(frame.present & bit) || slot === ownSlot) continue;
    const o = slot * ENT_FIELDS;
    let mask = M_ALL;
    if (bd && baseline!.present & bit) {
      mask = 0;
      if (d[o + F_X] !== bd[o + F_X] || d[o + F_Y] !== bd[o + F_Y] || d[o + F_Z] !== bd[o + F_Z])
        mask |= M_POS;
      if (d[o + F_YAW] !== bd[o + F_YAW] || d[o + F_PITCH] !== bd[o + F_PITCH]) mask |= M_ANG;
      if (d[o + F_HEALTH] !== bd[o + F_HEALTH]) mask |= M_HEALTH;
      if (d[o + F_FLAGS] !== bd[o + F_FLAGS]) mask |= M_FLAGS;
      if (d[o + F_WEAPON] !== bd[o + F_WEAPON]) mask |= M_WEAPON;
      if (mask === 0) continue;
    }
    changed |= bit;
    w.u8(mask);
    if (mask & M_POS) {
      w.u16(d[o + F_X]!);
      w.u16(d[o + F_Y]!);
      w.u16(d[o + F_Z]!);
    }
    if (mask & M_ANG) {
      w.u16(d[o + F_YAW]!);
      w.u16(d[o + F_PITCH]!);
    }
    if (mask & M_HEALTH) w.u8(d[o + F_HEALTH]!);
    if (mask & M_FLAGS) w.u16(d[o + F_FLAGS]!);
    if (mask & M_WEAPON) w.u8(d[o + F_WEAPON]!);
  }
  w.patchU8(changedAt, changed);

  // events
  const countAt = w.pos;
  w.u8(0);
  let n = 0;
  for (let i = 0; i < events.count && n < 255; i++) {
    const e = events.items[i]!;
    if (!eventVisibleTo(e, ownSlot)) continue;
    encodeEvent(w, e, bounds);
    n++;
  }
  w.patchU8(countAt, n);
}

export enum DecodeResult {
  Ok = 0,
  /** The baseline this delta refers to is no longer held; ask for a full snapshot. */
  MissingBaseline = 1,
  Malformed = 2,
}

/**
 * Decodes a snapshot. The frame is written into `ring` under the snapshot's tick; events are appended to
 * `events`; `own` receives the player's authoritative state when it is present and alive.
 */
export function decodeSnapshot(
  r: ByteReader,
  h: SnapshotHeader,
  own: PlayerState,
  ring: FrameRing,
  ownSlot: number,
  events: EventBuffer,
  bounds: Aabb,
): DecodeResult {
  if (r.remaining < 15) return DecodeResult.Malformed;
  h.tick = r.u32();
  const baseDelta = r.u8();
  h.ackSeq = r.u32();
  const hf = r.u8();
  h.phase = (hf & 3) as MatchPhase;
  h.ownAlive = (hf & H_OWN_ALIVE) !== 0;
  h.ownProtected = (hf & H_OWN_PROTECTED) !== 0;
  h.ownPresent = (hf & H_OWN_PRESENT) !== 0;
  h.scoreBlue = r.u8();
  h.scoreRed = r.u8();
  h.timeLeft = r.u16();
  if (h.ownPresent) {
    h.ownHealth = r.u8();
    h.ownRespawnTicks = r.u16();
    if (h.ownAlive) decodePlayerState(r, own);
  } else {
    h.ownHealth = 0;
    h.ownRespawnTicks = 0;
  }

  let baseline: EntityFrame | null = null;
  if (baseDelta > 0) {
    baseline = ring.get(h.tick - baseDelta);
    if (!baseline) return DecodeResult.MissingBaseline;
  }
  const present = r.u8();
  const changed = r.u8();
  // the baseline may live in the very slot being claimed when the ring wraps, so copy what is needed first
  scratch.present = 0;
  if (baseline) scratch.copyFrom(baseline);
  const frame = ring.claim(h.tick);
  frame.present = present;
  const d = frame.data;
  const bd = scratch.data;
  for (let slot = 0; slot < MAX_PLAYERS; slot++) {
    const bit = 1 << slot;
    if (!(present & bit)) continue;
    const o = slot * ENT_FIELDS;
    if (baseline && scratch.present & bit) {
      for (let k = 0; k < ENT_FIELDS; k++) d[o + k] = bd[o + k]!;
    } else if (!(changed & bit)) {
      // present but never described: the receiving player's own slot
      for (let k = 0; k < ENT_FIELDS; k++) d[o + k] = 0;
    }
    if (!(changed & bit)) continue;
    const mask = r.u8();
    if (mask & M_POS) {
      d[o + F_X] = r.u16();
      d[o + F_Y] = r.u16();
      d[o + F_Z] = r.u16();
    }
    if (mask & M_ANG) {
      d[o + F_YAW] = r.u16();
      d[o + F_PITCH] = r.u16();
    }
    if (mask & M_HEALTH) d[o + F_HEALTH] = r.u8();
    if (mask & M_FLAGS) d[o + F_FLAGS] = r.u16();
    if (mask & M_WEAPON) d[o + F_WEAPON] = r.u8();
  }

  const n = r.u8();
  for (let i = 0; i < n; i++) {
    if (!decodeEvent(r, events, bounds)) return DecodeResult.Malformed;
  }
  void ownSlot;
  return DecodeResult.Ok;
}

const scratch = new EntityFrame();
