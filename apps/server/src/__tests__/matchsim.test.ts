import { beforeAll, describe, expect, it } from 'vitest';
import {
  BODY,
  Btn,
  DEFAULT_MAP,
  Ev,
  HEALTH,
  HIT_KILLED,
  MATCH,
  MatchPhase,
  NET,
  SCORE,
  TICK_RATE,
  Team,
  WEAPONS,
  WeaponId,
  createPhysicsWorld,
  eyeHeight,
  getMap,
  initPhysics,
  makeInput,
  makeInputMessage,
  pitchTo,
  quantizePitch,
  quantizeYaw,
  secToTicks,
  yawTo,
  type InputCmd,
  type PhysicsWorld,
  type RoomSettings,
} from '@dustline/shared';
import { getNavGraph, initNav, type NavGraph } from '@dustline/shared/bots';
import { MatchSim, type SimPlayer } from '../game/MatchSim';

const map = getMap(DEFAULT_MAP);
let world: PhysicsWorld;
let nav: NavGraph;

beforeAll(async () => {
  await Promise.all([initPhysics(), initNav()]);
  world = createPhysicsWorld(map);
  nav = getNavGraph(map);
});

const settings = (over: Partial<RoomSettings> = {}): RoomSettings => ({
  map: DEFAULT_MAP,
  scoreLimit: 40,
  timeLimitSec: 480,
  botDifficulty: 'normal',
  friendlyFire: false,
  fillBots: false,
  ...over,
});

/** Drives human players the way the room would: one input message per tick. */
class Rig {
  readonly sim: MatchSim;
  readonly cmds: InputCmd[] = [];
  private readonly msg = makeInputMessage();
  private seq = 0;

  constructor(over: Partial<RoomSettings> = {}, seed = 7) {
    this.sim = new MatchSim(map, world, nav, settings(over), seed);
  }

  human(slot: number, team: Team, primary = WeaponId.Ranger): SimPlayer {
    this.cmds[slot] = makeInput();
    return this.sim.addPlayer({ slot, name: `P${slot}`, team, isBot: false, primary, level: 1 });
  }

  /** Steps the match, sending each human's current buttons every tick. */
  run(ticks: number, each?: (tick: number) => void): void {
    for (let i = 0; i < ticks; i++) {
      // every waiting loop in these tests goes through here, so none can spin for ever
      if (++this.seq > 20_000) throw new Error('test ran for more than 20000 ticks');
      for (let slot = 0; slot < this.cmds.length; slot++) {
        const cmd = this.cmds[slot];
        if (!cmd) continue;
        cmd.seq = this.seq;
        this.msg.ackTick = this.sim.tick;
        // by default everyone sees the world as it was on the previous tick
        this.msg.interpTick = this.interp[slot] ?? this.sim.tick;
        this.msg.count = 1;
        Object.assign(this.msg.cmds[0]!, cmd);
        this.sim.pushInput(slot, this.msg);
      }
      this.sim.step();
      each?.(this.sim.tick);
    }
  }

  /** Per-slot override of the tick a client claims to be viewing. */
  readonly interp: (number | undefined)[] = [];

  startPlaying(): void {
    this.run(secToTicks(MATCH.countdownSec) + 2);
    expect(this.sim.phase).toBe(MatchPhase.Playing);
  }

  /** Teleports a player and lets the world settle around them. */
  place(p: SimPlayer, x: number, z: number): void {
    const y = world.groundBelow(x, 3, z);
    expect(y, `ground at ${x},${z}`).not.toBeNull();
    p.state.x = x;
    p.state.y = y! + 0.02;
    p.state.z = z;
    p.state.vx = p.state.vy = p.state.vz = 0;
    p.protectedUntil = 0;
  }

  aim(from: SimPlayer, to: SimPlayer, height = 1.2): void {
    const a = from.state;
    const b = to.state;
    const cmd = this.cmds[from.slot]!;
    // a player with perfect recoil control: pull against whatever kick has built up
    cmd.yaw = quantizeYaw(yawTo(a.x, a.z, b.x, b.z) - a.recoilYaw);
    cmd.pitch = quantizePitch(
      pitchTo(a.x, a.y + eyeHeight(a.crouchTicks), a.z, b.x, b.y + height, b.z) - a.recoilPitch,
    );
  }

