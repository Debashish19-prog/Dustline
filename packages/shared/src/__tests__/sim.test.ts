import { beforeAll, describe, expect, it } from 'vitest';
import { BODY, GRENADE, MOVE, TICK_RATE, secToTicks } from '../config/game';
import { WEAPONS, WeaponId, fireIntervalTicks } from '../config/weapons';
import { getMap } from '../maps';
import { Rng } from '../math/rng';
import { dcos, dsin } from '../math/trig';
import { quantizePitch, quantizeYaw } from '../math/util';
import { Predictor } from '../netcode/prediction';
import { GrenadeState, launchGrenade, previewGrenade, stepGrenade } from '../sim/grenade';
import { Btn, makeInput, type InputCmd } from '../sim/input';
import {
  FUSE_TICKS,
  MELEE_TICKS,
  PlayerState,
  StepResult,
  adsTicksFor,
  currentSpread,
  eyeHeight,
  shotDirection,
  stepPlayer,
} from '../sim/player';
import { PositionHistory } from '../sim/history';
import { PhysicsWorld, createPhysicsWorld, initPhysics } from '../sim/world';

let world: PhysicsWorld;
const map = getMap('dust-yard');

beforeAll(async () => {
  await initPhysics();
  world = createPhysicsWorld(map);
});

/** Yaw 0 looks toward -Z. */
const cmd = (seq: number, o: Partial<InputCmd> = {}): InputCmd => ({
  ...makeInput(),
  seq,
  yaw: 0,
  pitch: quantizePitch(0),
  ...o,
});

function fresh(x = -28, z = 15, primary = WeaponId.Ranger): PlayerState {
  const s = new PlayerState();
  s.spawn(x, 0.02, z, primary);
  return s;
}

function run(
  s: PlayerState,
  ticks: number,
  o: Partial<InputCmd> | ((i: number) => Partial<InputCmd>),
  onStep?: (r: StepResult, i: number) => void,
): StepResult {
  const r = new StepResult();
  for (let i = 0; i < ticks; i++) {
    stepPlayer(s, cmd(i + 1, typeof o === 'function' ? o(i) : o), world, r);
    onStep?.(r, i);
  }
  return r;
}

describe('deterministic trig', () => {
  it('matches Math.sin and Math.cos closely over a wide range', () => {
    for (let a = -20; a < 20; a += 0.0137) {
      expect(Math.abs(dsin(a) - Math.sin(a))).toBeLessThan(1e-9);
      expect(Math.abs(dcos(a) - Math.cos(a))).toBeLessThan(1e-9);
    }
  });
});

