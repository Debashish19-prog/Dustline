/**
 * The authoritative match. One instance per running match; nothing in here knows about sockets, so the
 * same class is driven by the Colyseus room, the unit tests and the load test.
 *
 * Clients send button and stick state, never outcomes. Movement, fire rate, ammunition, reload timing and
 * every hit are decided here, by running the shared simulation on the inputs each player sent.
 */
import {
  BODY,
  Btn,
  DT,
  EntFlag,
  Ev,
  EventBuffer,
  FrameRing,
  GRENADE,
  GrenadeState,
  HEALTH,
  HIT_KILLED,
  HitZone,
  KILL_HEADSHOT,
  KNIFE,
  LAG_COMP_MAX_TICKS,
  MATCH,
  MAX_PLAYERS,
  MatchPhase,
  NET,
  NO_PLAYER,
  PlayerState,
  PositionHistory,
  Rng,
  SCORE,
  StepResult,
  Surface,
  TICK_RATE,
  Team,
  WEAPONS,
  WeaponId,
  activeWeaponId,
  assistsFor,
  bodyHeight,
  bulletDamage,
  checkMatchEnd,
  copyInput,
  dequantizePitch,
  dequantizeYaw,
  eyeHeight,
  grenadeDamage,
  isPrimary,
  killPoints,
  launchGrenade,
  makeInput,
  quantizeYaw,
  rayVsPlayer,
  secToTicks,
  shotDirection,
  snapPos,
  snapVel,
  stepGrenade,
  stepPlayer,
  viewDir,
  type BotDifficulty,
  type BuiltMap,
  type EntityFrame,
  type InputCmd,
  type InputMessage,
  type PhysicsWorld,
  type PlayerHit,
  type RoomSettings,
  type ScoreRow,
  type SnapshotHeader,
  type SpawnPoint,
} from '@dustline/shared';
import { BotBrain, makeBotSeen, type BotSense, type NavGraph } from '@dustline/shared/bots';

export const WEAPON_WORLD = 255;

const RESPAWN_TICKS = secToTicks(HEALTH.respawnTime);
const PROTECT_TICKS = secToTicks(HEALTH.spawnProtection);
const REGEN_DELAY_TICKS = secToTicks(HEALTH.regenDelay);
const COUNTDOWN_TICKS = secToTicks(MATCH.countdownSec);
const MAX_GRENADES = 16;

export interface SimPlayerInit {
  slot: number;
  name: string;
  team: Team;
  isBot: boolean;
  difficulty?: BotDifficulty;
  primary: WeaponId;
  level: number;
  /** False for a human whose client is still loading; they enter with setInWorld. Default true. */
  inWorld?: boolean;
}

export class SimPlayer {
  readonly state = new PlayerState();
  readonly history = new PositionHistory(96);
  /** Damage each other slot has dealt to this player during the current life. */
  readonly damageFrom = new Float32Array(MAX_PLAYERS);
  readonly result = new StepResult();
  readonly lastCmd = makeInput();
  readonly queue: InputCmd[] = [];
  qHead = 0;
  qLen = 0;
  lastQueuedSeq = 0;

  /** False while disconnected: the character is out of the world but the slot and score are kept. */
  inWorld = true;
  alive = false;
  health = 0;
  respawnAt = 0;
  protectedUntil = 0;
  lastDamageTick = -1_000_000;
  yawQ = 0;
  pitchQ = 32768;
  /** Last input sequence number consumed. */
  ackSeq = 0;
  /** Inputs this player may still have simulated; refills by one per tick. */
  allowance: number = NET.inputBurstTicks;
  /** Server tick the client was drawing other players at, from its latest input message. */
  interpTick = 0;
  /** Newest snapshot tick the client has confirmed, for delta baselines. */
  ackTick = 0;

  kills = 0;
  deaths = 0;
  assists = 0;
  score = 0;
  headshots = 0;
  ping = 0;
  nextPrimary: WeaponId;

  brain: BotBrain | null = null;
  sense: BotSense | null = null;
  botSeq = 0;

  constructor(
    readonly slot: number,
    public name: string,
    public team: Team,
    readonly isBot: boolean,
    public level: number,
    primary: WeaponId,
    readonly difficulty: BotDifficulty | undefined,
  ) {
    this.nextPrimary = primary;
    for (let i = 0; i < NET.maxInputQueue; i++) this.queue.push(makeInput());
  }
}

