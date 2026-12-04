/**
 * The player simulation: movement and weapon handling for one tick. This is the single source of truth
 * that the server runs with authority and the client runs to predict its own player.
 *
 * Rules for this file, so both sides stay bit-identical:
 *   - no Math.sin/cos/atan2/pow/exp/hypot (use the deterministic helpers),
 *   - every stored float is rounded with Math.fround so it survives a trip through a Float32 on the wire,
 *   - timers are whole ticks wherever possible.
 */
import { BODY, DT, GRENADE, KNIFE, MOVE, secToTicks } from '../config/game';
import { WEAPONS, WeaponId, fireIntervalTicks, type WeaponDef } from '../config/weapons';
import { rand01 } from '../math/rng';
import { TWO_PI, dcos, dsin, dsqrt } from '../math/trig';
import { PITCH_LIMIT, clamp, dequantizePitch, dequantizeYaw, viewDir, type Vec3 } from '../math/util';
import { Btn, type InputCmd } from './input';
import type { PhysicsWorld } from './world';

const fr = Math.fround;

export const JUMP_VELOCITY = Math.fround(dsqrt(2 * MOVE.gravity * MOVE.jumpHeight));
export const CROUCH_TICKS = secToTicks(BODY.crouchTime);
export const FUSE_TICKS = secToTicks(GRENADE.fuse);
export const MELEE_TICKS = secToTicks(KNIFE.swing);
export const MELEE_HIT_TICK = MELEE_TICKS - secToTicks(KNIFE.hitDelay);
export const GRENADE_RECOVER_TICKS = secToTicks(GRENADE.recover);
/** A semi-auto trigger pull this many ticks early still fires as soon as the weapon is ready. */
const FIRE_BUFFER_TICKS = 8;
/** Recoil starts settling this many ticks after the last shot… */
const RECOIL_SETTLE_TICKS = 5;
/** …and the pattern restarts from the first shot after this long. */
const PATTERN_RESET_TICKS = 18;
/** Bloom holds this long after a shot before shrinking, so sustained fire keeps building it. */
const BLOOM_HOLD_TICKS = 8;
const SINCE_SHOT_CAP = 1000;

export class PlayerState {
  // position of the feet, velocity
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  grounded = true;
  crouched = false;
  sprinting = false;
  /** 0 standing … CROUCH_TICKS fully crouched. Drives eye height and hitbox height. */
  crouchTicks = 0;

  /** Chosen primary weapon. */
  primary: WeaponId = WeaponId.Ranger;
  /** 0 = primary, 1 = sidearm. */
  slot = 0;
  /** Ticks left before the weapon in hand is ready after a swap. */
  switchTicks = 0;
  mag0 = 0;
  mag1 = 0;
  reserve0 = 0;
  reserve1 = 0;
  /** Ticks (fractional) until the next shot. */
  fireCd = 0;
  /** Ticks left on the reload in progress. */
  reloadTicks = 0;
  /** Buffered semi-auto trigger pull. */
  fireQueued = 0;
  /** Recoil offset added to the view, in radians. */
  recoilPitch = 0;
  recoilYaw = 0;
  /** Extra hip-fire spread built up by firing. */
  bloom = 0;
  /** Position in the recoil pattern. */
  shotIndex = 0;
  /** Ticks since the last shot. */
  sinceShot = SINCE_SHOT_CAP;
  /** Shots fired this life. Seeds spread, so client and server roll the same pellets. */
  shotSeq = 0;
  /** 0 hip … adsTicks(weapon) fully aimed. */
  adsTicks = 0;
  grenades = 0;
  /** Ticks the grenade in hand has been cooking; 0 when not holding one. */
  cookTicks = 0;
  /** Ticks left in the knife swing. */
  meleeTicks = 0;
  /** Buttons held on the previous tick, for edge detection. */
  buttons = 0;

