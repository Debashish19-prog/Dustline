/**
 * One match on the client: runs the shared netcode at a fixed 60 ticks a second, draws the world
 * between ticks, and turns what the simulation and the server report into pictures and sound.
 */
import {
  BODY,
  Ev,
  FUSE_TICKS,
  HIT_KILLED,
  HitZone,
  KILL_HEADSHOT,
  MATCH,
  MatchPhase,
  Msg,
  NO_PLAYER,
  NetSession,
  SCORE,
  Surface,
  TICK_MS,
  TICK_RATE,
  Team,
  WEAPONS,
  WEAPON_NAMES,
  WeaponId,
  activeWeapon,
  activeWeaponId,
  adsFraction,
  angleDiff,
  currentSpread,
  dequantizeYaw,
  eyeHeight,
  getMap,
  makeInput,
  pitchTo,
  previewGrenade,
  rayVsPlayer,
  secToTicks,
  sharedPhysicsWorld,
  shotDirection,
  yawTo,
  type BuiltMap,
  type LobbyPlayer,
  type MatchStartMsg,
  type NetEvent,
  type PhysicsWorld,
  type PlayerHit,
  type ScoresMsg,
  type StepResult,
  type Vec3,
} from '@dustline/shared';
import * as THREE from 'three';
import { audio } from '../audio/Audio';
import { Hud, type DeathInfo, type HudState } from '../hud/Hud';
import type { Blip } from '../hud/Minimap';
import type { RoomLink } from '../net/connection';
import { isTouch, urlParams } from '../platform/device';
import { settings } from '../platform/settings';
import { tg } from '../platform/telegram';
import { Characters } from '../render/Characters';
import { Effects } from '../render/Effects';
import type { Gfx } from '../render/Renderer';
import { ViewModel } from '../render/ViewModel';
import { stage } from '../ui/stage';
import { Input } from './Input';

/** Vertical field of view at the hip, in degrees. */
const BASE_FOV = 62;
const COUNTDOWN_TICKS = secToTicks(MATCH.countdownSec);
const MAX_TICKS_PER_FRAME = 6;
/** Metres walked between footsteps. */
const STRIDE = 2.1;

interface Cue {
  at: number;
  sound: string;
  gain: number;
}

export interface GameHooks {
  /** The player chose to leave the match. */
  leave(): void;
  openSettings(): void;
}

export class Game {
  readonly map: BuiltMap;
  readonly hud: Hud;
  readonly input = new Input();

  private readonly session: NetSession;
  private readonly world: PhysicsWorld;
  private readonly characters: Characters;
  private readonly effects: Effects;
  private readonly viewModel = new ViewModel();
  private readonly cmd = makeInput();
  private readonly roster: (LobbyPlayer | null)[] = [];
  private readonly me: number;
  private myTeam: Team = Team.Blue;
  private scoreLimit: number;
  private friendlyFire: boolean;

  private acc = 0;
  private last = 0;
  private tickCount = 0;
  private entered = false;
  private paused = false;
  private boardHeld = false;
  private disposed = false;

  // view
  private readonly eye = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private fov = BASE_FOV;
  private trauma = 0;
  private shakeT = 0;
  private deadFor = 0;
  private deathInfo: DeathInfo | null = null;
  private lastViewYaw = 0;

  // sound cues and footsteps
  private readonly cues: Cue[] = [];
  private strideLeft = STRIDE;
  private wasReloading = false;
  private wasCooking = false;
  private lastCount = -1;

  // aim help
  private onEnemy = false;
  private onEnemyFor = 0;
  private targetDist = 0;

  // network health
  private ping = 0;
  private lastSnapshotAt = 0;
  private lateSnapshots = 0;
  private snapshotsSeen = 0;
  private bytesInAt = 0;
  private bytesInRate = 0;
  private bytesOutRate = 0;
  private rateAt = 0;
  private lastBytesIn = 0;
  private lastBytesOut = 0;
  private connected = true;

  private readonly hudState: HudState;
  private readonly blips: Blip[] = [];
  private readonly arcPoints = new Float32Array(64 * 3);
  private readonly dir: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly hit: PlayerHit = { t: 0, zone: HitZone.Body };
  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly unsubscribe: (() => void)[] = [];