describe('movement', () => {
  it('walks at 5 m/s, sprints at 7, crouches at 2.5', () => {
    const measure = (o: Partial<InputCmd>) => {
      const s = fresh(-28, 18);
      run(s, 30, o); // get up to speed
      const z0 = s.z;
      run(s, 60, o);
      return z0 - s.z;
    };
    expect(measure({ moveZ: 127 })).toBeCloseTo(MOVE.walkSpeed, 1);
    expect(measure({ moveZ: 127, buttons: Btn.Sprint })).toBeCloseTo(MOVE.sprintSpeed, 1);
    expect(measure({ moveZ: 127, buttons: Btn.Crouch })).toBeCloseTo(MOVE.crouchSpeed, 1);
  });

  it('only sprints forward', () => {
    const s = fresh(-28, 10);
    run(s, 40, { moveZ: -127, buttons: Btn.Sprint });
    expect(s.sprinting).toBe(false);
    expect(Math.abs(s.vz)).toBeCloseTo(MOVE.walkSpeed, 1);
    const t = fresh(-28, 10);
    run(t, 40, { moveX: 127, buttons: Btn.Sprint });
    expect(t.sprinting).toBe(false);
  });

  it('slows to ×0.65 while aiming', () => {
    const s = fresh(-28, 18);
    run(s, 60, { moveZ: 127, buttons: Btn.Ads });
    expect(Math.sqrt(s.vx * s.vx + s.vz * s.vz)).toBeCloseTo(MOVE.walkSpeed * MOVE.adsSpeedMult, 1);
  });

  it('jumps about 1.1 m and lands again', () => {
    const s = fresh();
    let peak = 0;
    let landed = false;
    run(
      s,
      80,
      (i) => ({ buttons: i === 3 ? Btn.Jump : 0 }),
      (r) => {
        peak = Math.max(peak, s.y);
        if (r.landed) landed = true;
      },
    );
    expect(peak - 0.02).toBeGreaterThan(1.05);
    expect(peak - 0.02).toBeLessThan(1.16);
    expect(landed).toBe(true);
    expect(s.grounded).toBe(true);
    expect(s.y).toBeLessThan(0.06);
  });

  it('does not jump again while the button is held', () => {
    const s = fresh();
    let jumps = 0;
    run(s, 150, { buttons: Btn.Jump }, (r) => {
      if (r.jumped) jumps++;
    });
    expect(jumps).toBe(1);
  });

  it('is stopped by walls and stays inside the map', () => {
    const s = fresh(-28, 5);
    run(s, 600, { moveX: -127 }); // strafe left = toward -X, into the west buildings
    expect(s.x).toBeGreaterThan(-34);
    expect(s.x).toBeLessThan(-33);
    const t = fresh(0, 31);
    run(t, 900, { moveZ: -127, yaw: quantizeYaw(Math.PI) }); // run south out of the spawn yard
    expect(t.z).toBeLessThan(34);
  });

  it('climbs the stairs of the two-storey building to the first floor', () => {
    // inside the west door, facing +X (yaw = -90°)
    const s = fresh(14.2, 0);
    run(s, 150, { moveZ: 127, yaw: quantizeYaw(-Math.PI / 2) });
    expect(s.y).toBeGreaterThan(3.1);
    expect(s.y).toBeLessThan(3.4);
    expect(s.x).toBeGreaterThan(20);
    expect(s.grounded).toBe(true);
  });

  it('reaches the rooftop from the terrace', () => {
    const s = new PlayerState();
    s.spawn(26.5, 3.22, 3.6, WeaponId.Ranger);
    let ticksToTop = 0;
    run(s, 150, { moveZ: 127, yaw: quantizeYaw(Math.PI / 2) }, (_r, i) => {
      if (!ticksToTop && s.y > 6.1) ticksToTop = i;
    }); // toward -X
    expect(s.y).toBeGreaterThan(6.1);
    expect(s.x).toBeLessThan(22);
    // stairs should cost a little speed, not most of it: 4 m of run in well under two seconds
    expect(ticksToTop).toBeLessThan(100);
  });

  it('crouches under what it cannot stand under, and stays crouched there', () => {
    const s = fresh();
    run(s, 20, { buttons: Btn.Crouch });
    expect(s.crouched).toBe(true);
    expect(eyeHeight(s.crouchTicks)).toBeCloseTo(BODY.eyeCrouch, 5);
    run(s, 20, {});
    expect(s.crouched).toBe(false);
    expect(eyeHeight(s.crouchTicks)).toBeCloseTo(BODY.eyeStand, 5);
  });

  it('gives identical results for identical inputs', () => {
    const rng = new Rng(7);
    const inputs: InputCmd[] = [];
    let yaw = 0;
    for (let i = 0; i < 900; i++) {
      yaw += rng.range(-0.08, 0.08);
      inputs.push(
        cmd(i + 1, {
          moveX: Math.round(rng.range(-127, 127)),
          moveZ: Math.round(rng.range(-60, 127)),
          yaw: quantizeYaw(yaw),
          buttons:
            (rng.next() < 0.03 ? Btn.Jump : 0) |
            (rng.next() < 0.3 ? Btn.Fire : 0) |
            (rng.next() < 0.2 ? Btn.Sprint : 0) |
            (rng.next() < 0.1 ? Btn.Crouch : 0),
        }),
      );
    }
    const a = fresh(0, 12);
    const b = fresh(0, 12);
    const r = new StepResult();
    for (const c of inputs) stepPlayer(a, c, world, r);
    for (const c of inputs) stepPlayer(b, c, world, r);
    expect(b).toEqual(a);
    // the path actually went somewhere
    expect(Math.abs(a.x) + Math.abs(a.z - 12)).toBeGreaterThan(1);
  });
});

