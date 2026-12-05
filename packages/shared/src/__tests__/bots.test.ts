import { beforeAll, describe, expect, it } from 'vitest';
import { BotBrain, NavGraph, getNavGraph, initNav, makeBotSeen, type BotSense } from '../bots';
import { BODY } from '../config/game';
import { WeaponId } from '../config/weapons';
import { MAP_IDS, getMap } from '../maps';
import { Team } from '../match/teams';
import { makeInput } from '../sim/input';
import { PlayerState, StepResult, eyeHeight, stepPlayer } from '../sim/player';
import { PhysicsWorld, createPhysicsWorld, initPhysics } from '../sim/world';

beforeAll(async () => {
  await Promise.all([initPhysics(), initNav()]);
});

describe.each(MAP_IDS)('navigation on %s', (id) => {
  const map = getMap(id);
  let nav: NavGraph;
  let world: PhysicsWorld;
  beforeAll(() => {
    nav = getNavGraph(map);
    world = createPhysicsWorld(map);
  });

  it('connects the two spawn areas', () => {
    const out: number[] = [];
    for (const b of map.spawns.blue) {
      const r = map.spawns.red[0]!;
      expect(
        nav.findPath(b.x, b.y, b.z, r.x, r.y, r.z, out),
        `route from blue spawn ${b.x},${b.z}`,
      ).toBeGreaterThan(2);
    }
  });

  it('reaches every hotspot from both spawns', () => {
    const out: number[] = [];
    for (const start of [map.spawns.blue[0]!, map.spawns.red[0]!]) {
      for (const h of map.hotspots) {
        expect(
          nav.findPath(start.x, start.y, start.z, h.x, h.y, h.z, out),
          `route to hotspot ${h.x},${h.y},${h.z} (${h.lane})`,
        ).toBeGreaterThan(1);
      }
    }
  });

  it('lets a lone bot actually walk from its spawn across the map', () => {
    const spawn = map.spawns.blue[0]!;
    const s = new PlayerState();
    s.spawn(spawn.x, spawn.y + 0.02, spawn.z, WeaponId.Ranger);
    const brain = new BotBrain(world, nav, map, 'normal', 1234);
    brain.face(spawn.yaw);
    const sense: BotSense = {
      tick: 0,
      slot: 0,
      team: Team.Blue,
      alive: true,
      health: 100,
      state: s,
      others: Array.from({ length: 8 }, makeBotSeen),
    };
    const cmd = makeInput();
    const res = new StepResult();
    let furthest = 0;
    let travelled = 0;
    let px = s.x;
    let pz = s.z;
    for (let t = 1; t <= 60 * 45; t++) {
      sense.tick = t;
      cmd.seq = t;
      brain.think(sense, cmd);
      stepPlayer(s, cmd, world, res);
      travelled += Math.hypot(s.x - px, s.z - pz);
      px = s.x;
      pz = s.z;
      furthest = Math.max(furthest, Math.hypot(s.x - spawn.x, s.z - spawn.z));
    }
    // 45 seconds of patrolling: it should have covered real ground and left its spawn area far behind
    expect(travelled).toBeGreaterThan(120);
    expect(furthest).toBeGreaterThan(30);
    expect(s.y).toBeGreaterThan(-1);
  });

  it('makes two opposing bots find and shoot at each other', () => {
    const a = new PlayerState();
    const b = new PlayerState();
    const sa = map.spawns.blue[1]!;
    const sb = map.spawns.red[1]!;
    a.spawn(sa.x, sa.y + 0.02, sa.z, WeaponId.Ranger);
    b.spawn(sb.x, sb.y + 0.02, sb.z, WeaponId.Wasp);
    const brains = [new BotBrain(world, nav, map, 'hard', 11), new BotBrain(world, nav, map, 'hard', 22)];
    brains[0]!.face(sa.yaw);
    brains[1]!.face(sb.yaw);
    const states = [a, b];
    const senses: BotSense[] = states.map((st, i) => ({
      tick: 0,
      slot: i,
      team: i === 0 ? Team.Blue : Team.Red,
      alive: true,
      health: 100,
      state: st,
      others: Array.from({ length: 8 }, makeBotSeen),
    }));
    const cmd = makeInput();
    const res = new StepResult();
    const shots = [0, 0];
    for (let t = 1; t <= 60 * 90 && (shots[0]! < 5 || shots[1]! < 5); t++) {
      for (let i = 0; i < 2; i++) {
        const other = states[1 - i]!;
        const seen = senses[i]!.others[1 - i]!;
        seen.present = true;
        seen.alive = true;
        seen.team = i === 0 ? Team.Red : Team.Blue;
        seen.x = other.x;
        seen.y = other.y;
        seen.z = other.z;
        senses[i]!.tick = t;
        cmd.seq = t;
        brains[i]!.think(senses[i]!, cmd);
        stepPlayer(states[i]!, cmd, world, res);
        if (res.fired) shots[i]!++;
      }
    }
    expect(shots[0]).toBeGreaterThanOrEqual(5);
    expect(shots[1]).toBeGreaterThanOrEqual(5);
  });

  /**
   * Stands a bot at one hotspot and a motionless enemy at another that it can see, lets four seconds
   * pass, and reports whether the enemy can still see the bot.
   */
  function stillSeenAfterFourSeconds(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, health: number): boolean {
    const s = new PlayerState();
    s.spawn(a.x, a.y + 0.02, a.z, WeaponId.Ranger);
    const brain = new BotBrain(world, nav, map, 'hard', 77);
    brain.face(Math.atan2(-(b.x - a.x), -(b.z - a.z)));
    const sense: BotSense = {
      tick: 0,
      slot: 0,
      team: Team.Blue,
      alive: true,
      health,
      state: s,
      others: Array.from({ length: 8 }, makeBotSeen),
    };
    const enemy = sense.others[1]!;
    enemy.present = true;
    enemy.alive = true;
    enemy.team = Team.Red;
    enemy.x = b.x;
    enemy.y = b.y;
    enemy.z = b.z;
    const cmd = makeInput();
    const res = new StepResult();
    for (let t = 1; t <= 60 * 4; t++) {
      sense.tick = t;
      cmd.seq = t;
      brain.think(sense, cmd);
      stepPlayer(s, cmd, world, res);
    }
    const eye = b.y + BODY.eyeStand;
    const top = s.y + eyeHeight(s.crouchTicks);
    return world.lineOfSight(b.x, eye, b.z, s.x, top, s.z) || world.lineOfSight(b.x, eye, b.z, s.x, s.y + 0.6, s.z);
  }

  it('makes a badly hurt bot get out of the enemy\'s sight, and a healthy one stand and fight', () => {
    // every pair of hotspots on the ground that can see each other across 8 to 20 metres
    const pairs: [number, number][] = [];
    const hs = map.hotspots;
    for (let i = 0; i < hs.length && pairs.length < 14; i++) {
      for (let j = 0; j < hs.length && pairs.length < 14; j++) {
        const a = hs[i]!;
        const b = hs[j]!;
        if (i === j || a.lane === 'roof' || b.lane === 'roof' || Math.abs(a.y - b.y) > 0.5) continue;
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        if (d < 8 || d > 20) continue;
        if (!world.lineOfSight(a.x, a.y + BODY.eyeStand, a.z, b.x, b.y + BODY.eyeStand, b.z)) continue;
        if (!world.lineOfSight(a.x, a.y + BODY.eyeStand, a.z, b.x, b.y + 0.9, b.z)) continue;
        pairs.push([i, j]);
      }
    }
    expect(pairs.length, 'pairs of hotspots in sight of each other').toBeGreaterThanOrEqual(6);
    let hurtHid = 0;
    let healthyHid = 0;
    for (const [i, j] of pairs) {
      if (!stillSeenAfterFourSeconds(hs[i]!, hs[j]!, 20)) hurtHid++;
      if (!stillSeenAfterFourSeconds(hs[i]!, hs[j]!, 100)) healthyHid++;
    }
    // cover is not always within reach, but it mostly is on a map built for it
    expect(hurtHid / pairs.length, `hurt bots that hid: ${hurtHid} of ${pairs.length}`).toBeGreaterThanOrEqual(0.7);
    expect(healthyHid / pairs.length, `healthy bots out of sight: ${healthyHid} of ${pairs.length}`).toBeLessThanOrEqual(0.25);
  });
});