  constructor(
    private readonly gfx: Gfx,
    private readonly link: RoomLink,
    start: MatchStartMsg,
    private readonly hooks: GameHooks,
  ) {
    this.map = getMap(start.map);
    this.world = sharedPhysicsWorld(this.map);
    this.me = start.you;
    this.scoreLimit = start.settings.scoreLimit;
    this.friendlyFire = start.settings.friendlyFire;
    this.session = new NetSession(this.map, this.world, start.you);

    if (gfx.map?.id !== this.map.id) gfx.loadMap(this.map);
    gfx.drawViewLayer = true;
    gfx.dynamicResolution = true;
    this.characters = new Characters(gfx, this.world);
    this.effects = new Effects(gfx, this.world);
    this.effects.bloodEnabled = settings.current.blood;
    gfx.scene.add(this.viewModel.root);

    this.hud = new Hud(stage.el);
    this.hud.applyLayout(settings.current.hud);
    this.hud.setPrimary(settings.current.primary);
    this.hud.minimap.setMap(this.map);
    this.setRoster(start.players);
    for (let i = 0; i < 8; i++) this.blips.push({ x: 0, z: 0, yaw: 0, kind: 0 });

    this.hudState = {
      scoreBlue: 0,
      scoreRed: 0,
      timeLeft: start.settings.timeLimitSec,
      scoreLimit: this.scoreLimit,
      myTeam: this.myTeam,
      alive: false,
      health: 100,
      shielded: false,
      weapon: settings.current.primary,
      mag: 0,
      reserve: 0,
      grenades: 0,
      spread: 0.02,
      tanHalfFov: Math.tan((BASE_FOV * Math.PI) / 360),
      ads: 0,
      scoped: false,
      reload: -1,
      cook: -1,
      onEnemy: false,
      ping: 0,
      fps: 60,
      aiming: false,
      crouched: false,
      sprinting: false,
    };

    const input = this.input;
    input.attachTouch(this.hud.touch);
    // the HUD covers the canvas, so it is the HUD that takes the click that captures the mouse
    if (!isTouch || urlParams.has('desktop')) input.attachDesktop(this.hud.root);
    input.enabled = true;
    input.onPause = () => this.setPaused(!this.paused);
    input.onScoreboard = (on) => {
      this.boardHeld = on;
      if (!this.paused) this.hud.showScoreboard(on, `FIRST TO ${this.scoreLimit}`);
    };
    input.onButton = () => tg.haptic('light');
    this.hud.onResume = () => this.setPaused(false);
    this.hud.onLeave = () => this.hooks.leave();
    this.hud.onSettings = () => this.hooks.openSettings();
    this.hud.onLoadout = (id) => {
      settings.update({ primary: id });
      this.link.send(Msg.Loadout, { primary: id });
    };

    this.characters.onFootstep = (x, y, z, surface, loud) => audio.footstep(surface, x, y, z, false, loud);
    this.effects.onBounce = (x, y, z) => audio.playAt('bounce', x, y, z, { gain: 0.9, vary: 0.15 });
    this.unsubscribe.push(
      settings.onChange((s) => {
        this.effects.bloodEnabled = s.blood;
        this.hud.applyLayout(s.hud);
      }),
    );
    gfx.onQualityChanged = () => this.characters.refreshQuality();

    // start looking the way the team's spawn faces, until the first spawn event says exactly
    const spawn = (this.myTeam === Team.Blue ? this.map.spawns.blue : this.map.spawns.red)[0];
    if (spawn) {
      this.input.yaw = spawn.yaw;
      this.eye.set(spawn.x, spawn.y + BODY.eyeStand, spawn.z);
    }
    gfx.warmUp();
    audio.setMusic(false);
    audio.setAmbience(true);
    tg.setClosingConfirmation(true);
  }

  private setRoster(players: readonly LobbyPlayer[]): void {
    this.roster.length = 0;
    for (const p of players) {
      this.roster[p.id] = p;
      if (p.id === this.me) this.myTeam = p.team;
    }
    this.characters.setRoster(players, this.me);
    for (const p of players) this.hud.setTagName(p.id, p.name, p.team);
  }

  /** The server sent the roster again (somebody joined, left or was replaced by a bot). */
  updateRoster(players: readonly LobbyPlayer[]): void {
    this.setRoster(players);
  }

  /** Tells the server the map is loaded and this player can be put in the world. */
  enter(): void {
    if (this.entered) return;
    this.entered = true;
    this.link.send(Msg.Enter);
  }

  // --- messages from the room ----------------------------------------------------------------------------

  onSnapshot(bytes: Uint8Array): void {
    const now = performance.now();
    if (this.lastSnapshotAt > 0) {
      this.snapshotsSeen++;
      // a snapshot that takes more than twice its interval to arrive would have been a lost packet on UDP
      if (now - this.lastSnapshotAt > (1000 / 30) * 2.2) this.lateSnapshots++;
    }
    this.lastSnapshotAt = now;
    this.session.receive(bytes, now);
  }

  onScores(m: ScoresMsg): void {
    this.hud.setScoreRows(m.rows, this.me);
  }

  onPing(ms: number): void {
    this.ping = ms;
  }

  onNotice(text: string): void {
    this.hud.notice(text, performance.now());
  }

  setConnected(on: boolean): void {
    this.connected = on;
    if (!on) this.hud.notice('Connection lost. Reconnecting…', performance.now(), 60000);
    else this.hud.notice('Reconnected', performance.now(), 1500);
  }

  private setPaused(on: boolean): void {
    this.paused = on;
    this.input.enabled = !on;
    if (on) {
      this.input.reset(true);
      this.input.unlock();
      this.hud.showPause(true);
    } else {
      this.hud.closeOverlay();
      if (!isTouch) this.input.lock();
    }
  }