  copyFrom(o: PlayerState): this {
    this.x = o.x;
    this.y = o.y;
    this.z = o.z;
    this.vx = o.vx;
    this.vy = o.vy;
    this.vz = o.vz;
    this.grounded = o.grounded;
    this.crouched = o.crouched;
    this.sprinting = o.sprinting;
    this.crouchTicks = o.crouchTicks;
    this.primary = o.primary;
    this.slot = o.slot;
    this.switchTicks = o.switchTicks;
    this.mag0 = o.mag0;
    this.mag1 = o.mag1;
    this.reserve0 = o.reserve0;
    this.reserve1 = o.reserve1;
    this.fireCd = o.fireCd;
    this.reloadTicks = o.reloadTicks;
    this.fireQueued = o.fireQueued;
    this.recoilPitch = o.recoilPitch;
    this.recoilYaw = o.recoilYaw;
    this.bloom = o.bloom;
    this.shotIndex = o.shotIndex;
    this.sinceShot = o.sinceShot;
    this.shotSeq = o.shotSeq;
    this.adsTicks = o.adsTicks;
    this.grenades = o.grenades;
    this.cookTicks = o.cookTicks;
    this.meleeTicks = o.meleeTicks;
    this.buttons = o.buttons;
    return this;
  }

  /** True when the two states agree closely enough that no correction is needed. */
  matches(o: PlayerState, posEps = 0.002): boolean {
    return (
      Math.abs(this.x - o.x) <= posEps &&
      Math.abs(this.y - o.y) <= posEps &&
      Math.abs(this.z - o.z) <= posEps &&
      Math.abs(this.vx - o.vx) <= 0.02 &&
      Math.abs(this.vy - o.vy) <= 0.02 &&
      Math.abs(this.vz - o.vz) <= 0.02 &&
      this.grounded === o.grounded &&
      this.crouched === o.crouched &&
      this.crouchTicks === o.crouchTicks &&
      this.primary === o.primary &&
      this.slot === o.slot &&
      this.switchTicks === o.switchTicks &&
      this.mag0 === o.mag0 &&
      this.mag1 === o.mag1 &&
      this.reserve0 === o.reserve0 &&
      this.reserve1 === o.reserve1 &&
      Math.abs(this.fireCd - o.fireCd) <= 0.01 &&
      this.reloadTicks === o.reloadTicks &&
      Math.abs(this.recoilPitch - o.recoilPitch) <= 1e-4 &&
      Math.abs(this.recoilYaw - o.recoilYaw) <= 1e-4 &&
      this.shotSeq === o.shotSeq &&
      this.adsTicks === o.adsTicks &&
      this.grenades === o.grenades &&
      this.cookTicks === o.cookTicks &&
      this.meleeTicks === o.meleeTicks
    );
  }

  /** Fresh life at a spawn point with a full loadout. */
  spawn(x: number, y: number, z: number, primary: WeaponId): void {
    this.x = fr(x);
    this.y = fr(y);
    this.z = fr(z);
    this.vx = this.vy = this.vz = 0;
    this.grounded = true;
    this.crouched = false;
    this.sprinting = false;
    this.crouchTicks = 0;
    this.primary = primary;
    this.slot = 0;
    this.switchTicks = 0;
    const p = WEAPONS[primary]!;
    const s = WEAPONS[WeaponId.P9]!;
    this.mag0 = p.magSize;
    this.reserve0 = p.reserve;
    this.mag1 = s.magSize;
    this.reserve1 = s.reserve;
    this.fireCd = 0;
    this.reloadTicks = 0;
    this.fireQueued = 0;
    this.recoilPitch = this.recoilYaw = 0;
    this.bloom = 0;
    this.shotIndex = 0;
    this.sinceShot = SINCE_SHOT_CAP;
    this.shotSeq = 0;
    this.adsTicks = 0;
    this.grenades = GRENADE.perLife;
    this.cookTicks = 0;
    this.meleeTicks = 0;
    this.buttons = 0;
  }
}

