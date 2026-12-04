import { makeInput, type InputCmd } from '../sim/input';
import type { ByteReader, ByteWriter } from './bytes';

/** Hard cap on inputs per message; anything larger is malformed. */
export const MAX_INPUTS_PER_MESSAGE = 8;
const INTERP_SCALE = 64;

export interface InputMessage {
  /** Tick of the newest snapshot the client has. 0 asks for a full snapshot. */
  ackTick: number;
  /** Server tick (fractional) the client was drawing other players at. Used for lag compensation. */
  interpTick: number;
  count: number;
  cmds: InputCmd[];
}

export function makeInputMessage(): InputMessage {
  const cmds: InputCmd[] = [];
  for (let i = 0; i < MAX_INPUTS_PER_MESSAGE; i++) cmds.push(makeInput());
  return { ackTick: 0, interpTick: 0, count: 0, cmds };
}

export function encodeInputMessage(w: ByteWriter, m: InputMessage): void {
  w.u32(m.ackTick);
  w.u32(Math.max(0, Math.round(m.interpTick * INTERP_SCALE)));
  w.u32(m.cmds[0]!.seq);
  w.u8(m.count);
  for (let i = 0; i < m.count; i++) {
    const c = m.cmds[i]!;
    w.i8(c.moveX);
    w.i8(c.moveZ);
    w.u16(c.yaw);
    w.u16(c.pitch);
    w.u16(c.buttons);
  }
}

/** Returns false when the message is malformed. Never throws on hostile input. */
export function decodeInputMessage(r: ByteReader, out: InputMessage): boolean {
  if (r.remaining < 13) return false;
  out.ackTick = r.u32();
  out.interpTick = r.u32() / INTERP_SCALE;
  const firstSeq = r.u32();
  const count = r.u8();
  if (count < 1 || count > MAX_INPUTS_PER_MESSAGE || r.remaining < count * 8) return false;
  out.count = count;
  for (let i = 0; i < count; i++) {
    const c = out.cmds[i]!;
    c.seq = (firstSeq + i) >>> 0;
    c.moveX = r.i8();
    c.moveZ = r.i8();
    if (c.moveX < -127) c.moveX = -127;
    if (c.moveZ < -127) c.moveZ = -127;
    c.yaw = r.u16();
    c.pitch = r.u16();
    c.buttons = r.u16();
  }
  return true;
}