  count(type: Ev, pred?: (e: { a: number; b: number; c: number; d: number }) => boolean): number {
    let n = 0;
    for (let i = 0; i < this.sim.events.count; i++) {
      const e = this.sim.events.items[i]!;
      if (e.type === type && (!pred || pred(e))) n++;
    }
    return n;
  }
}

// a clear 12 m stretch of the west street
const A = { x: -27.5, z: 19 };
const B = { x: -27.5, z: 7 };

describe('MatchSim', () => {
  it('has a clear sightline for the duel positions', () => {
    const ya = world.groundBelow(A.x, 3, A.z)!;
    const yb = world.groundBelow(B.x, 3, B.z)!;
    expect(world.lineOfSight(A.x, ya + 1.6, A.z, B.x, yb + 1.2, B.z)).toBe(true);
  });

  it('freezes movement and fire during the countdown, then starts the clock', () => {
    const rig = new Rig();
    const p = rig.human(0, Team.Blue);
    rig.human(1, Team.Red);
    rig.run(5);
    expect(p.alive).toBe(true);
    const x0 = p.state.x;
    const z0 = p.state.z;
    rig.cmds[0]!.moveZ = 127;
    rig.cmds[0]!.buttons = Btn.Fire;
    rig.run(60);
    expect(rig.sim.phase).toBe(MatchPhase.Countdown);
    expect(Math.hypot(p.state.x - x0, p.state.z - z0)).toBeLessThan(0.01);
    expect(rig.count(Ev.Shot)).toBe(0);
    rig.cmds[0]!.buttons = 0;
    rig.run(secToTicks(MATCH.countdownSec));
    expect(rig.sim.phase).toBe(MatchPhase.Playing);
    expect(Math.hypot(p.state.x - x0, p.state.z - z0)).toBeGreaterThan(1);
  });

  it('kills with the right number of rifle shots and scores it', () => {
    const rig = new Rig();
    const a = rig.human(0, Team.Blue);
    const b = rig.human(1, Team.Red);
    rig.startPlaying();
    rig.place(a, A.x, A.z);
    rig.place(b, B.x, B.z);
    rig.run(3);
    rig.sim.events.clear();
    rig.aim(a, b);
    rig.cmds[0]!.buttons = Btn.Fire;
    let ticks = 0;
    while (b.alive && ticks < 200) {
      rig.aim(a, b);
      rig.run(1);
      ticks++;
    }
    expect(b.alive).toBe(false);
    // 26 damage at 12 m: four body shots
    expect(rig.count(Ev.Hit, (e) => e.a === 0 && e.b === 1)).toBe(4);
    expect(rig.count(Ev.Hit, (e) => (e.d & HIT_KILLED) !== 0)).toBe(1);
    expect(rig.count(Ev.Kill, (e) => e.a === 0 && e.b === 1 && e.c === WeaponId.Ranger)).toBe(1);
    expect(a.kills).toBe(1);
    expect(b.deaths).toBe(1);
    expect(a.score).toBe(SCORE.kill);
    expect(rig.sim.scoreBlue).toBe(1);
    expect(rig.sim.scoreRed).toBe(0);
    // four shots at 600 rpm take three intervals
    expect(ticks).toBeLessThanOrEqual(3 * 6 + 3);
  });

  it('counts head shots, with the bonus', () => {
    const rig = new Rig();
    const a = rig.human(0, Team.Blue, WeaponId.Longbow);
    const b = rig.human(1, Team.Red);
    rig.startPlaying();
    rig.place(a, A.x, A.z);
    rig.place(b, B.x, B.z);
    rig.run(3);
    rig.sim.events.clear();
    // scoped in, so the shot goes where it is aimed
    rig.cmds[0]!.buttons = Btn.Ads;
    rig.aim(a, b, BODY.standHeight - 0.14);
    rig.run(40);
    rig.aim(a, b, BODY.standHeight - 0.14);
    rig.cmds[0]!.buttons = Btn.Ads | Btn.Fire;
    rig.run(2);
    expect(b.alive).toBe(false);
    expect(a.headshots).toBe(1);
    expect(a.score).toBe(SCORE.kill + SCORE.headshotBonus);
  });

  it('respawns after the delay with protection that firing gives up', () => {
    const rig = new Rig();
    const a = rig.human(0, Team.Blue);
    const b = rig.human(1, Team.Red);
    rig.startPlaying();
    rig.place(a, A.x, A.z);
    rig.place(b, B.x, B.z);
    rig.run(3);
    rig.cmds[0]!.buttons = Btn.Fire;
    while (b.alive) {
      rig.aim(a, b);
      rig.run(1);
    }
    rig.cmds[0]!.buttons = 0;
    const died = rig.sim.tick;
    rig.run(secToTicks(HEALTH.respawnTime) - 2);
    expect(b.alive).toBe(false);
    rig.run(3);
    expect(b.alive).toBe(true);
    expect(rig.sim.tick - died).toBeGreaterThanOrEqual(secToTicks(HEALTH.respawnTime));
    expect(b.health).toBe(HEALTH.max);
    expect(b.state.z).toBeLessThan(-20); // red side
    expect(rig.sim.tick).toBeLessThan(b.protectedUntil);

    // protected: shots do nothing
    rig.place(a, A.x, A.z);
    const keep = b.protectedUntil;
    rig.place(b, B.x, B.z);
    b.protectedUntil = keep;
    rig.run(2);
    rig.cmds[0]!.buttons = Btn.Fire;
    rig.aim(a, b);
    rig.run(20);
    expect(b.health).toBe(HEALTH.max);
    rig.cmds[0]!.buttons = 0;

    // the protected player shoots, and is fair game again
    rig.cmds[1]!.buttons = Btn.Fire;
    rig.aim(b, a);
    rig.run(2);
    expect(b.protectedUntil).toBe(0);
  });

  it('regenerates health after five seconds without damage', () => {
    const rig = new Rig();
    const a = rig.human(0, Team.Blue);
    const b = rig.human(1, Team.Red);
    rig.startPlaying();
    rig.place(a, A.x, A.z);
    rig.place(b, B.x, B.z);
    rig.run(3);
    rig.aim(a, b);
    rig.cmds[0]!.buttons = Btn.Fire;
    rig.run(1);
    rig.cmds[0]!.buttons = 0;
    rig.run(2);
    expect(b.health).toBe(HEALTH.max - WEAPONS[WeaponId.Ranger]!.damage);
    rig.run(secToTicks(HEALTH.regenDelay) - 10);
    expect(b.health).toBe(HEALTH.max - WEAPONS[WeaponId.Ranger]!.damage);
    rig.run(secToTicks(1) + 20);
    expect(b.health).toBeGreaterThan(HEALTH.max - 5);
    rig.run(60);
    expect(b.health).toBe(HEALTH.max);
  });

  it('awards an assist for 30 or more damage', () => {
    const rig = new Rig();
    const a = rig.human(0, Team.Blue);
    const c = rig.human(2, Team.Blue);
    const b = rig.human(1, Team.Red);
    rig.startPlaying();
    rig.place(a, A.x, A.z);
    rig.place(c, A.x - 1.5, A.z);
    rig.place(b, B.x, B.z);
    rig.run(3);
    // the helper lands two shots (52), then the other player finishes
    rig.cmds[2]!.buttons = Btn.Fire;
    while (b.health > HEALTH.max - 40) {
      rig.aim(c, b);
      rig.run(1);
    }
    rig.cmds[2]!.buttons = 0;
    rig.cmds[0]!.buttons = Btn.Fire;
    while (b.alive) {
      rig.aim(a, b);
      rig.run(1);
    }
    expect(a.kills).toBe(1);
    expect(c.kills).toBe(0);
    expect(c.assists).toBe(1);
    expect(c.score).toBe(SCORE.assist);
  });

  it('ignores friendly fire unless the room turns it on', () => {
    for (const ff of [false, true]) {
      const rig = new Rig({ friendlyFire: ff });
      const a = rig.human(0, Team.Blue);
      const c = rig.human(2, Team.Blue);
      rig.human(1, Team.Red);
      rig.startPlaying();
      rig.place(a, A.x, A.z);
      rig.place(c, B.x, B.z);
      rig.run(3);
      rig.aim(a, c);
      rig.cmds[0]!.buttons = Btn.Fire;
      rig.run(12);
      if (ff) expect(c.health).toBeLessThan(HEALTH.max);
      else expect(c.health).toBe(HEALTH.max);
      expect(rig.sim.scoreBlue).toBe(0);
    }
  });

  it('rewinds targets to what the shooter saw, up to the limit', () => {
    // the target strafes across the street; the shooter aims at where it was 6 ticks ago
    const lag = 6;
    const shoot = (claimLag: number): number => {
      const rig = new Rig();
      const a = rig.human(0, Team.Blue, WeaponId.Longbow);
      const b = rig.human(1, Team.Red);
      rig.startPlaying();
      rig.place(a, A.x, A.z);
      rig.place(b, B.x - 1.5, B.z); // strafes toward +x across the shooter's view
      rig.cmds[0]!.buttons = Btn.Ads;
      rig.cmds[1]!.yaw = quantizeYaw(0);
      rig.cmds[1]!.moveX = 127; // strafing at walk speed, about 8 cm a tick
      const trail: { x: number; y: number; z: number }[] = [];
      rig.run(40, (t) => (trail[t] = { x: b.state.x, y: b.state.y, z: b.state.z }));
      const seen = trail[rig.sim.tick - lag]!;
      expect(Math.abs(b.state.x - seen.x)).toBeGreaterThan(BODY.radius + 0.05);
      const s = a.state;
      const cmd = rig.cmds[0]!;
      cmd.yaw = quantizeYaw(yawTo(s.x, s.z, seen.x, seen.z));
      cmd.pitch = quantizePitch(
        pitchTo(s.x, s.y + eyeHeight(s.crouchTicks), s.z, seen.x, seen.y + 1.1, seen.z),
      );
      cmd.buttons = Btn.Ads | Btn.Fire;
      rig.interp[0] = rig.sim.tick - claimLag;
      rig.run(1);
      return b.health;
    };
    expect(shoot(lag), 'honest view time hits').toBeLessThan(HEALTH.max);
    expect(shoot(0), 'no rewind misses').toBe(HEALTH.max);
    // a client claiming a view older than the cap is clamped to it, so the stale position misses
    const far = 40;
    const rig = new Rig();
    const a = rig.human(0, Team.Blue, WeaponId.Longbow);
    const b = rig.human(1, Team.Red);
    rig.startPlaying();
    rig.place(a, A.x, A.z);
    rig.place(b, B.x - 3, B.z);
    rig.cmds[0]!.buttons = Btn.Ads;
    rig.cmds[1]!.yaw = quantizeYaw(0);
    rig.cmds[1]!.moveX = 127;
    const trail: { x: number; y: number; z: number }[] = [];
    rig.run(60, (t) => (trail[t] = { x: b.state.x, y: b.state.y, z: b.state.z }));
    const seen = trail[rig.sim.tick - far]!;
    const s = a.state;
    const cmd = rig.cmds[0]!;
    cmd.yaw = quantizeYaw(yawTo(s.x, s.z, seen.x, seen.z));
    cmd.pitch = quantizePitch(
      pitchTo(s.x, s.y + eyeHeight(s.crouchTicks), s.z, seen.x, seen.y + 1.1, seen.z),
    );
    cmd.buttons = Btn.Ads | Btn.Fire;
    rig.interp[0] = rig.sim.tick - far;
    rig.run(1);
    expect(far).toBeGreaterThan(secToTicks(NET.lagCompMaxMs / 1000));
    expect(b.health).toBe(HEALTH.max);
  });

  it('never lets a bullet through a wall', () => {
    const rig = new Rig();
    const a = rig.human(0, Team.Blue);
    const b = rig.human(1, Team.Red);
    rig.startPlaying();
    // round the corner of the block beside the street
    rig.place(a, -31.5, 24);
    rig.place(b, -25, 29);
    rig.run(3);
    const sa = a.state;
    const sb = b.state;
    expect(
      world.lineOfSight(sa.x, sa.y + 1.6, sa.z, sb.x, sb.y + 1.2, sb.z),
      'test positions need a wall between them',
    ).toBe(false);
    rig.aim(a, b);
    rig.cmds[0]!.buttons = Btn.Fire;
    rig.run(30);
    expect(b.health).toBe(HEALTH.max);
  });

  it('throws a grenade that damages by distance', () => {
    const rig = new Rig();
    const a = rig.human(0, Team.Blue);
    const b = rig.human(1, Team.Red);
    rig.startPlaying();
    const explosion = { x: 0, y: 0, z: 0 };
    /** Same throw every time; `beforeBang` runs once the grenade is in the air. */
    const lob = (beforeBang?: () => void): void => {
      rig.place(a, A.x, A.z);
      a.state.grenades = 1;
      rig.run(3);
      rig.sim.events.clear();
      rig.cmds[0]!.yaw = quantizeYaw(0);
      rig.cmds[0]!.pitch = quantizePitch(0.12);
      rig.cmds[0]!.buttons = Btn.Grenade;
      rig.run(50); // cook
      rig.cmds[0]!.buttons = 0;
      rig.run(10);
      beforeBang?.();
      rig.run(190);
      expect(rig.count(Ev.GrenadeThrow)).toBe(1);
      expect(rig.count(Ev.Explosion)).toBe(1);
      expect(a.state.grenades).toBe(0);
      for (let i = 0; i < rig.sim.events.count; i++) {
        const e = rig.sim.events.items[i]!;
        if (e.type === Ev.Explosion) Object.assign(explosion, { x: e.x, y: e.y, z: e.z });
      }
    };
    rig.place(b, -31.5, 24); // well out of the way
    lob();
    expect(b.health).toBe(HEALTH.max);
    const first = { ...explosion };
    expect(Math.hypot(first.x - A.x, first.z - A.z)).toBeGreaterThan(8);

    // the same throw lands in the same place, this time with someone standing 3 m from it
    lob(() => rig.place(b, first.x, first.z + 3));
    expect(Math.hypot(explosion.x - first.x, explosion.z - first.z)).toBeLessThan(0.05);
    const hurt = HEALTH.max - b.health;
    expect(hurt).toBeGreaterThan(40);
    expect(hurt).toBeLessThan(100);
    expect(a.health).toBe(HEALTH.max);
  });

  it('lets your own grenade kill you without scoring', () => {
    const rig = new Rig();
    const a = rig.human(0, Team.Blue);
    rig.human(1, Team.Red);
    rig.startPlaying();
    rig.place(a, A.x, A.z);
    rig.run(3);
    rig.cmds[0]!.pitch = quantizePitch(-1.4); // straight at the ground
    rig.cmds[0]!.buttons = Btn.Grenade;
    rig.run(4);
    rig.cmds[0]!.buttons = 0;
    rig.run(30);
    // already hurt, so the bounce back is enough to finish the job
    a.health = 10;
    a.lastDamageTick = rig.sim.tick;
    rig.run(170);
    expect(a.deaths).toBe(1);
    expect(a.kills).toBe(0);
    expect(rig.sim.scoreBlue).toBe(0);
    expect(rig.sim.scoreRed).toBe(0);
  });

  it('knifes for 55 within reach', () => {
    const rig = new Rig();
    const a = rig.human(0, Team.Blue);
    const b = rig.human(1, Team.Red);
    rig.startPlaying();
    rig.place(a, A.x, A.z);
    rig.place(b, A.x, A.z - 1.4);
    rig.run(3);
    rig.aim(a, b);
    rig.cmds[0]!.buttons = Btn.Melee;
    rig.run(2);
    rig.cmds[0]!.buttons = 0;
    rig.run(30);
    expect(b.health).toBe(HEALTH.max - 55);
    // out of reach: nothing
    rig.place(b, A.x, A.z - 4);
    rig.run(3);
    rig.cmds[0]!.buttons = Btn.Melee;
    rig.run(2);
    rig.cmds[0]!.buttons = 0;
    rig.run(30);
    expect(b.health).toBe(HEALTH.max - 55);
  });

  it('caps how many inputs a client can have simulated', () => {
    const ticks = 60;
    /** Sprints down the street sending `perTick` inputs for every server tick. Returns metres covered. */
    const sprint = (perTick: number): number => {
      const sim = new MatchSim(map, world, nav, settings(), 3);
      const p = sim.addPlayer({
        slot: 0,
        name: 'Runner',
        team: Team.Blue,
        isBot: false,
        primary: WeaponId.Ranger,
        level: 1,
      });
      sim.addPlayer({
        slot: 1,
        name: 'Other',
        team: Team.Red,
        isBot: false,
        primary: WeaponId.Ranger,
        level: 1,
      });
      for (let i = 0; i < secToTicks(MATCH.countdownSec) + 5; i++) sim.step();
      expect(p.alive).toBe(true);
      p.state.x = A.x;
      p.state.y = 0.02;
      p.state.z = A.z;
      const msg = makeInputMessage();
      let seq = 0;
      for (let i = 0; i < ticks; i++) {
        msg.count = perTick;
        for (let k = 0; k < perTick; k++) {
          const c = msg.cmds[k]!;
          c.seq = ++seq;
          c.moveZ = 127;
          c.moveX = 0;
          c.yaw = quantizeYaw(0);
          c.pitch = 32768;
          c.buttons = Btn.Sprint;
        }
        sim.pushInput(0, msg);
        sim.step();
      }
      return Math.hypot(p.state.x - A.x, p.state.z - A.z);
    };
    const honest = sprint(1);
    const hacked = sprint(4);
    expect(honest).toBeGreaterThan(5.5);
    expect(honest).toBeLessThan(7.01);
    // a client can bank a short burst for after a network stall, and no more than that
    expect(hacked).toBeLessThanOrEqual(honest + (NET.inputBurstTicks / TICK_RATE) * 7.0 + 0.2);
  });

  it('ends at the score limit and reports the winner', () => {
    const rig = new Rig({ scoreLimit: 2 });
    const a = rig.human(0, Team.Blue);
    const b = rig.human(1, Team.Red);
    let ended: Team | null | undefined;
    rig.sim.onEnd = (w) => (ended = w);
    rig.startPlaying();
    for (let k = 0; k < 2; k++) {
      while (!b.alive) rig.run(1);
      rig.place(a, A.x, A.z);
      rig.place(b, B.x, B.z);
      rig.run(2);
      rig.cmds[0]!.buttons = Btn.Fire;
      while (b.alive) {
        rig.aim(a, b);
        rig.run(1);
      }
      rig.cmds[0]!.buttons = 0;
    }
    expect(rig.sim.phase).toBe(MatchPhase.Ended);
    expect(ended).toBe(Team.Blue);
    expect(rig.sim.winner).toBe(Team.Blue);
    const tick = rig.sim.tick;
    rig.run(10);
    expect(rig.sim.tick).toBe(tick + 10);
    expect(rig.sim.scoreBlue).toBe(2);
  });

  it('ends in a draw when time runs out level', () => {
    const rig = new Rig({ timeLimitSec: 2 });
    rig.human(0, Team.Blue);
    rig.human(1, Team.Red);
    rig.run(secToTicks(MATCH.countdownSec) + secToTicks(2) + 5);
    expect(rig.sim.phase).toBe(MatchPhase.Ended);
    expect(rig.sim.winner).toBeNull();
  });

  it('takes a disconnected player out of the world and brings them back', () => {
    const rig = new Rig();
    const a = rig.human(0, Team.Blue);
    const b = rig.human(1, Team.Red);
    rig.startPlaying();
    rig.sim.setInWorld(1, false);
    rig.run(5);
    expect(b.alive).toBe(false);
    const f = rig.sim.buildFrame();
    expect(f.has(1)).toBe(false);
    expect(f.has(0)).toBe(true);
    rig.sim.setInWorld(1, true);
    rig.run(secToTicks(1) + 3);
    expect(b.alive).toBe(true);
    expect(a.alive).toBe(true);
  });

  it('plays a full bot match to a result', () => {
    const sim = new MatchSim(map, world, nav, settings({ scoreLimit: 6, timeLimitSec: 240 }), 99);
    for (let i = 0; i < 8; i++) {
      sim.addPlayer({
        slot: i,
        name: `Bot${i}`,
        team: i % 2 === 0 ? Team.Blue : Team.Red,
        isBot: true,
        difficulty: 'hard',
        primary: WeaponId.Ranger,
        level: 1,
      });
    }
    let kills = 0;
    sim.onKill = () => kills++;
    let worst = 0;
    let total = 0;
    let n = 0;
    while (sim.phase !== MatchPhase.Ended && n < 60 * 260) {
      sim.step();
      sim.events.clear();
      total += sim.lastStepMs;
      if (n > 600 && sim.lastStepMs > worst) worst = sim.lastStepMs;
      n++;
    }
    expect(sim.phase).toBe(MatchPhase.Ended);
    expect(kills).toBeGreaterThanOrEqual(6);
    expect(sim.scoreBlue + sim.scoreRed).toBeGreaterThanOrEqual(6);
    // a tick of eight bots must fit comfortably in the 16.6 ms budget
    expect(total / n).toBeLessThan(4);
  });
});