  /** Closes the pause menu, for when a settings screen opened from it is dismissed. */
  resume(): void {
    this.setPaused(false);
  }

  // --- the frame -----------------------------------------------------------------------------------------

  frame(now: number): void {
    if (this.disposed) return;
    const dt = this.last === 0 ? 0 : Math.max(0, Math.min(0.1, (now - this.last) / 1000));
    this.last = now;
    const session = this.session;
    const input = this.input;

    input.frame(dt);
    if (session.alive && !this.paused) this.aimHelp(dt);
    else {
      input.assistScale = 1;
      input.autoFire = false;
      this.onEnemy = false;
    }

    this.acc += dt * 1000;
    let n = 0;
    while (this.acc >= TICK_MS && n < MAX_TICKS_PER_FRAME) {
      this.acc -= TICK_MS;
      this.tick(now);
      n++;
    }
    // after a stall, do not try to catch up: the server has moved on
    if (this.acc > TICK_MS * 3) this.acc = 0;

    this.handleEvents(now);
    if (session.spawned) {
      session.spawned = false;
      this.onSpawn();
    }
    if (session.died) {
      session.died = false;
      this.onDeath();
    }

    this.updateView(dt, now);
    this.characters.update(dt, now, session, this.gfx.camera);
    this.effects.update(dt, this.gfx.camera);
    this.updateHud(dt, now);
    this.gfx.render(dt);
  }

  private tick(now: number): void {
    const session = this.session;
    this.input.sample(this.cmd);
    const res = session.step(this.cmd, now);
    if (res && session.alive) this.afterStep(res);
    const out = session.takeOutgoing(now);
    if (out && this.connected) this.link.sendInput(out);
    this.effects.tick();
    this.tickCount++;
    // sounds booked for a later tick (magazine in, bolt forward…)
    for (let i = this.cues.length - 1; i >= 0; i--) {
      const c = this.cues[i]!;
      if (c.at <= this.tickCount) {
        audio.play(c.sound, { gain: c.gain, vary: 0.04 });
        this.cues.splice(i, 1);
      }
    }
  }

  private cue(afterSec: number, sound: string, gain = 0.6): void {
    this.cues.push({ at: this.tickCount + Math.round(afterSec * TICK_RATE), sound, gain });
  }

  /** Everything the player's own simulated tick did that should be seen or heard at once. */
  private afterStep(res: StepResult): void {
    const s = this.session.predictor.state;
    const w = activeWeapon(s);

    if (res.fired) this.ownShot(res);
    if (res.dryFire) audio.play('dry', { gain: 0.5 });
    if (res.reloadStarted) {
      const t = w.reloadTime;
      if (w.reloadPerShell) this.cue(t * 0.6, 'shell', 0.6);
      else {
        this.cue(t * 0.14, 'mag_out', 0.6);
        this.cue(t * 0.6, 'mag_in', 0.65);
        this.cue(t * 0.84, 'bolt', 0.55);
      }
    }
    const reloading = s.reloadTicks > 0;
    if (this.wasReloading && !reloading && !res.reloadFinished) {
      // cut short by a swap, the knife or a shot: the rest of the foley must not play
      this.cues.length = 0;
    }
    if (res.reloadFinished && w.reloadPerShell) this.cue(0.05, 'pump', 0.6);
    else if (reloading && w.reloadPerShell && s.reloadTicks === secToTicks(w.reloadTime) && !res.reloadStarted)
      this.cue(w.reloadTime * 0.6, 'shell', 0.6);
    this.wasReloading = reloading;

    if (res.switched) {
      this.cues.length = 0;
      audio.play('equip', { gain: 0.45 });
    }
    if (res.jumped) audio.play('jump', { gain: 0.25 });
    if (res.landed) {
      audio.play('land', { gain: Math.min(0.7, 0.15 + res.landSpeed * 0.05) });
      this.viewModel.onLand(res.landSpeed);
      this.strideLeft = STRIDE;
    }
    if (res.meleeStarted) audio.play('knife', { gain: 0.6, vary: 0.08 });
    const cooking = s.cookTicks > 0;
    if (cooking && !this.wasCooking) audio.play('pin', { gain: 0.6 });
    this.wasCooking = cooking;
    if (res.grenadeThrown) {
      audio.play('throw', { gain: 0.5 });
      tg.haptic('light');
    }

    // footsteps, by distance covered on the ground
    if (s.grounded) {
      const speed = Math.sqrt(s.vx * s.vx + s.vz * s.vz);
      if (speed > 1.4) {
        this.strideLeft -= speed / TICK_RATE;
        if (this.strideLeft <= 0) {
          this.strideLeft += s.sprinting ? STRIDE * 1.15 : STRIDE;
          const surface = this.world.raycast(s.x, s.y + 0.4, s.z, 0, -1, 0, 1.2) ? this.world.hit.surface : Surface.Concrete;
          audio.footstep(surface, s.x, s.y, s.z, true, s.crouched ? 0.4 : s.sprinting ? 1 : 0.75);
        }
      }
    }
  }

