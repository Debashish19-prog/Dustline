import { describe, expect, it } from 'vitest';
import { WeaponId } from '../config/weapons';
import { getMap } from '../maps';
import { Surface } from '../maps/types';
import { ByteReader, ByteWriter } from '../protocol/bytes';
import { EventBuffer, Ev, HIT_KILLED, NO_PLAYER, snapPos, snapVel } from '../protocol/events';
import { decodeInputMessage, encodeInputMessage, makeInputMessage } from '../protocol/input';
import {
  DecodeResult,
  EntFlag,
  EntityFrame,
  FrameRing,
  MatchPhase,
  decodeSnapshot,
  encodeSnapshot,
  makeSnapshotHeader,
} from '../protocol/snapshot';
import { PLAYER_STATE_BYTES, decodePlayerState, encodePlayerState } from '../protocol/state';
import { Btn } from '../sim/input';
import { PlayerState } from '../sim/player';
import { dequantizePitch, dequantizeYaw, quantizePitch, quantizeYaw } from '../math/util';

const bounds = getMap('dust-yard').bounds;

describe('input messages', () => {
  it('round-trips a batch', () => {
    const m = makeInputMessage();
    m.ackTick = 123456;
    m.interpTick = 123450.515625;
    m.count = 2;
    Object.assign(m.cmds[0]!, {
      seq: 9001,
      moveX: -127,
      moveZ: 64,
      yaw: 65535,
      pitch: 1,
      buttons: Btn.Fire | Btn.Sidearm,
    });
    Object.assign(m.cmds[1]!, { seq: 9002, moveX: 5, moveZ: -127, yaw: 0, pitch: 40000, buttons: Btn.Jump });
    const w = new ByteWriter();
    encodeInputMessage(w, m);
    expect(w.pos).toBe(13 + 16);
    const out = makeInputMessage();
    expect(decodeInputMessage(new ByteReader().reset(w.bytes()), out)).toBe(true);
    expect(out.ackTick).toBe(123456);
    expect(out.interpTick).toBe(123450.515625);
    expect(out.count).toBe(2);
    expect(out.cmds[0]).toEqual(m.cmds[0]);
    expect(out.cmds[1]).toEqual(m.cmds[1]);
  });
  it('rejects malformed input instead of throwing', () => {
    const out = makeInputMessage();
    expect(decodeInputMessage(new ByteReader().reset(new Uint8Array(3)), out)).toBe(false);
    const w = new ByteWriter();
    w.u32(1);
    w.u32(1);
    w.u32(1);
    w.u8(200);
    expect(decodeInputMessage(new ByteReader().reset(w.bytes()), out)).toBe(false);
    const w2 = new ByteWriter();
    w2.u32(1);
    w2.u32(1);
    w2.u32(1);
    w2.u8(2);
    w2.u32(0);
    expect(decodeInputMessage(new ByteReader().reset(w2.bytes()), out)).toBe(false);
  });
  it('quantises view angles to 16 bits and back', () => {
    for (const yaw of [0, 1, 3.14159, 6.2, -0.5, 7.5]) {
      const back = dequantizeYaw(quantizeYaw(yaw));
      const wrapped = ((yaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      const diff = Math.abs(back - wrapped);
      expect(Math.min(diff, Math.PI * 2 - diff)).toBeLessThan(0.0001);
    }
    for (const p of [-1.5, -0.3, 0, 0.7, 1.5]) expect(dequantizePitch(quantizePitch(p))).toBeCloseTo(p, 4);
  });
});

describe('player state', () => {
  it('round-trips exactly', () => {
    const s = new PlayerState();
    s.spawn(12.345678, 3.2, -30.000123, WeaponId.Anvil);
    Object.assign(s, {
      vx: Math.fround(4.4),
      vy: Math.fround(-9.81),
      vz: Math.fround(0.001),
      grounded: false,
      crouched: true,
      sprinting: true,
      crouchTicks: 7,
      slot: 1,
      switchTicks: 13,
      mag0: 80,
      mag1: 3,
      reserve0: 160,
      reserve1: 48,
      fireCd: Math.fround(3.235),
      reloadTicks: 270,
      fireQueued: 4,
      recoilPitch: Math.fround(0.0423),
      recoilYaw: Math.fround(-0.0071),
      bloom: Math.fround(0.021),
      shotIndex: 9,
      sinceShot: 1000,
      shotSeq: 65535,
      adsTicks: 12,
      grenades: 1,
      cookTicks: 149,
      meleeTicks: 27,
      buttons: Btn.Fire | Btn.Ads | Btn.Sidearm,
    });
    const w = new ByteWriter();
    encodePlayerState(w, s);
    expect(w.pos).toBe(PLAYER_STATE_BYTES);
    const back = new PlayerState();
    decodePlayerState(new ByteReader().reset(w.bytes()), back);
    expect(back).toEqual(s);
    expect(back.matches(s, 0)).toBe(true);
  });
});

function fillFrame(f: EntityFrame, tick: number, shift = 0): void {
  f.tick = tick;
  f.present = 0;
  for (let slot = 0; slot < 6; slot++) {
    f.set(
      slot,
      bounds,
      -20 + slot * 7 + shift,
      slot === 3 ? 6.2 : 0,
      10 - slot * 5,
      quantizeYaw(slot + shift),
      quantizePitch(0.1 * slot),
      100 - slot * 9,
      EntFlag.Alive | (slot % 2 ? EntFlag.Red : 0) | (slot === 2 ? EntFlag.Crouched : 0),
      slot === 5 ? WeaponId.P9 : WeaponId.Ranger,
    );
  }
}

describe('snapshots', () => {
  it('round-trips a full snapshot with the own player and events', () => {
    const frame = new EntityFrame();
    fillFrame(frame, 600);
    const h = makeSnapshotHeader();
    Object.assign(h, {
      tick: 600,
      ackSeq: 4242,
      phase: MatchPhase.Playing,
      scoreBlue: 23,
      scoreRed: 19,
      timeLeft: 462,
      ownPresent: true,
      ownAlive: true,
      ownProtected: true,
      ownHealth: 71.2,
      ownRespawnTicks: 0,
    });
    const own = new PlayerState();
    own.spawn(1, 0, 2, WeaponId.Wasp);
    const events = new EventBuffer();
    const shot = events.add(Ev.Shot);
    shot.a = 4;
    shot.b = WeaponId.Breacher;
    shot.n = 2;
    shot.pts.set([1, 2, 3, -10, 0.5, 20]);
    shot.surf.set([Surface.Wood, Surface.Flesh]);
    const hit = events.add(Ev.Hit);
    Object.assign(hit, { a: 1, b: 2, c: 52, d: 1 | HIT_KILLED, x: 5, y: 1.6, z: -5 });
    const kill = events.add(Ev.Kill);
    Object.assign(kill, { a: 1, b: 2, c: WeaponId.Ranger, d: 1, e: 37, f: NO_PLAYER });
    const nade = events.add(Ev.GrenadeThrow);
    Object.assign(nade, { a: 3, b: 0, c: 120, x: 1, y: 1.5, z: 1, vx: 10.5, vy: 4.25, vz: -8 });
    events.add(Ev.Spawn).a = 5;

    const w = new ByteWriter();
    encodeSnapshot(w, h, own, frame, null, 2, events, bounds);

    const ring = new FrameRing(64);
    const h2 = makeSnapshotHeader();
    const own2 = new PlayerState();
    const ev2 = new EventBuffer();
    expect(decodeSnapshot(new ByteReader().reset(w.bytes()), h2, own2, ring, 2, ev2, bounds)).toBe(
      DecodeResult.Ok,
    );
    expect(h2).toEqual({ ...h, ownHealth: 72 });
    expect(own2).toEqual(own);
    const got = ring.get(600)!;
    expect(got.present).toBe(frame.present);
    for (let slot = 0; slot < 6; slot++) {
      if (slot === 2) continue; // own slot is carried separately
      for (let k = 0; k < 8; k++) expect(got.data[slot * 8 + k]).toBe(frame.data[slot * 8 + k]);
    }
    // the shooter is slot 4 and the hit is between 1 and 2, so receiver 2 sees everything
    expect(ev2.count).toBe(5);
    expect(ev2.items[0]!.n).toBe(2);
    expect(ev2.items[0]!.pts[3]).toBeCloseTo(-10, 2);
    expect(ev2.items[0]!.surf[1]).toBe(Surface.Flesh);
    expect(ev2.items[1]!.d).toBe(1 | HIT_KILLED);
    expect(ev2.items[2]!.e).toBe(37);
    expect(ev2.items[3]!.vx).toBeCloseTo(10.5, 2);
  });

  it('hides hits from bystanders and shots from the shooter', () => {
    const frame = new EntityFrame();
    fillFrame(frame, 10);
    const events = new EventBuffer();
    const shot = events.add(Ev.Shot);
    shot.a = 4;
    shot.n = 1;
    Object.assign(events.add(Ev.Hit), { a: 4, b: 2, c: 20, d: 0 });
    const decodeFor = (slot: number) => {
      const w = new ByteWriter();
      const h = makeSnapshotHeader();
      h.tick = 10;
      encodeSnapshot(w, h, null, frame, null, slot, events, bounds);
      const ev = new EventBuffer();
      decodeSnapshot(
        new ByteReader().reset(w.bytes()),
        makeSnapshotHeader(),
        new PlayerState(),
        new FrameRing(8),
        slot,
        ev,
        bounds,
      );
      return ev.items.slice(0, ev.count).map((e) => e.type);
    };
    expect(decodeFor(4)).toEqual([Ev.Hit]);
    expect(decodeFor(2)).toEqual([Ev.Shot, Ev.Hit]);
    expect(decodeFor(0)).toEqual([Ev.Shot]);
  });

  it('delta-encodes against an acknowledged baseline and reproduces the frame', () => {
    const server = new FrameRing(64);
    const client = new FrameRing(64);
    const none = new EventBuffer();
    const send = (tick: number, baseTick: number, mutate?: (f: EntityFrame) => void): number => {
      const f = server.claim(tick);
      fillFrame(f, tick);
      mutate?.(f);
      const h = makeSnapshotHeader();
      h.tick = tick;
      const w = new ByteWriter();
      encodeSnapshot(w, h, null, f, server.get(baseTick), 7, none, bounds);
      const res = decodeSnapshot(
        new ByteReader().reset(w.bytes()),
        makeSnapshotHeader(),
        new PlayerState(),
        client,
        7,
        new EventBuffer(),
        bounds,
      );
      expect(res).toBe(DecodeResult.Ok);
      expect(client.get(tick)!.present).toBe(f.present);
      const got = client.get(tick)!;
      for (let slot = 0; slot < 8; slot++) {
        if (!f.has(slot)) continue;
        expect(Array.from(got.data.subarray(slot * 8, slot * 8 + 8)), `slot ${slot} at tick ${tick}`).toEqual(
          Array.from(f.data.subarray(slot * 8, slot * 8 + 8)),
        );
      }
      return w.pos;
    };
    const full = send(2, 0);
    const still = send(4, 2);
    expect(still).toBeLessThan(20);
    expect(full).toBeGreaterThan(80);
    // one player turns: only their angles travel
    const turned = send(6, 4, (f) => {
      f.data[1 * 8 + 3] = 1234;
    });
    expect(turned).toBe(still + 1 + 4);
    // a player appears and another leaves
    send(8, 6, (f) => {
      f.present &= ~(1 << 0);
      f.set(6, bounds, 1, 2, 3, 4, 5, 60, EntFlag.Alive, WeaponId.Wasp);
    });
    // baseline older than the previous snapshot still works
    send(10, 6);
  });

  it('asks for a full snapshot when the baseline is gone', () => {
    const server = new FrameRing(64);
    const f0 = server.claim(2);
    fillFrame(f0, 2);
    const f1 = server.claim(4);
    fillFrame(f1, 4, 1);
    const h = makeSnapshotHeader();
    h.tick = 4;
    const w = new ByteWriter();
    encodeSnapshot(w, h, null, f1, f0, 7, new EventBuffer(), bounds);
    const res = decodeSnapshot(
      new ByteReader().reset(w.bytes()),
      makeSnapshotHeader(),
      new PlayerState(),
      new FrameRing(64),
      7,
      new EventBuffer(),
      bounds,
    );
    expect(res).toBe(DecodeResult.MissingBaseline);
  });

  it('stays inside the bandwidth budget for a busy 8-player tick', () => {
    const server = new FrameRing(64);
    let bytes = 0;
    const events = new EventBuffer();
    for (let i = 1; i <= 30; i++) {
      const tick = i * 2;
      const f = server.claim(tick);
      f.present = 0;
      for (let slot = 0; slot < 8; slot++)
        f.set(
          slot,
          bounds,
          slot * 3 + i * 0.1,
          0,
          i * 0.2 - slot,
          quantizeYaw(i * 0.05 + slot),
          quantizePitch(0.01 * i),
          100 - i,
          EntFlag.Alive,
          0,
        );
      events.clear();
      // everyone firing an automatic weapon: about one shot per player per snapshot
      for (let slot = 1; slot < 8; slot++) {
        const e = events.add(Ev.Shot);
        e.a = slot;
        e.b = WeaponId.Wasp;
        e.n = 1;
      }
      const h = makeSnapshotHeader();
      h.tick = tick;
      h.ownPresent = true;
      h.ownAlive = true;
      h.ownHealth = 100;
      const w = new ByteWriter();
      encodeSnapshot(w, h, new PlayerState(), f, server.get(tick - 2), 0, events, bounds);
      bytes += w.pos + 8; // plus WebSocket and Colyseus framing
    }
    // one second of snapshots
    expect(bytes).toBeLessThan(15_000);
    expect(bytes).toBeLessThan(8_000);
  });

  it('snaps positions and velocities to wire precision', () => {
    const x = snapPos(12.3456789, bounds.minX, bounds.maxX);
    expect(snapPos(x, bounds.minX, bounds.maxX)).toBe(x);
    expect(Math.abs(x - 12.3456789)).toBeLessThan(0.001);
    const v = snapVel(16.98765);
    expect(snapVel(v)).toBe(v);
  });
});