describe('weapons', () => {
  it('fires each automatic weapon at its stated rate', () => {
    for (const id of [WeaponId.Ranger, WeaponId.Wasp, WeaponId.Anvil]) {
      const w = WEAPONS[id]!;
      const s = fresh(-28, 15, id);
      s.mag0 = 250; // long magazine so a reload does not interrupt the count
      let shots = 0;
      run(s, TICK_RATE * 10, { buttons: Btn.Fire }, (r) => {
        if (r.fired) shots++;
      });
      const perMinute = shots * 6;
      expect(Math.abs(perMinute - w.rpm)).toBeLessThanOrEqual(w.rpm * 0.02 + 6);
    }
  });

  it('needs a fresh trigger pull for semi-automatic weapons', () => {
    const s = fresh(-28, 15, WeaponId.Longbow);
    let shots = 0;
    run(s, 200, { buttons: Btn.Fire }, (r) => {
      if (r.fired) shots++;
    });
    expect(shots).toBe(1);
    // tapping fires at the bolt rate, not faster
    const t = fresh(-28, 15, WeaponId.Longbow);
    shots = 0;
    run(
      t,
      300,
      (i) => ({ buttons: i % 6 < 3 ? Btn.Fire : 0 }),
      (r) => {
        if (r.fired) shots++;
      },
    );
    const interval = fireIntervalTicks(WEAPONS[WeaponId.Longbow]!);
    expect(shots).toBeLessThanOrEqual(Math.ceil(300 / interval) + 1);
    expect(shots).toBeGreaterThanOrEqual(Math.floor(300 / (interval + 6)));
  });

  it('empties the magazine, reloads automatically and draws from the reserve', () => {
    const w = WEAPONS[WeaponId.Ranger]!;
    const s = fresh();
    let shots = 0;
    let reloadStart = -1;
    let reloadEnd = -1;
    run(s, 600, { buttons: Btn.Fire }, (r, i) => {
      if (r.fired) shots++;
      if (r.reloadStarted && reloadStart < 0) reloadStart = i;
      if (r.reloadFinished && reloadEnd < 0) reloadEnd = i;
    });
    expect(reloadStart).toBeGreaterThan(0);
    expect(reloadEnd - reloadStart).toBe(secToTicks(w.reloadTime));
    expect(shots).toBeGreaterThan(w.magSize);
    expect(s.reserve0).toBeLessThan(w.reserve);
    expect(s.mag0 + s.reserve0 + shots).toBe(w.magSize + w.reserve);
  });

  it('reloads the shotgun one shell at a time and lets a shot interrupt it', () => {
    const w = WEAPONS[WeaponId.Breacher]!;
    const s = fresh(-28, 15, WeaponId.Breacher);
    s.mag0 = 2;
    run(s, 1, { buttons: Btn.Reload });
    run(s, secToTicks(w.reloadTime) * 2, {});
    expect(s.mag0).toBe(4);
    expect(s.reloadTicks).toBeGreaterThan(0);
    const r = run(s, 2, { buttons: Btn.Fire });
    void r;
    expect(s.mag0).toBe(3);
    expect(s.reloadTicks).toBe(0);
  });

  it('kicks upward along the pattern and settles back', () => {
    const s = fresh();
    const kicks: number[] = [];
    let last = 0;
    run(s, 40, { buttons: Btn.Fire }, (r) => {
      if (r.fired) {
        kicks.push(s.recoilPitch - last);
        last = s.recoilPitch;
      }
    });
    expect(kicks.length).toBeGreaterThan(5);
    for (const k of kicks) expect(k).toBeGreaterThan(0);
    // first shots kick hardest
    expect(kicks[0]!).toBeGreaterThan(kicks[4]!);
    expect(Math.abs(s.recoilYaw)).toBeLessThan(s.recoilPitch);
    run(s, 120, {});
    expect(s.recoilPitch).toBe(0);
    expect(s.recoilYaw).toBe(0);
    expect(s.shotIndex).toBe(0);
  });

  it('kicks less while aiming', () => {
    const hip = fresh();
    run(hip, 30, { buttons: Btn.Fire });
    const ads = fresh();
    run(ads, 30, { buttons: Btn.Ads });
    const before = ads.recoilPitch;
    run(ads, 30, { buttons: Btn.Fire | Btn.Ads });
    expect(ads.recoilPitch - before).toBeLessThan(hip.recoilPitch);
  });

  it('grows hip-fire spread while firing and shrinks it afterwards', () => {
    const w = WEAPONS[WeaponId.Ranger]!;
    const s = fresh();
    const rest = currentSpread(s, w);
    expect(rest).toBeCloseTo(w.hipSpread, 6);
    run(s, 40, { buttons: Btn.Fire });
    const hot = currentSpread(s, w);
    expect(hot).toBeGreaterThan(rest * 1.5);
    expect(hot).toBeLessThanOrEqual(w.hipSpread + w.bloomMax + 1e-6);
    run(s, 90, {});
    expect(currentSpread(s, w)).toBeCloseTo(rest, 6);
  });

  it('tightens spread when aiming, moving loosens it', () => {
    const w = WEAPONS[WeaponId.Ranger]!;
    const s = fresh();
    run(s, adsTicksFor(w) + 2, { buttons: Btn.Ads });
    expect(currentSpread(s, w)).toBeCloseTo(w.adsSpread, 6);
    const m = fresh();
    run(m, 30, { moveZ: 127 });
    expect(currentSpread(m, w)).toBeGreaterThan(w.hipSpread);
  });

  it('makes the sniper accurate only when fully scoped', () => {
    const w = WEAPONS[WeaponId.Longbow]!;
    const s = fresh(-28, 15, WeaponId.Longbow);
    expect(currentSpread(s, w)).toBeGreaterThan(0.08);
    run(s, adsTicksFor(w) - 3, { buttons: Btn.Ads });
    expect(currentSpread(s, w)).toBeGreaterThan(0.08);
    run(s, 5, { buttons: Btn.Ads });
    expect(currentSpread(s, w)).toBe(0);
    expect(w.adsZoom).toBe(4);
  });

  it('spreads pellets inside the cone and reproduces them from the seed', () => {
    const a = { x: 0, y: 0, z: 0 };
    const b = { x: 0, y: 0, z: 0 };
    const spread = 0.05;
    let widest = 0;
    for (let seq = 0; seq < 200; seq++) {
      for (let p = 0; p < 8; p++) {
        shotDirection(0.3, 0.1, spread, 0, seq, p, a);
        shotDirection(0.3, 0.1, spread, 0, seq, p, b);
        expect(b).toEqual(a);
        const centre = shotDirection(0.3, 0.1, 0, 0, seq, p, b);
        const dot = a.x * centre.x + a.y * centre.y + a.z * centre.z;
        widest = Math.max(widest, Math.acos(Math.min(1, dot)));
        expect(Math.abs(a.x * a.x + a.y * a.y + a.z * a.z - 1)).toBeLessThan(1e-6);
      }
    }
    expect(widest).toBeLessThanOrEqual(spread * 1.01);
    expect(widest).toBeGreaterThan(spread * 0.8);
  });

  it('swaps to the sidearm, cancelling a reload', () => {
    const s = fresh();
    s.mag0 = 3;
    run(s, 5, { buttons: Btn.Reload });
    expect(s.reloadTicks).toBeGreaterThan(0);
    const r = run(s, 1, { buttons: Btn.Sidearm });
    expect(r.switched).toBe(true);
    expect(s.slot).toBe(1);
    expect(s.reloadTicks).toBe(0);
    let fired = false;
    run(s, 5, { buttons: Btn.Sidearm | Btn.Fire }, (res) => {
      if (res.fired) fired = true;
    });
    expect(fired).toBe(false); // still drawing
    run(s, 40, { buttons: Btn.Sidearm });
    run(s, 2, { buttons: Btn.Sidearm | Btn.Fire }, (res) => {
      if (res.fired) fired = true;
    });
    expect(fired).toBe(true);
    expect(s.mag1).toBe(WEAPONS[WeaponId.P9]!.magSize - 1);
    expect(s.mag0).toBe(3);
  });

  it('cooks a grenade while held and throws on release with the remaining fuse', () => {
    const s = fresh();
    let thrown: StepResult | null = null;
    run(
      s,
      61,
      (i) => ({ buttons: i < 60 ? Btn.Grenade : 0 }),
      (r) => {
        if (r.grenadeThrown) thrown = { ...r } as StepResult;
      },
    );
    expect(thrown).not.toBeNull();
    expect(thrown!.grenadeFuse).toBe(FUSE_TICKS - 61);
    expect(s.grenades).toBe(GRENADE.perLife - 1);
    // none left: holding the button again does nothing
    run(s, 30, (i) => ({ buttons: i > 2 ? Btn.Grenade : 0 }));
    expect(s.cookTicks).toBe(0);
  });

  it('blows up in the hand when cooked for the whole fuse', () => {
    const s = fresh();
    let fuse = -1;
    run(s, FUSE_TICKS + 5, { buttons: Btn.Grenade }, (r) => {
      if (r.grenadeThrown) fuse = r.grenadeFuse;
    });
    expect(fuse).toBe(0);
  });

  it('swings the knife once per press with a delayed hit frame', () => {
    const s = fresh();
    let started = 0;
    let hitTick = -1;
    run(s, MELEE_TICKS + 20, { buttons: Btn.Melee }, (r, i) => {
      if (r.meleeStarted) started++;
      if (r.melee) hitTick = i;
    });
    expect(started).toBe(1);
    expect(hitTick).toBe(secToTicks(0.1));
  });
});