export interface KillInfo {
  killer: number;
  victim: number;
  weapon: number;
  headshot: boolean;
  distance: number;
}

export class MatchSim {
  tick = 0;
  phase: MatchPhase = MatchPhase.Countdown;
  scoreBlue = 0;
  scoreRed = 0;
  winner: Team | null = null;
  /** Tick the clock started on. */
  startTick = 0;
  endTick = 0;
  readonly players: (SimPlayer | null)[] = new Array<SimPlayer | null>(MAX_PLAYERS).fill(null);
  /** Events since the last snapshot was sent. The owner clears it after sending. */
  readonly events = new EventBuffer();
  readonly frames = new FrameRing(NET.snapshotHistory);
  onKill: ((info: KillInfo) => void) | null = null;
  onEnd: ((winner: Team | null) => void) | null = null;
  /** CPU time spent in the most recent step, in milliseconds. */
  lastStepMs = 0;

  private readonly grenades: GrenadeState[] = [];
  private nextGrenadeId = 0;
  private readonly rng: Rng;
  private readonly timeLimitTicks: number;

  // scratch, reused every tick
  private readonly dir = { x: 0, y: 0, z: 0 };
  private readonly past = { x: 0, y: 0, z: 0, height: 0 };
  private readonly hit: PlayerHit = { t: 0, zone: HitZone.Body };
  private readonly accDmg = new Float32Array(MAX_PLAYERS);
  private readonly accZone = new Uint8Array(MAX_PLAYERS);
  private readonly accHead = new Uint8Array(MAX_PLAYERS);
  private readonly accDist = new Float32Array(MAX_PLAYERS);
  private readonly frozenCmd = makeInput();
  private readonly botCmd = makeInput();

  constructor(
    readonly map: BuiltMap,
    readonly world: PhysicsWorld,
    readonly nav: NavGraph | null,
    readonly settings: RoomSettings,
    seed: number,
  ) {
    this.rng = new Rng(seed);
    this.timeLimitTicks = settings.timeLimitSec * TICK_RATE;
    this.endTick = COUNTDOWN_TICKS + this.timeLimitTicks;
    for (let i = 0; i < MAX_GRENADES; i++) this.grenades.push(new GrenadeState());
  }

  // --- roster ----------------------------------------------------------------------------------------

  addPlayer(init: SimPlayerInit): SimPlayer {
    const p = new SimPlayer(
      init.slot,
      init.name,
      init.team,
      init.isBot,
      init.level,
      init.primary,
      init.difficulty,
    );
    if (init.isBot) {
      if (!this.nav) throw new Error('Bots need a navmesh');
      p.brain = new BotBrain(
        this.world,
        this.nav,
        this.map,
        init.difficulty ?? 'normal',
        this.rng.int(1 << 30) + init.slot,
      );
      p.sense = {
        tick: 0,
        slot: init.slot,
        team: init.team,
        alive: false,
        health: 0,
        state: p.state,
        others: Array.from({ length: MAX_PLAYERS }, makeBotSeen),
      };
    }
    this.players[init.slot] = p;
    p.inWorld = init.inWorld ?? true;
    // first spawn happens at once at match start, and after a short beat for late joiners
    p.respawnAt = this.phase === MatchPhase.Countdown ? 0 : this.tick + secToTicks(1);
    return p;
  }

  removePlayer(slot: number): void {
    this.players[slot] = null;
  }

  /** Takes a disconnected player's character out of the world, or brings a returning one back. */
  setInWorld(slot: number, inWorld: boolean): void {
    const p = this.players[slot];
    if (!p || p.inWorld === inWorld) return;
    p.inWorld = inWorld;
    p.alive = false;
    p.qLen = 0;
    if (inWorld) {
      p.respawnAt = this.phase === MatchPhase.Countdown ? 0 : this.tick + secToTicks(1);
      p.allowance = NET.inputBurstTicks;
    }
  }

  /**
   * Forgets what a client had confirmed, for a client that has reloaded or reconnected and starts from
   * nothing. Its next snapshot is a full one. Input sequence numbers carry on from `ackSeq`.
   */
  resetClient(slot: number): void {
    const p = this.players[slot];
    if (!p) return;
    p.ackTick = 0;
    p.interpTick = 0;
    p.qLen = 0;
    p.lastQueuedSeq = p.ackSeq;
  }

  setLoadout(slot: number, primary: number): void {
    const p = this.players[slot];
    if (p && isPrimary(primary)) p.nextPrimary = primary as WeaponId;
  }