  /** Draws the player's own shot immediately, from the same numbers the server will use. */
  private ownShot(res: StepResult): void {
    const s = this.session.predictor.state;
    const w = WEAPONS[res.weapon]!;
    const gfx = this.gfx;
    audio.ownShot(res.weapon);
    this.viewModel.onFire();
    this.trauma = Math.min(1, this.trauma + (w.pellets > 1 || w.scoped ? 0.2 : 0.055));
    if (w.kind === 'sniper') this.cue(0.35, 'bolt', 0.5);
    else if (w.kind === 'shotgun') this.cue(0.22, 'pump', 0.55);
    if (res.weapon === WeaponId.Longbow || res.weapon === WeaponId.Breacher) tg.haptic('medium');

    const ex = s.x;
    const ey = s.y + eyeHeight(s.crouchTicks);
    const ez = s.z;
    const muzzle = this.viewModel.muzzleWorld(gfx.camera, gfx.viewCamera, this.v1);
    if (!this.viewModel.scoped) this.effects.flashLight(muzzle.x, muzzle.y, muzzle.z, 14, 0.06, 12);
    const dir = this.dir;
    for (let i = 0; i < w.pellets; i++) {
      shotDirection(res.aimYaw, res.aimPitch, res.spread, w.pelletSpread, res.shotSeq, i, dir);
      let dist = w.range;
      let surface: number = Surface.None;
      let nx = 0;
      let ny = 1;
      let nz = 0;
      if (this.world.raycast(ex, ey, ez, dir.x, dir.y, dir.z, w.range)) {
        const h = this.world.hit;
        dist = h.t;
        surface = h.surface;
        nx = h.nx;
        ny = h.ny;
        nz = h.nz;
      }
      // stop the tracer at a player it visibly passes through; the server decides the real hit
      let struck = false;
      for (const c of this.characters.list) {
        if (!c.present || !c.alive || c.slot === this.me) continue;
        if (c.team === this.myTeam && !this.friendlyFire) continue;
        if (rayVsPlayer(ex, ey, ez, dir.x, dir.y, dir.z, c.x, c.y, c.z, c.height, dist, this.hit)) {
          dist = this.hit.t;
          struck = true;
        }
      }
      const tx = ex + dir.x * dist;
      const ty = ey + dir.y * dist;
      const tz = ez + dir.z * dist;
      this.effects.tracer(muzzle.x, muzzle.y, muzzle.z, tx, ty, tz);
      if (!struck && surface !== Surface.None) {
        this.effects.impact(tx, ty, tz, nx, ny, nz, surface);
        if (i === 0) audio.impact(surface, tx, ty, tz);
      }
    }
    if (gfx.preset.shells && !this.viewModel.scoped && w.kind !== 'shotgun' && w.kind !== 'sniper') {
      const e = this.viewModel.ejectWorld(gfx.camera, this.v2);
      const cam = gfx.camera;
      this.forward.set(1, 0.6, 0.15).applyQuaternion(cam.quaternion);
      this.effects.shell(e.x, e.y, e.z, this.forward.x * 2.2 + s.vx, this.forward.y * 2.2 + 1, this.forward.z * 2.2 + s.vz, s.y);
    }
  }

  // --- what the server reports ---------------------------------------------------------------------------

  private name(slot: number): string {
    return this.roster[slot]?.name ?? 'Player';
  }

  private team(slot: number): Team {
    return this.roster[slot]?.team ?? Team.Blue;
  }

  private handleEvents(now: number): void {
    const ev = this.session.events;
    for (let i = 0; i < ev.count; i++) this.handleEvent(ev.items[i]!, now);
    ev.clear();
  }

