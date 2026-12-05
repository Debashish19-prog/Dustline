/**
 * Bot AI. A brain looks at the world the way a player would (who is where, what can I see) and produces
 * the same InputCmd a human client sends, so bots go through exactly the same simulation, cheat checks
 * and netcode as people do. The server runs brains for lobby bots; the netcode harness runs them inside
 * headless clients.
 */
import { BOT_TUNING, type BotDifficulty, type BotTuning } from '../config/bots';
import { BODY, DT, TICK_RATE } from '../config/game';
import { WEAPONS, WeaponId, type WeaponDef } from '../config/weapons';
import type { BuiltMap } from '../maps/types';
import { Rng } from '../math/rng';
import { PITCH_LIMIT, angleDiff, clamp, pitchTo, quantizePitch, quantizeYaw, yawTo } from '../math/util';
import { Team } from '../match/teams';
import { Btn, type InputCmd } from '../sim/input';
import { activeWeapon, eyeHeight, type PlayerState } from '../sim/player';
import type { PhysicsWorld } from '../sim/world';
import type { NavGraph } from './nav';

export interface BotSeen {
  present: boolean;
  alive: boolean;
  team: Team;
  x: number;
  y: number;
  z: number;
  /** Current body height (shorter when crouched). */
  height: number;
}

export interface BotSense {
  tick: number;
  slot: number;
  team: Team;
  alive: boolean;
  health: number;
  /** The bot's own simulation state. */
  state: PlayerState;
  /** Everyone else, indexed by slot. */
  others: BotSeen[];
}

export function makeBotSeen(): BotSeen {
  return { present: false, alive: false, team: Team.Blue, x: 0, y: 0, z: 0, height: BODY.standHeight };
}

const sec = (s: number): number => Math.round(s * TICK_RATE);

/** How far from itself a bot looks for cover, nearest first, and in how many directions. */
const COVER_RINGS = [2, 3.25, 4.5, 6, 8] as const;
const COVER_DIRECTIONS = 16;
/** Cover has to hide this much either side of the spot's centre: a body's half width plus a sloppy stop. */
const COVER_SHOULDER = BODY.radius + 0.15;

/** Distance each weapon type likes to fight at, in metres. */
const PREFERRED_RANGE: Record<string, number> = {
  shotgun: 5,
  smg: 9,
  pistol: 10,
  ar: 17,
  lmg: 20,
  sniper: 32,
};

export class BotBrain {
  private readonly tune: BotTuning;
  private readonly rng: Rng;
  private aimYaw = 0;
  private aimPitch = 0;
  private aimInit = false;

  // target tracking
  private target = -1;
  private targetVisible = false;
  private seenSince = 0;
  private lastSeenTick = -100000;
  private lastX = 0;
  private lastY = 0;
  private lastZ = 0;
  private errYaw = 0;
  private errPitch = 0;
  private errUntil = 0;

  // firing
  private burstLeft = 0;
  private pauseUntil = 0;
  private lastShotSeq = 0;
  private semiPhase = 0;

  // movement
  private readonly path: number[] = [];
  private pathLen = 0;
  private pathIdx = 0;
  private goalX = 0;
  private goalY = 0;
  private goalZ = 0;
  private hasGoal = false;
  private goalUntil = 0;
  private repathAt = 0;
  private strafeDir = 1;
  private strafeUntil = 0;
  private stuckX = 0;
  private stuckZ = 0;
  private stuckAt = 0;
  private stuckCount = 0;
  private jumpTick = -1;
  private crouchUntil = 0;

  // cover
  private coverUntil = 0;
  private coverRetryAt = 0;
  private coverX = 0;
  private coverY = 0;
  private coverZ = 0;
  /** The spot only hides a crouched body. */
  private coverCrouch = false;
  private coverReached = false;
  private readonly coverPath: number[] = [];

  // grenade
  private cookUntil = 0;
  private grenadeTried = false;
  private reloadTick = -1;
  private meleeTick = -1;
  private wasAlive = false;

