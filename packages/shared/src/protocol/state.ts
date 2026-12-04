import type { PlayerState } from '../sim/player';
import type { ByteReader, ByteWriter } from './bytes';

/** Size of an encoded PlayerState in bytes. */
export const PLAYER_STATE_BYTES = 62;

/** Full-precision state of the receiving player, for reconciliation. */
export function encodePlayerState(w: ByteWriter, s: PlayerState): void {
  w.f32(s.x);
  w.f32(s.y);
  w.f32(s.z);
  w.f32(s.vx);
  w.f32(s.vy);
  w.f32(s.vz);
  w.u8((s.grounded ? 1 : 0) | (s.crouched ? 2 : 0) | (s.sprinting ? 4 : 0) | (s.slot ? 8 : 0));
  w.u8(s.crouchTicks);
  w.u8(s.primary);
  w.u8(s.switchTicks);
  w.u8(s.mag0);
  w.u8(s.mag1);
  w.u8(s.reserve0);
  w.u8(s.reserve1);
  w.f32(s.fireCd);
  w.u16(s.reloadTicks);
  w.u8(s.fireQueued);
  w.f32(s.recoilPitch);
  w.f32(s.recoilYaw);
  w.f32(s.bloom);
  w.u8(s.shotIndex);
  w.u16(s.sinceShot);
  w.u16(s.shotSeq);
  w.u8(s.adsTicks);
  w.u8(s.grenades);
  w.u8(s.cookTicks);
  w.u8(s.meleeTicks);
  w.u16(s.buttons);
}

export function decodePlayerState(r: ByteReader, s: PlayerState): void {
  s.x = r.f32();
  s.y = r.f32();
  s.z = r.f32();
  s.vx = r.f32();
  s.vy = r.f32();
  s.vz = r.f32();
  const f = r.u8();
  s.grounded = (f & 1) !== 0;
  s.crouched = (f & 2) !== 0;
  s.sprinting = (f & 4) !== 0;
  s.slot = f & 8 ? 1 : 0;
  s.crouchTicks = r.u8();
  s.primary = r.u8();
  s.switchTicks = r.u8();
  s.mag0 = r.u8();
  s.mag1 = r.u8();
  s.reserve0 = r.u8();
  s.reserve1 = r.u8();
  s.fireCd = r.f32();
  s.reloadTicks = r.u16();
  s.fireQueued = r.u8();
  s.recoilPitch = r.f32();
  s.recoilYaw = r.f32();
  s.bloom = r.f32();
  s.shotIndex = r.u8();
  s.sinceShot = r.u16();
  s.shotSeq = r.u16();
  s.adsTicks = r.u8();
  s.grenades = r.u8();
  s.cookTicks = r.u8();
  s.meleeTicks = r.u8();
  s.buttons = r.u16();
}