  private handleEvent(e: NetEvent, now: number): void {
    const me = this.me;
    const fx = this.effects;
    switch (e.type) {
      case Ev.Shot: {
        const c = this.characters.get(e.a);
        if (!c || !c.present) break;
        c.firedAt = now;
        const m = c.mesh.visible ? c.muzzle(this.v1) : this.v1.set(c.x, c.y + 1.4, c.z);
        audio.shotAt(e.b, m.x, m.y, m.z);
        fx.muzzleFlash(m.x, m.y, m.z, e.b === WeaponId.Longbow || e.b === WeaponId.Breacher ? 0.9 : 0.6);
        const cam = this.gfx.camera.position;
        for (let p = 0; p < e.n; p++) {
          const tx = e.pts[p * 3]!;
          const ty = e.pts[p * 3 + 1]!;
          const tz = e.pts[p * 3 + 2]!;
          fx.tracer(m.x, m.y, m.z, tx, ty, tz);
          let dx = tx - m.x;
          let dy = ty - m.y;
          let dz = tz - m.z;
          const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
          dx /= len;
          dy /= len;
          dz /= len;
          const surf = e.surf[p]!;
          if (surf === Surface.Flesh) fx.blood(tx, ty, tz, dx, dy, dz);
          else if (surf !== Surface.None) {
            // the event carries where it landed, not which way the surface faces: ask the map
            let nx = -dx;
            let ny = -dy;
            let nz = -dz;
            if (this.world.raycast(m.x, m.y, m.z, dx, dy, dz, len + 0.3) && Math.abs(this.world.hit.t - len) < 0.6) {
              nx = this.world.hit.nx;
              ny = this.world.hit.ny;
              nz = this.world.hit.nz;
            }
            fx.impact(tx, ty, tz, nx, ny, nz, surf);
            if (p === 0) audio.impact(surf, tx, ty, tz);
          }
          // a near miss cracks past the ear
          if (p === 0 && c.team !== this.myTeam && this.session.alive) {
            const along = (cam.x - m.x) * dx + (cam.y - m.y) * dy + (cam.z - m.z) * dz;
            if (along > 3 && along < len) {
              const px = m.x + dx * along - cam.x;
              const py = m.y + dy * along - cam.y;
              const pz = m.z + dz * along - cam.z;
              if (px * px + py * py + pz * pz < 2.2) audio.playAt('whiz', cam.x + px, cam.y + py, cam.z + pz, { gain: 0.9, vary: 0.2 });
            }
          }
        }
        break;
      }
      case Ev.Hit: {
        const zone = e.d & 0x7f;
        const killed = (e.d & HIT_KILLED) !== 0;
        if (e.a === me && e.b !== me) {
          const head = zone === HitZone.Head;
          this.hud.hitMarker(killed ? 'kill' : head ? 'head' : 'hit');
          audio.play(head ? 'headshot' : 'hit', { gain: head ? 0.55 : 0.5, vary: 0.05 });
          tg.haptic('light');
          const v = this.characters.get(e.b);
          if (v && v.present) {
            v.flash();
            const hy = v.y + (head ? v.height - 0.17 : v.height * 0.68);
            const cam = this.gfx.camera.position;
            this.v1.set(cam.x - v.x, 0, cam.z - v.z).normalize();
            fx.blood(v.x + this.v1.x * 0.25, hy, v.z + this.v1.z * 0.25, this.v1.x, 0.3, this.v1.z);
          }
        }
        if (e.b === me) {
          const cam = this.gfx.camera.position;
          const toward = yawTo(cam.x, cam.z, e.x, e.z);
          // clockwise from straight ahead, as the HUD draws it
          const rel = e.a === me ? 0 : -angleDiff(this.lastViewYaw, toward);
          this.hud.damageFrom(rel, Math.min(1, e.c / 60));
          audio.play('hurt', { gain: 0.55, vary: 0.08 });
          tg.haptic('medium');
          this.trauma = Math.min(1, this.trauma + 0.18 + e.c / 250);
        }
        break;
      }
      case Ev.Kill: {
        const headshot = (e.d & KILL_HEADSHOT) !== 0;
        const hasKiller = e.a !== NO_PLAYER && e.a !== e.b;
        const mine = e.a === me && hasKiller ? 'killer' : e.b === me ? 'victim' : null;
        this.hud.addFeed(hasKiller ? this.name(e.a) : '', hasKiller ? this.team(e.a) : null, this.name(e.b), this.team(e.b), e.c, headshot, mine, now);
        if (e.a === me && hasKiller) {
          const pts = SCORE.kill + (headshot ? SCORE.headshotBonus : 0);
          this.hud.killBanner(pts, 'ENEMY KILLED', headshot);
          audio.play('kill', { gain: 0.6 });
          tg.haptic('heavy');
        } else if (e.f === me && e.b !== me) {
          this.hud.killBanner(SCORE.assist, 'ASSIST', false);
        }
        if (e.b === me) {
          this.deathInfo = {
            killer: hasKiller ? this.name(e.a) : '',
            weapon: hasKiller ? (WEAPON_NAMES[e.c] ?? 'a weapon') : e.c === WeaponId.Grenade ? 'Your own grenade' : 'Out of bounds',
            distance: e.e,
            self: !hasKiller,
          };
        }
        break;
      }
      case Ev.GrenadeThrow:
        fx.grenadeThrown(e.a, e.b, e.x, e.y, e.z, e.vx, e.vy, e.vz, e.c);
        if (e.b !== me) audio.playAt('throw', e.x, e.y, e.z, { gain: 0.8 });
        break;
      case Ev.Explosion: {
        fx.explosion(e.a, e.x, e.y, e.z);
        audio.playAt('explosion', e.x, e.y, e.z, { gain: 3 });
        const cam = this.gfx.camera.position;
        const d = Math.sqrt((cam.x - e.x) ** 2 + (cam.y - e.y) ** 2 + (cam.z - e.z) ** 2);
        const k = Math.max(0, 1 - d / 22);
        this.trauma = Math.min(1, this.trauma + k * 0.95);
        if (k > 0.35) tg.haptic('heavy');
        break;
      }
      case Ev.Spawn:
        if (e.a === me) {
          this.input.yaw = dequantizeYaw(e.c);
          this.input.pitch = 0;
        }
        break;
      case Ev.Melee: {
        if (e.a === me) {
          if (e.b) audio.play('knife_hit', { gain: 0.7 });
        } else {
          const c = this.characters.get(e.a);
          if (c && c.present) {
            audio.playAt('knife', c.x, c.y + 1.2, c.z, { gain: 1 });
            if (e.b) audio.playAt('knife_hit', c.x, c.y + 1.2, c.z, { gain: 1.2 });
          }
        }
        break;
      }
      case Ev.Reload: {
        const c = this.characters.get(e.a);
        if (e.a !== me && c && c.present) audio.playAt('mag_out', c.x, c.y + 1.2, c.z, { gain: 1 });
        break;
      }
      default:
        break;
    }
  }