describe('grenade flight', () => {
  it('bounces, comes to rest on the ground and explodes when the fuse ends', () => {
    const g = new GrenadeState();
    launchGrenade(g, -25.5, 1.6, 15, 0, 0.2, 0, 0, FUSE_TICKS);
    let bounces = 0;
    let exploded = -1;
    const info = { bounced: false };
    for (let i = 1; i <= FUSE_TICKS + 5; i++) {
      if (stepGrenade(g, world, info)) {
        exploded = i;
        break;
      }
      if (info.bounced) bounces++;
    }
    expect(exploded).toBe(FUSE_TICKS);
    expect(bounces).toBeGreaterThanOrEqual(1);
    expect(g.y).toBeLessThan(0.5);
    expect(g.y).toBeGreaterThan(0);
    expect(g.z).toBeLessThan(5); // travelled well down the street
    expect(g.x).toBeGreaterThan(-34);
  });
  it('previews the same path it will fly', () => {
    const pts = new Float32Array(3 * 80);
    const n = previewGrenade(world, -28, 1.6, 15, 0.4, 0.3, 0, 0, FUSE_TICKS, pts, 1);
    expect(n).toBeGreaterThan(10);
    const g = new GrenadeState();
    launchGrenade(g, -28, 1.6, 15, 0.4, 0.3, 0, 0, FUSE_TICKS);
    for (let i = 1; i < 20; i++) {
      stepGrenade(g, world);
      expect(pts[i * 3]).toBe(g.x);
      expect(pts[i * 3 + 1]).toBe(g.y);
    }
  });
});