/** What happened during one stepPlayer call. Reused between calls; read it before stepping again. */
export class StepResult {
  fired = false;
  weapon: WeaponId = WeaponId.Ranger;
  /** Value of shotSeq for this shot. */
  shotSeq = 0;
  /** Cone half-angle of this shot. */
  spread = 0;
  /** Aim including recoil at the moment of the shot. */
  aimYaw = 0;
  aimPitch = 0;
  grenadeThrown = false;
  /** Fuse left on the thrown grenade, in ticks. 0 means it went off in the hand. */
  grenadeFuse = 0;
  /** The knife swing reached its hit frame this tick. */
  melee = false;
  meleeStarted = false;
  reloadStarted = false;
  reloadFinished = false;
  jumped = false;
  landed = false;
  landSpeed = 0;
  switched = false;
  dryFire = false;

  reset(): void {
    this.fired = false;
    this.grenadeThrown = false;
    this.grenadeFuse = 0;
    this.melee = false;
    this.meleeStarted = false;
    this.reloadStarted = false;
    this.reloadFinished = false;
    this.jumped = false;
    this.landed = false;
    this.landSpeed = 0;
    this.switched = false;
    this.dryFire = false;
  }
}

export function activeWeaponId(s: PlayerState): WeaponId {
  return s.slot === 0 ? s.primary : WeaponId.P9;
}

export function activeWeapon(s: PlayerState): WeaponDef {
  return WEAPONS[s.slot === 0 ? s.primary : WeaponId.P9]!;
}

export function adsTicksFor(w: WeaponDef): number {
  return secToTicks(w.adsTime);
}

/** 0 at the hip, 1 fully aimed. */
export function adsFraction(s: PlayerState): number {
  return s.adsTicks / adsTicksFor(activeWeapon(s));
}

/** Current body height: shrinks while crouching. */
export function bodyHeight(crouchTicks: number): number {
  return BODY.standHeight + (BODY.crouchHeight - BODY.standHeight) * (crouchTicks / CROUCH_TICKS);
}

export function eyeHeight(crouchTicks: number): number {
  return BODY.eyeStand + (BODY.eyeCrouch - BODY.eyeStand) * (crouchTicks / CROUCH_TICKS);
}

/** Cone half-angle a shot fired right now would have. */
export function currentSpread(s: PlayerState, w: WeaponDef): number {
  const ads = s.adsTicks / adsTicksFor(w);
  const speed = dsqrt(s.vx * s.vx + s.vz * s.vz);
  const moving = speed >= MOVE.walkSpeed ? 1 : speed / MOVE.walkSpeed;
  // a scoped weapon is only accurate once the scope is fully up
  let spread = w.scoped && ads < 1 ? w.hipSpread : w.hipSpread + (w.adsSpread - w.hipSpread) * ads;
  spread += s.bloom * (1 - 0.6 * ads);
  spread += w.moveSpread * moving * (1 - 0.7 * ads);
  if (!s.grounded) spread += w.airSpread;
  if (s.crouched) spread *= 0.8;
  return spread;
}

/**
 * Direction of one pellet. Seeded by the shot counter, so the shooter's client draws the very tracer
 * the server will test.
 */
export function shotDirection(
  aimYaw: number,
  aimPitch: number,
  spread: number,
  pelletSpread: number,
  shotSeq: number,
  pellet: number,
  out: Vec3,
): Vec3 {
  let offYaw = 0;
  let offPitch = 0;
  if (spread > 0) {
    const r = dsqrt(rand01(shotSeq, pellet, 1)) * spread;
    const th = TWO_PI * rand01(shotSeq, pellet, 2);
    offYaw = r * dcos(th);
    offPitch = r * dsin(th);
  }
  if (pelletSpread > 0) {
    const r = dsqrt(rand01(shotSeq, pellet, 3)) * pelletSpread;
    const th = TWO_PI * rand01(shotSeq, pellet, 4);
    offYaw += r * dcos(th);
    offPitch += r * dsin(th);
  }
  return viewDir(aimYaw + offYaw, clamp(aimPitch + offPitch, -PITCH_LIMIT, PITCH_LIMIT), out);
}

function startReload(s: PlayerState, w: WeaponDef, out: StepResult): void {
  s.reloadTicks = secToTicks(w.reloadTime);
  out.reloadStarted = true;
}