  // --- input -----------------------------------------------------------------------------------------

  /** Queues a decoded input message from a client. */
  pushInput(slot: number, msg: InputMessage): void {
    const p = this.players[slot];
    if (!p || p.isBot) return;
    if (msg.ackTick > p.ackTick || msg.ackTick === 0) p.ackTick = msg.ackTick;
    p.interpTick = msg.interpTick;
    for (let i = 0; i < msg.count; i++) {
      const c = msg.cmds[i]!;
      // sequence numbers only move forward; repeats and stragglers are ignored
      if (p.lastQueuedSeq !== 0 && c.seq <= p.lastQueuedSeq) continue;
      p.lastQueuedSeq = c.seq;
      if (p.qLen === p.queue.length) {
        // backed up beyond what can ever be caught up: drop the oldest
        p.qHead = (p.qHead + 1) % p.queue.length;
        p.qLen--;
      }
      copyInput(p.queue[(p.qHead + p.qLen) % p.queue.length]!, c);
      p.qLen++;
    }
  }

  // --- the tick --------------------------------------------------------------------------------------

  step(): void {
    const t0 = performance.now();
    this.tick++;
    const tick = this.tick;

    if (this.phase === MatchPhase.Countdown && tick >= COUNTDOWN_TICKS) {
      this.phase = MatchPhase.Playing;
      this.startTick = tick;
      this.endTick = tick + this.timeLimitTicks;
    }

    if (this.phase !== MatchPhase.Ended) {
      // respawns first, so a player who spawns this tick can act this tick
      for (let i = 0; i < MAX_PLAYERS; i++) {
        const p = this.players[i];
        if (p && p.inWorld && !p.alive && tick >= p.respawnAt) this.spawn(p);
      }

      for (let i = 0; i < MAX_PLAYERS; i++) {
        const p = this.players[i];
        if (!p || !p.inWorld) continue;
        if (p.brain) {
          this.thinkBot(p);
          continue;
        }
        if (p.allowance < NET.inputBurstTicks) p.allowance++;
        // one input per tick normally; a few more when a burst has piled up after a network stall
        let n = p.qLen > 2 ? Math.min(NET.maxInputsPerTick, p.qLen - 1) : p.qLen > 0 ? 1 : 0;
        if (n > p.allowance) n = p.allowance;
        for (let k = 0; k < n; k++) {
          const cmd = p.queue[p.qHead]!;
          p.qHead = (p.qHead + 1) % p.queue.length;
          p.qLen--;
          p.allowance--;
          this.simulate(p, cmd);
        }
      }

      this.stepGrenades();

      for (let i = 0; i < MAX_PLAYERS; i++) {
        const p = this.players[i];
        if (!p || !p.inWorld) continue;
        if (p.alive) {
          if (p.health < HEALTH.max && tick - p.lastDamageTick >= REGEN_DELAY_TICKS) {
            p.health += HEALTH.regenRate * DT;
            if (p.health > HEALTH.max) p.health = HEALTH.max;
          }
          if (this.outOfBounds(p.state)) this.kill(p, NO_PLAYER, WEAPON_WORLD, false, 0);
        }
        const s = p.state;
        p.history.push(tick, s.x, s.y, s.z, bodyHeight(s.crouchTicks), p.alive);
      }

      if (this.phase === MatchPhase.Playing) {
        const res = checkMatchEnd(
          this.scoreBlue,
          this.scoreRed,
          this.settings.scoreLimit,
          this.endTick - tick,
        );
        if (res.over) {
          this.phase = MatchPhase.Ended;
          this.winner = res.winner;
          this.onEnd?.(res.winner);
        }
      }
    }
    this.lastStepMs = performance.now() - t0;
  }

  /** Runs one input for a player and resolves whatever it did. */
  private simulate(p: SimPlayer, cmdIn: InputCmd): void {
    p.ackSeq = cmdIn.seq;
    p.yawQ = cmdIn.yaw;
    p.pitchQ = cmdIn.pitch;
    copyInput(p.lastCmd, cmdIn);
    if (!p.alive) return;
    let cmd = cmdIn;
    if (this.phase === MatchPhase.Countdown) {
      // look around, but no moving or shooting until the clock starts
      cmd = copyInput(this.frozenCmd, cmdIn);
      cmd.moveX = 0;
      cmd.moveZ = 0;
      cmd.buttons = cmdIn.buttons & Btn.Sidearm;
    }
    const s = p.state;
    const res = p.result;
    stepPlayer(s, cmd, this.world, res);
    if (res.fired) this.resolveShot(p, res);
    if (res.grenadeThrown) this.throwGrenade(p, cmd, res.grenadeFuse);
    if (res.meleeStarted) this.events.add(Ev.Melee).a = p.slot;
    if (res.melee) this.resolveMelee(p, cmd);
    if (res.reloadStarted) this.events.add(Ev.Reload).a = p.slot;
  }