  private onSpawn(): void {
    this.deathInfo = null;
    this.deadFor = 0;
    this.hud.showDeath(null, settings.current.primary);
    this.input.reset();
    this.cues.length = 0;
    this.strideLeft = STRIDE;
    if (this.session.header.phase === MatchPhase.Playing) audio.play('spawn', { gain: 0.4 });
  }

  private onDeath(): void {
    this.deadFor = 0;
    this.input.reset(true);
    this.viewModel.hide();
    this.effects.hideArc();
    this.cues.length = 0;
    tg.haptic('error');
    const info = this.deathInfo ?? { killer: '', weapon: 'Out of bounds', distance: 0, self: true };
    this.hud.showDeath(info, settings.current.primary);
  }

  // --- aim help ------------------------------------------------------------------------------------------

  /**
   * Touch aim help: the view turns more slowly while the crosshair is near an enemy in plain sight, and
   * drifts gently toward them while the player is already steering. It never acts through walls and
   * never on a mouse.
   */
  private aimHelp(dt: number): void {
    const input = this.input;
    const s = this.session.predictor.state;
    const w = activeWeapon(s);
    const cam = this.gfx.camera;
    const ex = cam.position.x;
    const ey = cam.position.y;
    const ez = cam.position.z;
    const yaw = input.yaw + s.recoilYaw;
    const pitch = input.pitch + s.recoilPitch;
    const cp = Math.cos(pitch);
    const fx = -Math.sin(yaw) * cp;
    const fy = Math.sin(pitch);
    const fz = -Math.cos(yaw) * cp;

    let wall = w.range;
    if (this.world.raycast(ex, ey, ez, fx, fy, fz, w.range)) wall = this.world.hit.t;
    let on = false;
    let onDist = 0;
    let best = -1;
    let bestAngle = 1;
    let bx = 0;
    let by = 0;
    let bz = 0;
    for (const c of this.characters.list) {
      if (!c.present || !c.alive || c.slot === this.me || c.team === this.myTeam || !c.inSight) continue;
      if (rayVsPlayer(ex, ey, ez, fx, fy, fz, c.x, c.y, c.z, c.height, wall, this.hit)) {
        on = true;
        onDist = this.hit.t;
      }
      const tx = c.x - ex;
      const ty = c.y + c.height * 0.72 - ey;
      const tz = c.z - ez;
      const d = Math.sqrt(tx * tx + ty * ty + tz * tz);
      if (d < 0.5 || d > 70) continue;
      const cos = (tx * fx + ty * fy + tz * fz) / d;
      const angle = Math.acos(Math.max(-1, Math.min(1, cos)));
      if (angle < bestAngle) {
        bestAngle = angle;
        best = c.slot;
        bx = c.x;
        by = c.y + c.height * 0.72;
        bz = c.z;
        this.targetDist = d;
      }
    }
    this.onEnemy = on;
    this.onEnemyFor = on ? this.onEnemyFor + dt : 0;

    const level = isTouch ? settings.current.aimHelp : 0;
    const strength = level === 2 ? 1 : level === 1 ? 0.5 : 0;
    // the cone is wider up close, where a body fills more of the view
    const cone = 0.085 + Math.min(0.1, 0.9 / Math.max(3, this.targetDist));
    if (strength > 0 && best >= 0 && bestAngle < cone) {
      const near = 1 - bestAngle / cone;
      input.assistScale = 1 - 0.5 * strength * near;
      if (input.active && bestAngle > 0.004) {
        const wantYaw = yawTo(ex, ez, bx, bz);
        const wantPitch = pitchTo(ex, ey, ez, bx, by, bz);
        const dyaw = angleDiff(yaw, wantYaw);
        const dpitch = wantPitch - pitch;
        const step = Math.min(1, (1.1 * strength * near * dt) / bestAngle);
        input.turn(dyaw * step, dpitch * step * 0.6);
      }
    } else {
      input.assistScale = 1;
    }

    // auto-fire waits a moment on target, and holds off when the shot would be wasted
    let auto = false;
    if (isTouch && settings.current.autoFire && on && s.reloadTicks === 0 && s.switchTicks === 0) {
      const reach = w.scoped ? 90 : Math.max(22, w.falloffEnd * 1.4);
      const settle = w.scoped ? 0.28 : 0.1;
      const ready = !w.scoped || adsFraction(s) >= 1;
      auto = ready && onDist <= reach && this.onEnemyFor >= settle;
    }
    input.autoFire = auto;
  }