function stepWeapons(s: PlayerState, cmd: InputCmd, out: StepResult): void {
  const b = cmd.buttons;
  const pressed = b & ~s.buttons;

  // --- weapon swap -------------------------------------------------------------------------------
  const wantSlot = b & Btn.Sidearm ? 1 : 0;
  if (wantSlot !== s.slot && s.cookTicks === 0 && s.meleeTicks === 0) {
    s.slot = wantSlot;
    s.switchTicks = secToTicks(activeWeapon(s).equipTime);
    s.reloadTicks = 0;
    s.adsTicks = 0;
    s.fireQueued = 0;
    s.shotIndex = 0;
    out.switched = true;
  } else if (s.switchTicks > 0) {
    s.switchTicks--;
  }

  const w = activeWeapon(s);
  const primary = s.slot === 0;
  let mag = primary ? s.mag0 : s.mag1;
  let reserve = primary ? s.reserve0 : s.reserve1;

  // --- knife ---------------------------------------------------------------------------------------
  if (s.meleeTicks > 0) {
    s.meleeTicks--;
    if (s.meleeTicks === MELEE_HIT_TICK) out.melee = true;
  } else if (pressed & Btn.Melee && s.cookTicks === 0) {
    s.meleeTicks = MELEE_TICKS;
    s.reloadTicks = 0;
    out.meleeStarted = true;
  }

  // --- grenade -------------------------------------------------------------------------------------
  if (s.cookTicks > 0) {
    s.cookTicks++;
    const held = (b & Btn.Grenade) !== 0;
    if (!held || s.cookTicks >= FUSE_TICKS) {
      out.grenadeThrown = true;
      out.grenadeFuse = FUSE_TICKS - s.cookTicks > 0 ? FUSE_TICKS - s.cookTicks : 0;
      s.grenades--;
      s.cookTicks = 0;
      if (s.fireCd < GRENADE_RECOVER_TICKS) s.fireCd = GRENADE_RECOVER_TICKS;
    }
  } else if (pressed & Btn.Grenade && s.grenades > 0 && s.meleeTicks === 0) {
    s.cookTicks = 1;
    s.reloadTicks = 0;
  }

  const busy = s.switchTicks > 0 || s.cookTicks > 0 || s.meleeTicks > 0;

  // --- aim down sights -------------------------------------------------------------------------------
  const adsMax = adsTicksFor(w);
  const wantAds = (b & Btn.Ads) !== 0 && !busy && s.reloadTicks === 0 && !s.sprinting;
  if (wantAds) {
    if (s.adsTicks < adsMax) s.adsTicks++;
  } else if (s.adsTicks > 0) {
    s.adsTicks -= 2;
    if (s.adsTicks < 0) s.adsTicks = 0;
  }
  if (s.adsTicks > adsMax) s.adsTicks = adsMax;

  // --- reload ----------------------------------------------------------------------------------------
  if (s.reloadTicks > 0) {
    // a shotgun can break off its reload to fire what is already loaded
    if (w.reloadPerShell && pressed & Btn.Fire && mag > 0) {
      s.reloadTicks = 0;
    } else {
      s.reloadTicks--;
      if (s.reloadTicks === 0) {
        if (w.reloadPerShell) {
          mag++;
          reserve--;
          if (mag < w.magSize && reserve > 0) s.reloadTicks = secToTicks(w.reloadTime);
          else out.reloadFinished = true;
        } else {
          const n = Math.min(w.magSize - mag, reserve);
          mag += n;
          reserve -= n;
          out.reloadFinished = true;
        }
      }
    }
  } else if (
    !busy &&
    mag < w.magSize &&
    reserve > 0 &&
    (pressed & Btn.Reload || (mag === 0 && s.fireCd <= 0))
  ) {
    startReload(s, w, out);
  }

  // --- fire ------------------------------------------------------------------------------------------
  s.fireCd -= 1;
  if (s.fireCd < -1) s.fireCd = -1;
  if (s.fireQueued > 0) s.fireQueued--;
  if (!w.auto && pressed & Btn.Fire) s.fireQueued = FIRE_BUFFER_TICKS;
  const trigger = w.auto ? (b & Btn.Fire) !== 0 : s.fireQueued > 0;

  if (trigger && !busy && s.reloadTicks === 0) {
    if (mag > 0) {
      if (s.fireCd <= 0) {
        const adsFrac = s.adsTicks / adsMax;
        out.fired = true;
        out.weapon = w.id;
        out.shotSeq = s.shotSeq;
        out.spread = currentSpread(s, w);
        out.aimYaw = dequantizeYaw(cmd.yaw) + s.recoilYaw;
        out.aimPitch = clamp(dequantizePitch(cmd.pitch) + s.recoilPitch, -PITCH_LIMIT, PITCH_LIMIT);

        mag--;
        s.fireQueued = 0;
        // an idle weapon carries no leftover fraction into its next burst
        s.fireCd = (s.fireCd <= -0.999 ? 0 : s.fireCd) + fireIntervalTicks(w);

        const pat = w.recoilPattern;
        const mult = pat[s.shotIndex < pat.length ? s.shotIndex : pat.length - 1]!;
        const drift = w.recoilDrift[s.shotIndex % w.recoilDrift.length]!;
        const scale = 1 + (w.adsRecoilMult - 1) * adsFrac;
        const jitter = rand01(s.shotSeq, 77, 5) * 2 - 1;
        s.recoilPitch = fr(s.recoilPitch + w.recoilV * mult * scale);
        s.recoilYaw = fr(s.recoilYaw + w.recoilH * (drift + jitter * 0.6) * scale);
        const bloom = s.bloom + w.bloomPerShot;
        s.bloom = fr(bloom > w.bloomMax ? w.bloomMax : bloom);
        if (s.shotIndex < 250) s.shotIndex++;
        s.sinceShot = 0;
        s.shotSeq = (s.shotSeq + 1) & 0xffff;
      }
    } else if (pressed & Btn.Fire) {
      out.dryFire = true;
      s.fireQueued = 0;
    }
  }
  s.fireCd = fr(s.fireCd);

  // --- recoil and bloom settle -----------------------------------------------------------------------
  if (s.sinceShot < SINCE_SHOT_CAP) s.sinceShot++;
  if (s.sinceShot > RECOIL_SETTLE_TICKS) {
    const keep = 1 - w.recoilRecover * DT;
    s.recoilPitch = fr(s.recoilPitch * keep);
    s.recoilYaw = fr(s.recoilYaw * keep);
    if (s.recoilPitch < 1e-4 && s.recoilPitch > -1e-4) s.recoilPitch = 0;
    if (s.recoilYaw < 1e-4 && s.recoilYaw > -1e-4) s.recoilYaw = 0;
  }
  if (s.sinceShot > PATTERN_RESET_TICKS) s.shotIndex = 0;
  if (s.bloom > 0 && s.sinceShot > BLOOM_HOLD_TICKS) {
    const bl = s.bloom - w.bloomDecay * DT;
    s.bloom = bl > 0 ? fr(bl) : 0;
  }

  if (primary) {
    s.mag0 = mag;
    s.reserve0 = reserve;
  } else {
    s.mag1 = mag;
    s.reserve1 = reserve;
  }
}