  constructor(
    private readonly world: PhysicsWorld,
    private readonly nav: NavGraph,
    private readonly map: BuiltMap,
    readonly difficulty: BotDifficulty,
    seed: number,
  ) {
    this.tune = BOT_TUNING[difficulty];
    this.rng = new Rng(seed);
  }

  /** Called when the bot spawns, so it starts out facing the way it was placed. */
  face(yaw: number): void {
    this.aimYaw = yaw;
    this.aimPitch = 0;
    this.aimInit = true;
  }

  think(sense: BotSense, out: InputCmd): void {
    const t = sense.tick;
    const s = sense.state;
    out.moveX = 0;
    out.moveZ = 0;
    out.buttons = 0;
    if (!this.aimInit) this.face(0);
    if (!sense.alive) {
      this.wasAlive = false;
      out.yaw = quantizeYaw(this.aimYaw);
      out.pitch = quantizePitch(this.aimPitch);
      return;
    }
    if (!this.wasAlive) {
      // fresh life: forget the last one
      this.wasAlive = true;
      this.target = -1;
      this.targetVisible = false;
      this.hasGoal = false;
      this.pathLen = 0;
      this.burstLeft = 0;
      this.cookUntil = 0;
      this.grenadeTried = false;
      this.coverUntil = 0;
      this.coverRetryAt = 0;
      this.stuckAt = t;
      this.stuckX = s.x;
      this.stuckZ = s.z;
      this.stuckCount = 0;
      this.lastShotSeq = s.shotSeq;
    }

    const eyeY = s.y + eyeHeight(s.crouchTicks);
    if ((t + sense.slot * 3) % 5 === 0) this.perceive(sense, eyeY);

    const w = activeWeapon(s);
    const tgt = this.target >= 0 ? sense.others[this.target]! : null;
    const engaged = tgt !== null && this.targetVisible && tgt.alive;
    const remembered = !engaged && t - this.lastSeenTick < sec(3.5);
    let buttons = 0;
    let wantYaw = this.aimYaw;
    let wantPitch = 0;
    let moveX = 0; // world-space wish direction
    let moveZ = 0;
    let moving = false;
    let sprint = false;

    // --- cover: break the line of sight when badly hurt, or when caught in a fight with an empty gun ---
    if ((engaged || remembered) && t >= this.coverUntil && t >= this.coverRetryAt) {
      const empty = (s.slot === 0 ? s.mag0 : s.mag1) === 0 && (s.slot === 0 ? s.reserve0 : s.reserve1) > 0;
      const hurt = sense.health < this.tune.coverHealth;
      if (empty || hurt) {
        // whether or not a spot turns up, do not look again straight away
        this.coverRetryAt = t + sec(1.5);
        const tx = engaged ? tgt.x : this.lastX;
        const ty = engaged ? tgt.y : this.lastY;
        const tz = engaged ? tgt.z : this.lastZ;
        if (this.rng.next() < this.tune.coverChance && this.findCover(s, tx, ty, tz)) {
          // long enough to reload; when hurt, long enough for health to start coming back
          this.coverUntil = t + sec(hurt ? 6.5 : 3.2);
          this.coverRetryAt = this.coverUntil + sec(5);
          this.hasGoal = false;
        }
      }
    }
    const covering = t < this.coverUntil;

    if (engaged) {
      const tx = tgt.x;
      const ty = tgt.y + tgt.height * 0.74;
      const tz = tgt.z;
      const dx = tx - s.x;
      const dz = tz - s.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      this.lastX = tgt.x;
      this.lastY = tgt.y;
      this.lastZ = tgt.z;
      this.lastSeenTick = t;
      this.grenadeTried = false;

      if (t >= this.errUntil) {
        this.errYaw = this.rng.gauss() * this.tune.aimError;
        this.errPitch = this.rng.gauss() * this.tune.aimError * 0.6;
        this.errUntil = t + sec(this.rng.range(0.25, 0.5));
      }
      const recoilComp = this.difficulty === 'hard' ? 0.9 : this.difficulty === 'normal' ? 0.6 : 0.3;
      wantYaw = yawTo(s.x, s.z, tx, tz) + this.errYaw - s.recoilYaw * recoilComp;
      wantPitch = pitchTo(s.x, eyeY, s.z, tx, ty, tz) + this.errPitch - s.recoilPitch * recoilComp;

      // --- fight movement ---
      const pref = PREFERRED_RANGE[w.kind] ?? 15;
      if (covering) {
        // back off to the spot while still facing the enemy; once there, keep low if it is low cover
        moving = this.moveToCover(s, t);
        if (moving) {
          moveX = this.dirX;
          moveZ = this.dirZ;
        } else if (this.coverReached && this.coverCrouch) buttons |= Btn.Crouch;
      } else if (dist > pref * 1.35) {
        this.setGoal(tgt.x, tgt.y, tgt.z, t, sec(1));
        moving = this.followPath(s, t);
        if (moving) {
          moveX = this.dirX;
          moveZ = this.dirZ;
        }
      } else {
        if (t >= this.strafeUntil) {
          this.strafeDir = this.rng.next() < this.tune.strafe ? (this.rng.next() < 0.5 ? -1 : 1) : 0;
          this.strafeUntil = t + sec(this.rng.range(0.5, 1.3));
          if (this.difficulty !== 'easy' && dist > 14 && this.rng.next() < 0.25)
            this.crouchUntil = t + sec(1.2);
        }
        const inv = dist > 1e-3 ? 1 / dist : 0;
        // perpendicular to the line to the target, plus a retreat when too close
        const back = dist < pref * 0.45 ? -1 : 0;
        moveX = -dz * inv * this.strafeDir + dx * inv * back;
        moveZ = dx * inv * this.strafeDir + dz * inv * back;
        moving = this.strafeDir !== 0 || back !== 0;
      }

      // --- weapon handling ---
      const reacted = t - this.seenSince >= sec(this.tune.reaction);
      const yawErr = Math.abs(angleDiff(this.aimYaw, wantYaw));
      const pitchErr = Math.abs(this.aimPitch - wantPitch);
      const tolerance = Math.max(0.03, Math.atan2(0.45, Math.max(1, dist)));
      const onTarget = yawErr < tolerance && pitchErr < tolerance * 1.4;
      const mag = s.slot === 0 ? s.mag0 : s.mag1;

      let sidearm = s.slot === 1;
      if (s.slot === 0 && s.mag0 === 0 && s.mag1 > 0 && dist < 18) sidearm = true;
      if (s.slot === 1 && s.mag1 === 0 && s.reserve1 === 0) sidearm = false;
      if (sidearm) buttons |= Btn.Sidearm;

      if (w.scoped || dist > 13) buttons |= Btn.Ads;
      const scopedReady = !w.scoped || s.adsTicks >= Math.round(w.adsTime * TICK_RATE);
      const inRange = w.kind !== 'shotgun' || dist < 15;

      if (dist < 1.9 && t - this.meleeTick > sec(0.6)) {
        buttons |= Btn.Melee;
        this.meleeTick = t;
      } else if (reacted && onTarget && inRange && scopedReady && mag > 0 && t >= this.pauseUntil) {
        if (w.auto) {
          if (this.burstLeft <= 0)
            this.burstLeft = Math.round(this.rng.range(this.tune.burst[0], this.tune.burst[1] + 1));
          buttons |= Btn.Fire;
        } else {
          // tap: two ticks down, then up until the weapon is ready again
          this.semiPhase++;
          if (this.semiPhase % 6 < 2) buttons |= Btn.Fire;
        }
      }
      if (s.shotSeq !== this.lastShotSeq) {
        this.lastShotSeq = s.shotSeq;
        if (w.auto && this.burstLeft > 0) {
          this.burstLeft--;
          if (this.burstLeft === 0)
            this.pauseUntil = t + sec(this.rng.range(this.tune.burstPause[0], this.tune.burstPause[1]));
        }
      }
      if (t < this.crouchUntil) buttons |= Btn.Crouch;
    } else {
      this.burstLeft = 0;
      if (s.slot === 1 && (s.mag0 > 0 || s.reserve0 > 0) && !remembered) {
        // back to the primary once the fight is over
      } else if (s.slot === 1) buttons |= Btn.Sidearm;

      if (covering) {
        // out of sight: run the rest of the way, then wait facing where the enemy was, and reload
        moving = this.moveToCover(s, t);
        if (moving) {
          moveX = this.dirX;
          moveZ = this.dirZ;
          wantYaw = yawTo(0, 0, moveX, moveZ);
          sprint = true;
        } else {
          wantYaw = yawTo(s.x, s.z, this.lastX, this.lastZ);
          if (this.coverReached && this.coverCrouch) buttons |= Btn.Crouch;
        }
        const mag = s.slot === 0 ? s.mag0 : s.mag1;
        if (mag < w.magSize && s.reloadTicks === 0 && t - this.reloadTick > sec(1)) {
          buttons |= Btn.Reload;
          this.reloadTick = t;
        }
      } else if (remembered) {
        const dx = this.lastX - s.x;
        const dz = this.lastZ - s.z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        // lob a grenade at where they were, once
        if (!this.grenadeTried && t - this.lastSeenTick > sec(0.4)) {
          this.grenadeTried = true;
          if (s.grenades > 0 && dist > 8 && dist < 26 && this.rng.next() < this.tune.grenadeChance * 4)
            this.cookUntil = t + sec(0.7);
        }
        if (t < this.cookUntil) {
          buttons |= Btn.Grenade;
          wantYaw = yawTo(s.x, s.z, this.lastX, this.lastZ);
          wantPitch = clamp(
            pitchTo(s.x, eyeY, s.z, this.lastX, this.lastY + 1, this.lastZ) + 0.1 + dist * 0.012,
            -0.5,
            0.9,
          );
        } else {
          this.setGoal(this.lastX, this.lastY, this.lastZ, t, sec(1.5));
          moving = this.followPath(s, t);
          if (moving) {
            moveX = this.dirX;
            moveZ = this.dirZ;
            wantYaw = yawTo(0, 0, moveX, moveZ);
          } else {
            wantYaw = yawTo(s.x, s.z, this.lastX, this.lastZ);
          }
          if (dist < 2) this.lastSeenTick = -100000; // got there, nobody home
        }
      } else {
        // --- patrol ---
        if (!this.hasGoal || t >= this.goalUntil || this.reached(s)) this.pickPatrolGoal(sense, t);
        moving = this.followPath(s, t);
        if (moving) {
          moveX = this.dirX;
          moveZ = this.dirZ;
          wantYaw = yawTo(0, 0, moveX, moveZ);
          sprint = true;
        } else if (t >= this.repathAt) {
          this.hasGoal = false;
        }
        // top up when nothing is happening
        const mag = s.slot === 0 ? s.mag0 : s.mag1;
        if (
          mag < w.magSize * 0.5 &&
          s.reloadTicks === 0 &&
          t - this.lastSeenTick > sec(2) &&
          t - this.reloadTick > sec(1)
        ) {
          buttons |= Btn.Reload;
          this.reloadTick = t;
        }
      }
    }

    // --- turn toward the wanted aim, no faster than this difficulty allows ---
    const maxTurn = this.tune.turnSpeed * DT;
    const k = Math.min(1, this.tune.trackRate * DT);
    this.aimYaw += clamp(angleDiff(this.aimYaw, wantYaw) * k * 3, -maxTurn, maxTurn);
    this.aimPitch += clamp((wantPitch - this.aimPitch) * k * 3, -maxTurn, maxTurn);
    this.aimPitch = clamp(this.aimPitch, -PITCH_LIMIT, PITCH_LIMIT);

    // --- world wish direction to stick input relative to the view ---
    if (moving) {
      const len = Math.sqrt(moveX * moveX + moveZ * moveZ);
      if (len > 1e-4) {
        const nx = moveX / len;
        const nz = moveZ / len;
        const sn = Math.sin(this.aimYaw);
        const cs = Math.cos(this.aimYaw);
        // forward (-sin, -cos), right (cos, -sin)
        const fwd = -nx * sn - nz * cs;
        const right = nx * cs - nz * sn;
        out.moveZ = Math.round(clamp(fwd, -1, 1) * 127);
        out.moveX = Math.round(clamp(right, -1, 1) * 127);
        if (sprint && fwd > 0.85) buttons |= Btn.Sprint;
      }
      this.checkStuck(s, t);
      if (t === this.jumpTick) buttons |= Btn.Jump;
    } else {
      this.stuckAt = t;
      this.stuckX = s.x;
      this.stuckZ = s.z;
    }

    out.buttons = buttons;
    out.yaw = quantizeYaw(this.aimYaw);
    out.pitch = quantizePitch(this.aimPitch);
  }