  // --- camera --------------------------------------------------------------------------------------------

  private updateView(dt: number, now: number): void {
    const session = this.session;
    const p = session.predictor;
    const s = p.state;
    const input = this.input;
    const cam = this.gfx.camera;
    const alpha = Math.min(1, this.acc / TICK_MS);
    let yaw = input.yaw;
    let pitch = input.pitch;
    let roll = 0;
    let zoom = 1;

    if (session.alive) {
      p.decayError(dt);
      const prev = p.prev;
      const x = prev.x + (s.x - prev.x) * alpha + p.errX;
      const y = prev.y + (s.y - prev.y) * alpha + p.errY;
      const z = prev.z + (s.z - prev.z) * alpha + p.errZ;
      const eye = eyeHeight(prev.crouchTicks + (s.crouchTicks - prev.crouchTicks) * alpha);
      this.eye.set(x, y + eye, z);
      yaw += prev.recoilYaw + (s.recoilYaw - prev.recoilYaw) * alpha;
      pitch += prev.recoilPitch + (s.recoilPitch - prev.recoilPitch) * alpha;
      const w = activeWeapon(s);
      const a = adsFraction(s);
      const ease = a * a * (3 - 2 * a);
      zoom = 1 + (w.adsZoom - 1) * ease;
      this.viewModel.update(dt, cam, s, input.yawRate, input.pitchRate);
    } else if (session.ready) {
      // fallen: the view sinks to the ground and tips over
      this.deadFor += dt;
      const k = Math.min(1, this.deadFor / 0.5);
      const fall = k * k * (3 - 2 * k);
      const ground = this.world.raycast(this.eye.x, this.eye.y + 0.2, this.eye.z, 0, -1, 0, 4) ? this.eye.y + 0.2 - this.world.hit.t : this.eye.y - 1.5;
      const target = ground + 0.45;
      if (this.eye.y > target) this.eye.y = Math.max(target, this.eye.y - dt * 3.2);
      roll = 0.35 * fall;
      this.viewModel.hide();
    }

    // shake: random, but smooth, and stronger the fresher the cause
    this.trauma = Math.max(0, this.trauma - dt * 1.9);
    this.shakeT += dt * 38;
    const shake = this.trauma * this.trauma;
    const sx = (Math.sin(this.shakeT * 1.31) + Math.sin(this.shakeT * 2.17)) * 0.5 * shake;
    const sy = (Math.sin(this.shakeT * 1.73 + 2) + Math.sin(this.shakeT * 2.63 + 1)) * 0.5 * shake;

    const sprinting = session.alive && s.sprinting ? 1 : 0;
    const base = BASE_FOV + 4 * sprinting;
    const target = (2 * Math.atan(Math.tan((base * Math.PI) / 360) / zoom) * 180) / Math.PI;
    this.fov += (target - this.fov) * Math.min(1, dt * 22);
    this.gfx.setFov(this.fov);
    input.zoomScale = Math.tan((this.fov * Math.PI) / 360) / Math.tan((BASE_FOV * Math.PI) / 360);

    cam.position.copy(this.eye);
    cam.rotation.set(pitch + sy * 0.035, yaw + sx * 0.035, roll + sx * 0.03, 'YXZ');
    cam.updateMatrixWorld();
    this.hud.turnArcs(angleDiff(this.lastViewYaw, yaw));
    this.lastViewYaw = yaw;

    cam.getWorldDirection(this.forward);
    audio.setListener(this.eye.x, this.eye.y, this.eye.z, this.forward.x, this.forward.y, this.forward.z);

    // the arc a cooked grenade would follow
    if (session.alive && s.cookTicks > 0) {
      const n = previewGrenade(this.world, this.eye.x, this.eye.y, this.eye.z, yaw, pitch, s.vx, s.vz, Math.max(1, FUSE_TICKS - s.cookTicks), this.arcPoints, 2);
      this.effects.showArc(this.arcPoints, n);
    } else {
      this.effects.hideArc();
    }
    void now;
  }

  // --- HUD -----------------------------------------------------------------------------------------------

