import { beforeAll, describe, expect, it } from 'vitest';
import { BotBrain, NavGraph, getNavGraph, initNav, makeBotSeen, type BotSense } from '../bots';
import { WeaponId } from '../config/weapons';
import { MAP_IDS, getMap } from '../maps';
import { Team } from '../match/teams';
import { makeInput } from '../sim/input';
import { PlayerState, StepResult, stepPlayer } from '../sim/player';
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
});
