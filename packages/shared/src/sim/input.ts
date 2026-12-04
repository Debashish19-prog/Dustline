/** One tick of player input. Everything is already quantised to its wire format, so the client predicts
 *  with exactly the values the server will receive. */
export interface InputCmd {
  /** Client tick number. Increases by one per simulated tick. */
  seq: number;
  /** Strafe, -127 (left) to 127 (right). */
  moveX: number;
  /** Forward, -127 (back) to 127 (forward). */
  moveZ: number;
  /** 16-bit view angles. See quantizeYaw / quantizePitch. */
  yaw: number;
  pitch: number;
  buttons: number;
}

export const Btn = {
  Fire: 1,
  Ads: 2,
  Jump: 4,
  Crouch: 8,
  Sprint: 16,
  Reload: 32,
  /** Hold to cook, release to throw. */
  Grenade: 64,
  Melee: 128,
  /** Set while the sidearm is the wanted weapon; clear for the primary. */
  Sidearm: 256,
} as const;

export function makeInput(): InputCmd {
  return { seq: 0, moveX: 0, moveZ: 0, yaw: 0, pitch: 32768, buttons: 0 };
}

export function copyInput(dst: InputCmd, src: InputCmd): InputCmd {
  dst.seq = src.seq;
  dst.moveX = src.moveX;
  dst.moveZ = src.moveZ;
  dst.yaw = src.yaw;
  dst.pitch = src.pitch;
  dst.buttons = src.buttons;
  return dst;
}