/** Advances one player by one tick. */
export function stepPlayer(s: PlayerState, cmd: InputCmd, world: PhysicsWorld, out: StepResult): void {
  out.reset();
  const b = cmd.buttons;
  const pressed = b & ~s.buttons;

  // --- stance ----------------------------------------------------------------------------------------
  if (b & Btn.Crouch) s.crouched = true;
  else if (s.crouched && world.canStand(s.x, s.y, s.z)) s.crouched = false;
  if (s.crouched) {
    if (s.crouchTicks < CROUCH_TICKS) s.crouchTicks++;
  } else if (s.crouchTicks > 0) s.crouchTicks--;

  // --- wish direction --------------------------------------------------------------------------------
  let mx = cmd.moveX / 127;
  let mz = cmd.moveZ / 127;
  const len2 = mx * mx + mz * mz;
  if (len2 > 1) {
    const inv = 1 / dsqrt(len2);
    mx *= inv;
    mz *= inv;
  }
  const wishing = len2 > 1e-4;

  s.sprinting =
    (b & Btn.Sprint) !== 0 &&
    mz >= MOVE.sprintForwardMin &&
    !s.crouched &&
    (b & (Btn.Fire | Btn.Ads)) === 0 &&
    s.cookTicks === 0 &&
    s.meleeTicks === 0;

  const w = activeWeapon(s);
  let speed: number = s.crouched ? MOVE.crouchSpeed : s.sprinting ? MOVE.sprintSpeed : MOVE.walkSpeed;
  speed *= (1 - (1 - MOVE.adsSpeedMult) * (s.adsTicks / adsTicksFor(w))) * w.moveMult;

  const yaw = dequantizeYaw(cmd.yaw);
  const sn = dsin(yaw);
  const cs = dcos(yaw);
  // forward is (-sin, -cos), right is (cos, -sin)
  const wishX = (mx * cs - mz * sn) * speed;
  const wishZ = (-mx * sn - mz * cs) * speed;

  // --- horizontal velocity ---------------------------------------------------------------------------
  if (s.grounded || wishing) {
    const accel = s.grounded ? (wishing ? MOVE.groundAccel : MOVE.groundBrake) : MOVE.airAccel;
    let dvx = wishX - s.vx;
    let dvz = wishZ - s.vz;
    const dl = dsqrt(dvx * dvx + dvz * dvz);
    const maxDv = accel * DT;
    if (dl > maxDv) {
      const k = maxDv / dl;
      dvx *= k;
      dvz *= k;
    }
    s.vx += dvx;
    s.vz += dvz;
  }

  // --- jump ------------------------------------------------------------------------------------------
  if (pressed & Btn.Jump && s.grounded && (!s.crouched || world.canStand(s.x, s.y, s.z))) {
    s.vy = JUMP_VELOCITY;
    s.grounded = false;
    s.crouched = false;
    out.jumped = true;
  }

  // --- move ------------------------------------------------------------------------------------------
  // On the ground the controller is given no downward push: it snaps to slopes and stairs by itself and
  // stays far steadier than when gravity is pressed into the floor every tick.
  let dy = 0;
  if (!s.grounded) {
    dy = s.vy * DT - 0.5 * MOVE.gravity * DT * DT;
    s.vy -= MOVE.gravity * DT;
  }
  const wasGrounded = s.grounded;
  world.movePlayer(s.x, s.y, s.z, s.crouched, s.vx * DT, dy, s.vz * DT);
  const m = world.move;
  s.x = fr(s.x + m.x);
  s.y = fr(s.y + m.y);
  s.z = fr(s.z + m.z);
  // Keep only the part of the velocity that points the way we actually went. A wall takes away the speed
  // going into it; a ramp or stairs (which shorten the step but do not turn it) cost nothing.
  const ml2 = m.x * m.x + m.z * m.z;
  if (ml2 > 1e-12) {
    const k = (s.vx * m.x + s.vz * m.z) / ml2;
    if (k > 0) {
      s.vx = fr(m.x * k);
      s.vz = fr(m.z * k);
    } else {
      s.vx = 0;
      s.vz = 0;
    }
  } else {
    s.vx = 0;
    s.vz = 0;
  }
  if (!wasGrounded && s.vy > 0 && m.y < dy - 1e-4) s.vy = 0; // bumped a ceiling
  s.grounded = m.grounded && s.vy <= 0;
  if (s.grounded) {
    if (!wasGrounded) {
      out.landed = true;
      out.landSpeed = -s.vy;
    }
    s.vy = 0;
  }
  s.vy = fr(s.vy);

  stepWeapons(s, cmd, out);
  s.buttons = b;
}

/** Eye position for a state. */
export function eyePosition(s: PlayerState, out: Vec3): Vec3 {
  out.x = s.x;
  out.y = s.y + eyeHeight(s.crouchTicks);
  out.z = s.z;
  return out;
}