  // ---------------------------------------------------------------------------------------------------

  private perceive(sense: BotSense, eyeY: number): void {
    const s = sense.state;
    const t = sense.tick;
    let best = -1;
    let bestDist = Infinity;
    for (let i = 0; i < sense.others.length; i++) {
      const o = sense.others[i]!;
      if (i === sense.slot || !o.present || !o.alive || o.team === sense.team) continue;
      const dx = o.x - s.x;
      const dz = o.z - s.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist > this.tune.viewDistance) continue;
      // in view, very close, or already being fought
      const off = Math.abs(angleDiff(this.aimYaw, yawTo(s.x, s.z, o.x, o.z)));
      if (off > this.tune.halfFov && dist > 5 && i !== this.target) continue;
      if (
        !this.world.lineOfSight(s.x, eyeY, s.z, o.x, o.y + o.height - 0.2, o.z) &&
        !this.world.lineOfSight(s.x, eyeY, s.z, o.x, o.y + o.height * 0.5, o.z)
      )
        continue;
      // stick with the current target unless someone is clearly closer
      const score = i === this.target ? dist * 0.7 : dist;
      if (score < bestDist) {
        bestDist = score;
        best = i;
      }
    }
    if (best >= 0) {
      if (best !== this.target || !this.targetVisible) this.seenSince = t;
      this.target = best;
      this.targetVisible = true;
    } else {
      this.targetVisible = false;
    }
  }

  private dirX = 0;
  private dirZ = 0;

  private setGoal(x: number, y: number, z: number, t: number, repathEvery: number): void {
    const dx = x - this.goalX;
    const dz = z - this.goalZ;
    if (this.hasGoal && dx * dx + dz * dz < 2.25 && t < this.repathAt && this.pathLen > 0) return;
    this.goalX = x;
    this.goalY = y;
    this.goalZ = z;
    this.hasGoal = true;
    this.pathLen = 0;
    this.repathAt = t + repathEvery;
    this.goalUntil = t + sec(14);
  }

  private reached(s: PlayerState): boolean {
    const dx = this.goalX - s.x;
    const dz = this.goalZ - s.z;
    return dx * dx + dz * dz < 2.5 && Math.abs(this.goalY - s.y) < 1.5;
  }

  /** Steers along the current route. Leaves the direction in dirX/dirZ; returns false when there is none. */
  private followPath(s: PlayerState, t: number): boolean {
    if (!this.hasGoal) return false;
    if (this.pathLen === 0) {
      if (t < this.repathAt - sec(60)) return false;
      this.pathLen = this.nav.findPath(s.x, s.y, s.z, this.goalX, this.goalY, this.goalZ, this.path);
      this.pathIdx = 1;
      if (this.pathLen === 0) {
        this.repathAt = t + sec(0.5);
        return false;
      }
    }
    while (this.pathIdx < this.pathLen) {
      const px = this.path[this.pathIdx * 3]!;
      const pz = this.path[this.pathIdx * 3 + 2]!;
      const dx = px - s.x;
      const dz = pz - s.z;
      const d2 = dx * dx + dz * dz;
      const last = this.pathIdx === this.pathLen - 1;
      if (d2 < (last ? 0.25 : 0.42)) {
        this.pathIdx++;
        continue;
      }
      const inv = 1 / Math.sqrt(d2);
      this.dirX = dx * inv;
      this.dirZ = dz * inv;
      return true;
    }
    this.pathLen = 0;
    return false;
  }

  /**
   * Looks for somewhere close that a threat standing at (tx, ty, tz) cannot see: a spot that hides a
   * standing body if there is one, otherwise one that hides a crouched body. The nearest ring of
   * candidates that has anything wins, so a bot ducks behind the crate beside it rather than running
   * across the street. Leaves the spot in coverX/Y/Z and returns true when there is one it can walk to.
   */
  private findCover(s: PlayerState, tx: number, ty: number, tz: number): boolean {
    const eye = ty + BODY.eyeStand;
    const hidden = (x: number, y: number, z: number): boolean => !this.world.lineOfSight(tx, eye, tz, x, y, z);
    // start with the direction straight away from the threat and fan out from there
    const away = Math.atan2(s.x - tx, s.z - tz);
    for (const radius of COVER_RINGS) {
      let best = Infinity;
      for (let i = 0; i < COVER_DIRECTIONS; i++) {
        const side = i % 2 === 0 ? 1 : -1;
        const a = away + side * Math.ceil(i / 2) * ((Math.PI * 2) / COVER_DIRECTIONS);
        const cx = s.x + Math.sin(a) * radius;
        const cz = s.z + Math.cos(a) * radius;
        const p = this.nav.closest(cx, s.y, cz);
        if (!p || Math.abs(p.y - s.y) > 1.2) continue;
        if ((p.x - cx) * (p.x - cx) + (p.z - cz) * (p.z - cz) > 1) continue;
        // never toward the threat's feet
        const far = Math.hypot(p.x - tx, p.z - tz);
        if (far < 4) continue;
        // the whole width of a body has to be out of sight, not just its middle
        const ox = (-(p.z - tz) / far) * COVER_SHOULDER;
        const oz = ((p.x - tx) / far) * COVER_SHOULDER;
        const column = (h: number): boolean =>
          hidden(p.x, p.y + h, p.z) && hidden(p.x + ox, p.y + h, p.z + oz) && hidden(p.x - ox, p.y + h, p.z - oz);
        if (!column(BODY.crouchHeight - 0.1) || !column(0.45)) continue;
        const high = column(BODY.standHeight - 0.1) && column(BODY.standHeight * 0.62);
        // it has to be somewhere the bot can walk to, all the way
        const n = this.nav.findPath(s.x, s.y, s.z, p.x, p.y, p.z, this.coverPath);
        if (n === 0) continue;
        const ex = this.coverPath[n * 3 - 3]! - p.x;
        const ez = this.coverPath[n * 3 - 1]! - p.z;
        if (ex * ex + ez * ez > 0.09) continue;
        let walk = 0;
        for (let k = 1; k < n; k++) {
          walk += Math.hypot(
            this.coverPath[k * 3]! - this.coverPath[k * 3 - 3]!,
            this.coverPath[k * 3 + 2]! - this.coverPath[k * 3 - 1]!,
          );
        }
        // a spot round the far side of a building is no use to someone being shot at now
        if (walk > radius * 2 + 3) continue;
        const cost = walk + (high ? 0 : 2);
        if (cost < best) {
          best = cost;
          this.coverX = p.x;
          this.coverY = p.y;
          this.coverZ = p.z;
          this.coverCrouch = !high;
        }
      }
      if (best < Infinity) {
        this.coverReached = false;
        return true;
      }
    }
    return false;
  }

  /**
   * Steers toward the chosen cover. False once the bot is standing on it (coverReached is then set), and
   * also when it cannot get there, in which case the cover is given up and the bot goes back to fighting.
   */
  private moveToCover(s: PlayerState, t: number): boolean {
    const dx = this.coverX - s.x;
    const dz = this.coverZ - s.z;
    const d2 = dx * dx + dz * dz;
    // close enough counts as there, and a little drift afterwards does not send it shuffling back
    if (d2 < (this.coverReached ? 0.2 : 0.03)) {
      this.coverReached = true;
      return false;
    }
    this.coverReached = false;
    if (d2 > 0.8) {
      this.setGoal(this.coverX, this.coverY, this.coverZ, t, sec(2));
      if (this.followPath(s, t)) return true;
      // a route ends half a metre short of its last point; anything further off than that is no route
      if (d2 > 2.25) {
        this.coverUntil = t;
        this.coverRetryAt = t + sec(1.5);
        return false;
      }
    }
    // the last stretch: straight at it
    const inv = 1 / Math.sqrt(d2);
    this.dirX = dx * inv;
    this.dirZ = dz * inv;
    return true;
  }

  private pickPatrolGoal(sense: BotSense, t: number): void {
    const hs = this.map.hotspots;
    if (hs.length === 0) return;
    const s = sense.state;
    // lean toward the enemy's side of the map so matches do not stall
    const enemySpawn = sense.team === Team.Blue ? this.map.spawns.red[0]! : this.map.spawns.blue[0]!;
    const ownSpawn = sense.team === Team.Blue ? this.map.spawns.blue[0]! : this.map.spawns.red[0]!;
    let total = 0;
    const weights: number[] = [];
    for (const h of hs) {
      const dx = h.x - s.x;
      const dz = h.z - s.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      const toEnemy = Math.hypot(h.x - enemySpawn.x, h.z - enemySpawn.z);
      const toOwn = Math.hypot(h.x - ownSpawn.x, h.z - ownSpawn.z);
      let wgt = d < 4 ? 0 : 1;
      if (toEnemy < toOwn) wgt *= 1.8;
      if (toEnemy < 14) wgt *= 0.25; // do not camp their spawn
      if (h.lane === 'roof') wgt *= 0.35;
      weights.push(wgt);
      total += wgt;
    }
    let r = this.rng.next() * total;
    let pick = 0;
    for (let i = 0; i < hs.length; i++) {
      r -= weights[i]!;
      if (r <= 0) {
        pick = i;
        break;
      }
    }
    const h = hs[pick]!;
    this.hasGoal = false;
    this.setGoal(h.x + this.rng.range(-0.8, 0.8), h.y, h.z + this.rng.range(-0.8, 0.8), t, sec(4));
    this.goalUntil = t + sec(this.rng.range(12, 20));
  }

  private checkStuck(s: PlayerState, t: number): void {
    if (t - this.stuckAt < sec(0.6)) return;
    const dx = s.x - this.stuckX;
    const dz = s.z - this.stuckZ;
    if (dx * dx + dz * dz < 0.16) {
      this.stuckCount++;
      this.jumpTick = t + 1;
      this.strafeDir = -this.strafeDir || 1;
      if (this.stuckCount >= 2) {
        // give up on this route
        this.hasGoal = false;
        this.pathLen = 0;
        this.stuckCount = 0;
        this.lastSeenTick = -100000;
        if (t < this.coverUntil) {
          this.coverUntil = t;
          this.coverRetryAt = t + sec(1.5);
        }
      } else {
        this.pathLen = 0;
        this.repathAt = t;
      }
    } else {
      this.stuckCount = 0;
    }
    this.stuckAt = t;
    this.stuckX = s.x;
    this.stuckZ = s.z;
  }
}

/** Weapon a bot of a given seed carries. Mostly rifles and SMGs, the odd specialist. */
export function botLoadout(seed: number): WeaponId {
  const r = new Rng(seed * 7919 + 13).next();
  if (r < 0.4) return WeaponId.Ranger;
  if (r < 0.65) return WeaponId.Wasp;
  if (r < 0.8) return WeaponId.Anvil;
  if (r < 0.92) return WeaponId.Breacher;
  return WeaponId.Longbow;
}

export type { WeaponDef };
export { WEAPONS };