  private updateHud(dt: number, now: number): void {
    const session = this.session;
    const h = session.header;
    const s = session.predictor.state;
    const hs = this.hudState;
    const cam = this.gfx.camera;
    const alive = session.alive;
    const w = activeWeapon(s);

    hs.scoreBlue = h.scoreBlue;
    hs.scoreRed = h.scoreRed;
    hs.timeLeft = h.timeLeft;
    hs.scoreLimit = this.scoreLimit;
    hs.myTeam = this.myTeam;
    hs.alive = alive;
    hs.health = alive ? h.ownHealth : 0;
    hs.shielded = alive && h.ownProtected;
    hs.weapon = alive ? activeWeaponId(s) : settings.current.primary;
    hs.mag = alive ? (s.slot === 0 ? s.mag0 : s.mag1) : 0;
    hs.reserve = alive ? (s.slot === 0 ? s.reserve0 : s.reserve1) : 0;
    hs.grenades = alive ? s.grenades : 0;
    hs.spread = alive ? currentSpread(s, w) : 0.02;
    hs.tanHalfFov = Math.tan((this.fov * Math.PI) / 360);
    hs.ads = alive ? adsFraction(s) : 0;
    hs.scoped = alive && this.viewModel.scoped;
    hs.reload = alive && s.reloadTicks > 0 ? 1 - s.reloadTicks / secToTicks(w.reloadTime) : -1;
    hs.cook = alive && s.cookTicks > 0 ? s.cookTicks / FUSE_TICKS : -1;
    hs.onEnemy = this.onEnemy;
    hs.ping = this.ping;
    hs.fps = this.gfx.stats.fps;
    hs.aiming = this.input.aiming;
    hs.crouched = this.input.crouching;
    hs.sprinting = alive && s.sprinting;
    this.hud.update(hs, dt, now);

    // countdown
    if (session.ready && h.phase === MatchPhase.Countdown) {
      const left = Math.ceil((COUNTDOWN_TICKS - h.tick) / TICK_RATE);
      const n = Math.max(1, Math.min(MATCH.countdownSec, left));
      this.hud.setCountdown(String(n));
      if (n !== this.lastCount) {
        this.lastCount = n;
        audio.play('count', { gain: 0.5 });
      }
    } else if (this.lastCount > 0) {
      this.lastCount = 0;
      this.hud.setCountdown('GO');
      audio.play('go', { gain: 0.55 });
      setTimeout(() => this.hud.setCountdown(null), 800);
    } else if (!session.ready) {
      this.hud.setCountdown(null);
    }

    if (!alive && h.ownPresent && h.phase !== MatchPhase.Ended) this.hud.setRespawn(h.ownRespawnTicks / TICK_RATE);

    // name tags and the minimap
    let blips = 0;
    const camPos = cam.position;
    for (const c of this.characters.list) {
      if (c.slot === this.me) continue;
      const mate = c.team === this.myTeam;
      let visible = c.present && c.alive && (mate ? c.dist < 70 : c.inSight && c.dist < 32);
      if (visible) {
        this.v1.set(c.x, c.y + c.height + 0.28, c.z).project(cam);
        if (this.v1.z > 1 || Math.abs(this.v1.x) > 1.05 || Math.abs(this.v1.y) > 1.05) visible = false;
        else this.hud.placeTag(c.slot, true, (this.v1.x * 0.5 + 0.5) * stage.width, (0.5 - this.v1.y * 0.5) * stage.height);
      }
      if (!visible) this.hud.placeTag(c.slot, false, 0, 0);
      if (c.present && c.alive && (mate || now - c.firedAt < 2000)) {
        const b = this.blips[blips++]!;
        b.x = c.x;
        b.z = c.z;
        b.yaw = c.yaw;
        b.kind = mate ? 0 : 1;
      }
    }
    this.hud.placeTag(this.me, false, 0, 0);
    this.hud.minimap.draw(camPos.x, camPos.z, this.lastViewYaw, this.blips, blips);

    // traffic, once a second
    if (now - this.rateAt > 1000) {
      const span = (now - this.rateAt) / 1000;
      this.bytesInRate = (session.bytesIn - this.lastBytesIn) / span;
      this.bytesOutRate = (session.bytesOut - this.lastBytesOut) / span;
      this.lastBytesIn = session.bytesIn;
      this.lastBytesOut = session.bytesOut;
      this.rateAt = now;
      this.bytesInAt = now;
    }
    if (settings.current.showFps || urlParams.has('debug')) {
      const g = this.gfx.stats;
      const late = this.snapshotsSeen > 0 ? (this.lateSnapshots / this.snapshotsSeen) * 100 : 0;
      const p = session.predictor;
      this.hud.setDebug(
        `${g.fps.toFixed(0)} fps  ${g.frameMs.toFixed(1)} ms  ${this.gfx.quality} x${g.resScale.toFixed(2)}\n` +
          `${g.drawCalls} calls  ${(g.triangles / 1000).toFixed(1)}k tris\n` +
          `ping ${this.ping.toFixed(0)} ms  late ${late.toFixed(1)}%\n` +
          `tick ${h.tick}  fixes ${p.corrections}  snaps ${p.snaps}\n` +
          `in ${(this.bytesInRate / 1024).toFixed(1)}  out ${(this.bytesOutRate / 1024).toFixed(1)} KB/s`,
      );
    } else {
      this.hud.setDebug(null);
    }
    void this.bytesInAt;
  }

  /** True once the match on the server has ended (the results arrive separately). */
  get ended(): boolean {
    return this.session.header.phase === MatchPhase.Ended;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const u of this.unsubscribe) u();
    this.input.dispose();
    this.hud.dispose();
    this.characters.dispose();
    this.effects.dispose();
    this.gfx.scene.remove(this.viewModel.root);
    this.gfx.onQualityChanged = null;
    this.gfx.drawViewLayer = false;
    this.gfx.setFov(BASE_FOV);
    audio.setAmbience(false);
    tg.setClosingConfirmation(false);
  }
}
