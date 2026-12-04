import { INTERP_DELAY_TICKS, NET } from '../config/net';
import type { BuiltMap } from '../maps/types';
import { ByteReader, ByteWriter } from '../protocol/bytes';
import { EventBuffer } from '../protocol/events';
import { encodeInputMessage, makeInputMessage } from '../protocol/input';
import {
  DecodeResult,
  FrameRing,
  MatchPhase,
  decodeSnapshot,
  makeSnapshotHeader,
} from '../protocol/snapshot';
import { Btn, copyInput, makeInput, type InputCmd } from '../sim/input';
import { PlayerState, type StepResult } from '../sim/player';
import type { PhysicsWorld } from '../sim/world';
import { ServerClock } from './clock';
import { Interpolator, type RemoteSample } from './interpolation';
import { Predictor } from './prediction';

/**
 * The client half of the netcode for one match, with no rendering and no sockets in it.
 *
 * Feed it the snapshot bytes as they arrive and one input per fixed tick; it predicts the local player,
 * keeps the history other players are drawn from, and hands back the input messages to send. The game
 * client, the headless test players and the netcode harness all run this same class.
 */
export class NetSession {
  readonly ring = new FrameRing(NET.snapshotHistory);
  readonly interp: Interpolator;
  readonly clock = new ServerClock();
  readonly predictor: Predictor;
  /** Header of the newest snapshot. */
  readonly header = makeSnapshotHeader();
  /** Events decoded since the owner last cleared this. */
  readonly events = new EventBuffer();
  /** The local player's state as last reported by the server. */
  readonly serverState = new PlayerState();

  /** True once the first snapshot has arrived. No input is produced before that. */
  ready = false;
  /** Whether the local player is alive, by the newest snapshot. */
  alive = false;
  /** Set when the local player goes from dead (or absent) to alive. The owner clears it. */
  spawned = false;
  /** Set when the local player goes from alive to dead. The owner clears it. */
  died = false;
  /** Newest snapshot tick received: what we confirm to the server. */
  ackTick = 0;

  // traffic counters, for the debug overlay and the harness
  bytesIn = 0;
  bytesOut = 0;
  snapshots = 0;
  messagesOut = 0;
  missingBaselines = 0;
  malformed = 0;

  private readonly reader = new ByteReader();
  private readonly writer = new ByteWriter(256);
  private readonly msg = makeInputMessage();
  private readonly sim = makeInput();
  private pending = 0;

  constructor(
    readonly map: BuiltMap,
    world: PhysicsWorld,
    /** The local player's slot. */
    readonly slot: number,
  ) {
    this.interp = new Interpolator(this.ring, map.bounds);
    this.predictor = new Predictor(world);
  }

  /** Takes one snapshot message. `data` is read at once and not kept. */
  receive(data: Uint8Array, nowMs: number): DecodeResult {
    this.bytesIn += data.byteLength;
    this.reader.reset(data);
    const h = this.header;
    const res = decodeSnapshot(
      this.reader,
      h,
      this.serverState,
      this.ring,
      this.slot,
      this.events,
      this.map.bounds,
    );
    if (res === DecodeResult.MissingBaseline) {
      // confirm nothing, so the server falls back to a full snapshot
      this.missingBaselines++;
      this.ackTick = 0;
      return res;
    }
    if (res !== DecodeResult.Ok) {
      this.malformed++;
      return res;
    }
    this.snapshots++;
    this.ackTick = h.tick;
    this.clock.onSnapshot(h.tick, nowMs);
    this.interp.onSnapshot(h.tick);

    const alive = h.ownPresent && h.ownAlive;
    if (alive) {
      // the first snapshot, a respawn and a reconnect all come through here: the predictor adopts the
      // server's state and carries on from the input the server last used
      this.predictor.reconcile(this.serverState, h.ackSeq);
      if (!this.alive) this.spawned = true;
    } else if (this.alive) {
      this.died = true;
    }
    if (!this.ready) {
      if (h.ackSeq > this.predictor.seq) this.predictor.seq = h.ackSeq;
      this.ready = true;
    }
    this.alive = alive;
    return res;
  }

  /**
   * Runs one client tick with the given controls. The sequence number is assigned here. Returns what
   * the tick did, for sounds and effects, or null before the first snapshot.
   */
  step(cmd: InputCmd, _nowMs: number): StepResult | null {
    if (!this.ready) return null;
    cmd.seq = this.predictor.seq + 1;
    // the server ignores movement and fire until the countdown ends, so the prediction must too
    let sim = cmd;
    if (this.header.phase === MatchPhase.Countdown) {
      sim = copyInput(this.sim, cmd);
      sim.moveX = 0;
      sim.moveZ = 0;
      sim.buttons = cmd.buttons & Btn.Sidearm;
    }
    const playing = this.header.phase !== MatchPhase.Ended;
    const res = this.predictor.push(sim, this.alive && playing);
    if (this.pending < this.msg.cmds.length) copyInput(this.msg.cmds[this.pending++]!, cmd);
    return res;
  }

  /**
   * Returns the next input message to send, or null when a batch is not due yet. The returned bytes are
   * only valid until the next call.
   */
  takeOutgoing(nowMs: number): Uint8Array | null {
    if (this.pending < NET.inputBatch) return null;
    const m = this.msg;
    m.ackTick = this.ackTick;
    m.interpTick = Math.max(0, this.renderTick(nowMs));
    m.count = this.pending;
    this.pending = 0;
    this.writer.reset();
    encodeInputMessage(this.writer, m);
    const bytes = this.writer.bytes();
    this.bytesOut += bytes.byteLength;
    this.messagesOut++;
    return bytes;
  }

  /** The (fractional) server tick other players are drawn at right now. */
  renderTick(nowMs: number): number {
    if (!this.clock.ready) return 0;
    const t = this.clock.tickAt(nowMs) - INTERP_DELAY_TICKS;
    const newest = this.interp.newestTick;
    return t > newest ? newest : t;
  }

  /** Where another player is drawn right now. */
  sampleRemote(slot: number, nowMs: number, out: RemoteSample): boolean {
    return this.interp.sample(this.renderTick(nowMs), slot, out);
  }
}