  private thinkBot(p: SimPlayer): void {
    const sense = p.sense!;
    sense.tick = this.tick;
    sense.alive = p.alive;
    sense.health = p.health;
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const o = this.players[i];
      const seen = sense.others[i]!;
      if (!o || !o.inWorld) {
        seen.present = false;
        continue;
      }
      seen.present = true;
      seen.alive = o.alive;
      seen.team = o.team;
      seen.x = o.state.x;
      seen.y = o.state.y;
      seen.z = o.state.z;
      seen.height = bodyHeight(o.state.crouchTicks);
    }
    const cmd = this.botCmd;
    cmd.seq = ++p.botSeq;
    p.brain!.think(sense, cmd);
    this.simulate(p, cmd);
  }

  // --- combat ----------------------------------------------------------------------------------------

  /** The tick hit volumes are rewound to for this shooter: what they saw, capped at the limit. */
  private rewindTick(p: SimPlayer): number {
    const newest = this.tick - 1;
    if (p.isBot) return newest;
    const t = p.interpTick;
    if (!(t > 0) || t > newest) return newest;
    const oldest = newest - LAG_COMP_MAX_TICKS;
    return t < oldest ? oldest : t;
  }

  private resolveShot(p: SimPlayer, res: StepResult): void {
    const w = WEAPONS[res.weapon]!;
    const s = p.state;
    const ex = s.x;
    const ey = s.y + eyeHeight(s.crouchTicks);
    const ez = s.z;
    const rewind = this.rewindTick(p);
    const dir = this.dir;
    const ev = this.events.add(Ev.Shot);
    ev.a = p.slot;
    ev.b = w.id;
    ev.n = w.pellets;
    this.accDmg.fill(0);
    this.accHead.fill(0);
    const ff = this.settings.friendlyFire;

    for (let i = 0; i < w.pellets; i++) {
      shotDirection(res.aimYaw, res.aimPitch, res.spread, w.pelletSpread, res.shotSeq, i, dir);
      // line of sight: nothing behind the first solid surface can be hit
      let maxT = w.range;
      let surface: number = Surface.None;
      if (this.world.raycast(ex, ey, ez, dir.x, dir.y, dir.z, w.range)) {
        maxT = this.world.hit.t;
        surface = this.world.hit.surface;
      }
      let victim = -1;
      let zone = HitZone.Body;
      for (let j = 0; j < MAX_PLAYERS; j++) {
        const q = this.players[j];
        if (!q || q === p || !q.inWorld || !q.alive) continue;
        if (q.team === p.team && !ff) continue;
        if (!q.history.sample(rewind, this.past)) continue;
        const o = this.past;
        if (rayVsPlayer(ex, ey, ez, dir.x, dir.y, dir.z, o.x, o.y, o.z, o.height, maxT, this.hit)) {
          maxT = this.hit.t;
          victim = j;
          zone = this.hit.zone;
        }
      }
      ev.pts[i * 3] = ex + dir.x * maxT;
      ev.pts[i * 3 + 1] = ey + dir.y * maxT;
      ev.pts[i * 3 + 2] = ez + dir.z * maxT;
      ev.surf[i] = victim >= 0 ? Surface.Flesh : surface;
      if (victim >= 0) {
        this.accDmg[victim]! += bulletDamage(w, maxT, zone);
        this.accDist[victim] = maxT;
        if (zone === HitZone.Head) this.accHead[victim] = 1;
        // report the most telling zone for multi-pellet hits
        if (this.accZone[victim] !== HitZone.Head || this.accDmg[victim] === 0) this.accZone[victim] = zone;
        if (zone === HitZone.Head) this.accZone[victim] = HitZone.Head;
      }
    }
    // firing gives up spawn protection
    if (this.tick < p.protectedUntil) p.protectedUntil = 0;
    for (let j = 0; j < MAX_PLAYERS; j++) {
      if (this.accDmg[j]! > 0)
        this.damage(
          this.players[j]!,
          p.slot,
          this.accDmg[j]!,
          w.id,
          this.accHead[j] === 1,
          this.accZone[j]!,
          this.accDist[j]!,
        );
    }
  }

  private resolveMelee(p: SimPlayer, cmd: InputCmd): void {
    const s = p.state;
    const ex = s.x;
    const ey = s.y + eyeHeight(s.crouchTicks);
    const ez = s.z;
    const dir = viewDir(dequantizeYaw(cmd.yaw), dequantizePitch(cmd.pitch), this.dir);
    const rewind = this.rewindTick(p);
    const cosCone = Math.cos(KNIFE.cone);
    let best: SimPlayer | null = null;
    let bestDist = KNIFE.reach + BODY.radius;
    for (let j = 0; j < MAX_PLAYERS; j++) {
      const q = this.players[j];
      if (!q || q === p || !q.inWorld || !q.alive) continue;
      if (q.team === p.team && !this.settings.friendlyFire) continue;
      if (!q.history.sample(rewind, this.past)) continue;
      const o = this.past;
      const dx = o.x - ex;
      const dy = o.y + o.height * 0.6 - ey;
      const dz = o.z - ez;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist > bestDist) continue;
      // inside the swing arc, or simply on top of us
      if (dist > 0.6 && (dx * dir.x + dy * dir.y + dz * dir.z) / dist < cosCone) continue;
      if (!this.world.lineOfSight(ex, ey, ez, o.x, o.y + o.height * 0.6, o.z)) continue;
      best = q;
      bestDist = dist;
    }
    if (this.tick < p.protectedUntil) p.protectedUntil = 0;
    if (best) this.damage(best, p.slot, KNIFE.damage, WeaponId.Knife, false, HitZone.Body, bestDist);
  }

  private throwGrenade(p: SimPlayer, cmd: InputCmd, fuse: number): void {
    let g: GrenadeState | null = null;
    for (const c of this.grenades) {
      if (!c.active) {
        g = c;
        break;
      }
    }
    if (!g) return;
    const s = p.state;
    const b = this.map.bounds;
    launchGrenade(
      g,
      s.x,
      s.y + eyeHeight(s.crouchTicks),
      s.z,
      dequantizeYaw(cmd.yaw) + s.recoilYaw,
      dequantizePitch(cmd.pitch) + s.recoilPitch,
      s.vx,
      s.vz,
      fuse,
    );
    // round to what the wire carries, so every client flies the identical arc
    g.x = snapPos(g.x, b.minX, b.maxX);
    g.y = snapPos(g.y, b.minY, b.maxY);
    g.z = snapPos(g.z, b.minZ, b.maxZ);
    g.vx = snapVel(g.vx);
    g.vy = snapVel(g.vy);
    g.vz = snapVel(g.vz);
    g.id = this.nextGrenadeId = (this.nextGrenadeId + 1) & 0xff;
    g.owner = p.slot;
    g.team = p.team;
    const ev = this.events.add(Ev.GrenadeThrow);
    ev.a = g.id;
    ev.b = p.slot;
    ev.c = fuse;
    ev.x = g.x;
    ev.y = g.y;
    ev.z = g.z;
    ev.vx = g.vx;
    ev.vy = g.vy;
    ev.vz = g.vz;
    if (this.tick < p.protectedUntil) p.protectedUntil = 0;
  }

  private stepGrenades(): void {
    for (const g of this.grenades) {
      if (!g.active) continue;
      if (!stepGrenade(g, this.world)) continue;
      g.active = false;
      const ev = this.events.add(Ev.Explosion);
      ev.a = g.id;
      ev.b = g.owner;
      ev.x = g.x;
      ev.y = g.y;
      ev.z = g.z;
      const oy = g.y + 0.15;
      for (let j = 0; j < MAX_PLAYERS; j++) {
        const q = this.players[j];
        if (!q || !q.inWorld || !q.alive) continue;
        // your own grenade always hurts you; a teammate's only with friendly fire on
        if (q.team === g.team && q.slot !== g.owner && !this.settings.friendlyFire) continue;
        const s = q.state;
        const h = bodyHeight(s.crouchTicks);
        const dx = s.x - g.x;
        const dy = s.y + h * 0.5 - g.y;
        const dz = s.z - g.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dist >= GRENADE.outerRadius) continue;
        // cover works: the blast needs a clear line to the chest or the head
        if (
          !this.world.lineOfSight(g.x, oy, g.z, s.x, s.y + h * 0.5, s.z) &&
          !this.world.lineOfSight(g.x, oy, g.z, s.x, s.y + h - 0.15, s.z)
        )
          continue;
        const dmg = grenadeDamage(dist);
        if (dmg > 0) this.damage(q, g.owner, dmg, WeaponId.Grenade, false, HitZone.Body, dist);
      }
    }
  }

  private damage(
    victim: SimPlayer,
    attacker: number,
    amount: number,
    weapon: number,
    headshot: boolean,
    zone: number,
    distance: number,
  ): void {
    if (!victim.alive || this.phase !== MatchPhase.Playing) return;
    if (this.tick < victim.protectedUntil) return;
    victim.health -= amount;
    victim.lastDamageTick = this.tick;
    if (attacker !== NO_PLAYER && attacker !== victim.slot) victim.damageFrom[attacker]! += amount;
    const killed = victim.health <= 0;
    const ev = this.events.add(Ev.Hit);
    ev.a = attacker;
    ev.b = victim.slot;
    ev.c = Math.round(amount);
    ev.d = zone | (killed ? HIT_KILLED : 0);
    const from = attacker !== NO_PLAYER ? this.players[attacker] : null;
    const src = from ? from.state : victim.state;
    ev.x = src.x;
    ev.y = src.y + 1.4;
    ev.z = src.z;
    if (killed) this.kill(victim, attacker, weapon, headshot, distance);
  }

  private kill(
    victim: SimPlayer,
    attacker: number,
    weapon: number,
    headshot: boolean,
    distance: number,
  ): void {
    victim.alive = false;
    victim.health = 0;
    victim.deaths++;
    victim.respawnAt = this.tick + RESPAWN_TICKS;
    victim.state.cookTicks = 0;
    const killer = attacker !== NO_PLAYER ? this.players[attacker] : null;
    let assister = NO_PLAYER;
    if (killer && killer !== victim && killer.team !== victim.team) {
      killer.kills++;
      killer.score += killPoints(headshot);
      if (headshot) killer.headshots++;
      if (killer.team === Team.Blue) this.scoreBlue++;
      else this.scoreRed++;
      for (const a of assistsFor(victim.damageFrom, killer.slot, victim.slot)) {
        const ap = this.players[a];
        if (!ap || ap.team === victim.team) continue;
        ap.assists++;
        ap.score += SCORE.assist;
        if (assister === NO_PLAYER) assister = a;
      }
    }
    const ev = this.events.add(Ev.Kill);
    ev.a = killer ? killer.slot : NO_PLAYER;
    ev.b = victim.slot;
    ev.c = weapon;
    ev.d = headshot ? KILL_HEADSHOT : 0;
    ev.e = Math.round(distance);
    ev.f = assister;
    this.onKill?.({ killer: ev.a, victim: victim.slot, weapon, headshot, distance });
  }

  private outOfBounds(s: PlayerState): boolean {
    if (s.y < this.map.killY) return true;
    for (const z of this.map.killZones) {
      if (s.x >= z.minX && s.x <= z.maxX && s.y >= z.minY && s.y <= z.maxY && s.z >= z.minZ && s.z <= z.maxZ)
        return true;
    }
    return false;
  }

  // --- spawning --------------------------------------------------------------------------------------

  /**
   * Picks the spawn point furthest from the enemies who can see it. A point nobody can see beats any
   * that someone can; among equals the one furthest from all enemies wins.
   */
  chooseSpawn(team: Team, forSlot: number): SpawnPoint {
    const points = team === Team.Blue ? this.map.spawns.blue : this.map.spawns.red;
    let best = points[0]!;
    let bestScore = -Infinity;
    for (const sp of points) {
      let nearestSeeing = Infinity;
      let nearestAny = Infinity;
      let crowded = false;
      for (let j = 0; j < MAX_PLAYERS; j++) {
        const q = this.players[j];
        if (!q || !q.inWorld || !q.alive || j === forSlot) continue;
        const s = q.state;
        const dx = s.x - sp.x;
        const dz = s.z - sp.z;
        const d = Math.sqrt(dx * dx + dz * dz);
        if (q.team === team) {
          if (d < 1.2) crowded = true;
          continue;
        }
        if (d < nearestAny) nearestAny = d;
        if (
          d < nearestSeeing &&
          this.world.lineOfSight(s.x, s.y + eyeHeight(s.crouchTicks), s.z, sp.x, sp.y + 1.2, sp.z)
        )
          nearestSeeing = d;
      }
      let score =
        (nearestSeeing === Infinity ? 10_000 : nearestSeeing * 10) +
        Math.min(nearestAny, 200) +
        this.rng.next() * 2;
      if (crowded) score -= 5_000;
      if (score > bestScore) {
        bestScore = score;
        best = sp;
      }
    }
    return best;
  }

  private spawn(p: SimPlayer): void {
    const sp = this.chooseSpawn(p.team, p.slot);
    p.state.spawn(sp.x, sp.y + 0.02, sp.z, p.nextPrimary);
    p.alive = true;
    p.health = HEALTH.max;
    p.protectedUntil = this.tick + PROTECT_TICKS;
    p.lastDamageTick = -1_000_000;
    p.damageFrom.fill(0);
    p.yawQ = quantizeYaw(sp.yaw);
    p.pitchQ = 32768;
    p.brain?.face(sp.yaw);
    const ev = this.events.add(Ev.Spawn);
    ev.a = p.slot;
    ev.c = p.yawQ;
  }

  // --- output ----------------------------------------------------------------------------------------

  /** Quantises everyone's public state for the current tick. */
  buildFrame(): EntityFrame {
    const f = this.frames.claim(this.tick);
    const b = this.map.bounds;
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const p = this.players[i];
      if (!p || !p.inWorld) continue;
      const s = p.state;
      let flags = 0;
      if (p.alive) flags |= EntFlag.Alive;
      if (s.crouched) flags |= EntFlag.Crouched;
      if (s.sprinting) flags |= EntFlag.Sprinting;
      if (s.adsTicks > 0) flags |= EntFlag.Ads;
      if (s.reloadTicks > 0) flags |= EntFlag.Reloading;
      if (s.grounded) flags |= EntFlag.Grounded;
      if (p.alive && this.tick < p.protectedUntil) flags |= EntFlag.Protected;
      if (s.cookTicks > 0) flags |= EntFlag.Cooking;
      if (s.meleeTicks > 0) flags |= EntFlag.Melee;
      if (p.team === Team.Red) flags |= EntFlag.Red;
      if (p.isBot) flags |= EntFlag.Bot;
      f.set(i, b, s.x, s.y, s.z, p.yawQ, p.pitchQ, p.alive ? p.health : 0, flags, activeWeaponId(s));
    }
    return f;
  }

  /** Fills the per-client part of a snapshot header. */
  fillHeader(h: SnapshotHeader, slot: number): void {
    const p = this.players[slot];
    h.tick = this.tick;
    h.phase = this.phase;
    h.scoreBlue = this.scoreBlue;
    h.scoreRed = this.scoreRed;
    const left = this.phase === MatchPhase.Countdown ? this.timeLimitTicks : this.endTick - this.tick;
    h.timeLeft = left > 0 ? Math.ceil(left / TICK_RATE) : 0;
    if (p && p.inWorld) {
      h.ownPresent = true;
      h.ownAlive = p.alive;
      h.ownProtected = p.alive && this.tick < p.protectedUntil;
      h.ownHealth = p.alive ? p.health : 0;
      h.ownRespawnTicks = p.alive ? 0 : Math.max(0, p.respawnAt - this.tick);
      h.ackSeq = p.ackSeq;
    } else {
      h.ownPresent = false;
      h.ownAlive = false;
      h.ownProtected = false;
      h.ownHealth = 0;
      h.ownRespawnTicks = 0;
      h.ackSeq = p ? p.ackSeq : 0;
    }
  }

  scoreRows(): ScoreRow[] {
    const rows: ScoreRow[] = [];
    for (const p of this.players) {
      if (!p) continue;
      rows.push({
        id: p.slot,
        name: p.name,
        team: p.team,
        kills: p.kills,
        deaths: p.deaths,
        assists: p.assists,
        score: p.score,
        headshots: p.headshots,
        ping: p.isBot ? 0 : Math.round(p.ping),
        isBot: p.isBot,
        level: p.level,
        connected: p.inWorld,
      });
    }
    return rows;
  }

  /** Seconds of play so far. */
  elapsedSec(): number {
    return this.phase === MatchPhase.Countdown ? 0 : Math.round((this.tick - this.startTick) / TICK_RATE);
  }
}