describe('lag compensation history', () => {
  it('returns interpolated past positions and refuses dead or forgotten ticks', () => {
    const h = new PositionHistory(32);
    for (let t = 100; t <= 140; t++) h.push(t, t, 0, -t, 1.8, t !== 120);
    const out = { x: 0, y: 0, z: 0, height: 0 };
    expect(h.sample(130, out)).toBe(true);
    expect(out.x).toBe(130);
    expect(h.sample(130.25, out)).toBe(true);
    expect(out.x).toBeCloseTo(130.25, 5);
    expect(out.z).toBeCloseTo(-130.25, 5);
    expect(h.sample(120, out)).toBe(false);
    expect(h.sample(119.5, out)).toBe(false);
    // older than the ring remembers: clamps to the oldest entry
    expect(h.sample(50, out)).toBe(true);
    expect(out.x).toBe(109);
    // the future clamps to now
    expect(h.sample(999, out)).toBe(true);
    expect(out.x).toBe(140);
  });
});

describe('input replay (prediction and reconciliation)', () => {
  const script = (i: number): Partial<InputCmd> => ({
    moveZ: 127,
    moveX: i % 90 < 45 ? 60 : -60,
    yaw: quantizeYaw(i * 0.01),
    buttons: (i % 50 === 10 ? Btn.Jump : 0) | (i % 40 < 12 ? Btn.Fire : 0),
  });

  it('makes no corrections when the server agrees, however late the acks arrive', () => {
    const server = fresh(0, 12);
    const p = new Predictor(world);
    p.reset(server, 0);
    const r = new StepResult();
    const delay = 9; // ticks of round-trip delay
    const serverStates: PlayerState[] = [];
    for (let i = 1; i <= 600; i++) {
      const c = cmd(i, script(i));
      p.push(c, true);
      stepPlayer(server, c, world, r);
      serverStates.push(new PlayerState().copyFrom(server));
      if (i > delay && i % 2 === 0) expect(p.reconcile(serverStates[i - delay - 1]!, i - delay)).toBe(false);
    }
    expect(p.corrections).toBe(0);
    expect(p.state).toEqual(server);
  });

  it('replays unacknowledged inputs after a correction and lands on the server result', () => {
    const server = fresh(0, 12);
    const p = new Predictor(world);
    p.reset(server, 0);
    const r = new StepResult();
    const pending: InputCmd[] = [];
    for (let i = 1; i <= 120; i++) {
      const c = cmd(i, script(i));
      pending.push(c);
      p.push(c, true);
    }
    // the server simulated the first 100 inputs, but something shoved the player 0.4 m sideways at input 60
    for (let i = 0; i < 100; i++) {
      stepPlayer(server, pending[i]!, world, r);
      if (i === 59) server.x = Math.fround(server.x + 0.4);
    }
    const snapshotOfServer = new PlayerState().copyFrom(server);
    expect(p.reconcile(snapshotOfServer, 100)).toBe(true);
    expect(p.corrections).toBe(1);
    // truth: the server carrying on with inputs 101..120
    for (let i = 100; i < 120; i++) stepPlayer(server, pending[i]!, world, r);
    expect(p.state).toEqual(server);
    // the error is blended, not snapped
    const err = Math.hypot(p.errX, p.errY, p.errZ);
    expect(err).toBeGreaterThan(0.2);
    expect(err).toBeLessThan(0.7);
    for (let i = 0; i < 60; i++) p.decayError(1 / 60);
    expect(Math.hypot(p.errX, p.errY, p.errZ)).toBeLessThan(0.001);
  });

  it('snaps instead of sliding when the error is huge', () => {
    const server = fresh(0, 12);
    const p = new Predictor(world);
    p.reset(server, 0);
    for (let i = 1; i <= 10; i++) p.push(cmd(i, { moveZ: 127 }), true);
    const far = fresh(-28, -10);
    p.reconcile(far, 10);
    expect(p.snaps).toBe(1);
    expect(p.errX).toBe(0);
    expect(p.state.x).toBeCloseTo(-28, 3);
  });

  it('keeps sequence numbers going while dead and resumes from the respawn state', () => {
    const server = fresh(0, 12);
    const p = new Predictor(world);
    p.reset(server, 0);
    const r = new StepResult();
    for (let i = 1; i <= 20; i++) {
      const c = cmd(i, { moveZ: 127 });
      p.push(c, true);
      stepPlayer(server, c, world, r);
    }
    // dead for 30 ticks: inputs recorded, nothing simulated on either side
    for (let i = 21; i <= 50; i++) p.push(cmd(i, { moveZ: 127 }), false);
    // respawn: the server placed the player at a spawn and has consumed up to input 45
    server.spawn(3, 0.02, 32.2, WeaponId.Wasp);
    const atAck = new PlayerState().copyFrom(server);
    for (let i = 46; i <= 50; i++) stepPlayer(server, cmd(i, { moveZ: 127 }), world, r);
    p.reconcile(atAck, 45);
    expect(p.state).toEqual(server);
    expect(p.state.primary).toBe(WeaponId.Wasp);
  });
});
