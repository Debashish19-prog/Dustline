import { NET } from '../config/net';
import { copyInput, makeInput, type InputCmd } from '../sim/input';
import { PlayerState, StepResult, stepPlayer } from '../sim/player';
import type { PhysicsWorld } from '../sim/world';

const HISTORY = 256;

/**
 * Client-side prediction with server reconciliation.
 *
 * Every input is simulated locally the moment it is sampled, and remembered together with the state it
 * produced. When the server reports the state it reached after input N, that is compared with what was
 * predicted for N. Almost always they agree and nothing happens. When they differ, the client rewinds to
 * the server's state, replays the inputs the server has not seen yet, and blends the visible difference
 * away over a few frames instead of snapping.
 */
export class Predictor {
  /** Predicted state after the newest input. */
  readonly state = new PlayerState();
  /** State one tick earlier, for drawing between ticks. */
  readonly prev = new PlayerState();
  /** Result of the newest locally simulated tick. */
  readonly result = new StepResult();
  /** Sequence number of the newest input. */
  seq = 0;
  /** Visual offset still being blended out after a correction. */
  errX = 0;
  errY = 0;
  errZ = 0;

  // metrics, for the debug overlay and the netcode harness
  corrections = 0;
  snaps = 0;
  lastErr = 0;
  maxErr = 0;
  sumErr = 0;
  reconciles = 0;

  private readonly cmds: InputCmd[] = [];
  private readonly states: PlayerState[] = [];
  private readonly simulated = new Uint8Array(HISTORY);
  private readonly scratch = new StepResult();
  private oldest = 1;

  constructor(private readonly world: PhysicsWorld) {
    for (let i = 0; i < HISTORY; i++) {
      this.cmds.push(makeInput());
      this.states.push(new PlayerState());
    }
  }

  /** Starts over from an authoritative state (first spawn, reconnect). */
  reset(server: PlayerState, seq: number): void {
    this.state.copyFrom(server);
    this.prev.copyFrom(server);
    this.seq = seq;
    this.oldest = seq + 1;
    this.errX = this.errY = this.errZ = 0;
  }

  /**
   * Records the next input and, when `simulate` is set, predicts its effect. Dead players keep recording
   * inputs without simulating so sequence numbers stay continuous. Returns this tick's result.
   */
  push(cmd: InputCmd, simulate: boolean): StepResult {
    this.seq = cmd.seq;
    const i = cmd.seq % HISTORY;
    copyInput(this.cmds[i]!, cmd);
    this.prev.copyFrom(this.state);
    if (simulate) stepPlayer(this.state, cmd, this.world, this.result);
    else this.result.reset();
    this.states[i]!.copyFrom(this.state);
    this.simulated[i] = simulate ? 1 : 0;
    if (this.seq - this.oldest >= HISTORY) this.oldest = this.seq - HISTORY + 1;
    return this.result;
  }

  /**
   * Applies the server's state for input `ackSeq`. Returns true when the prediction had to be corrected.
   */
  reconcile(server: PlayerState, ackSeq: number): boolean {
    this.reconciles++;
    if (ackSeq > this.seq || ackSeq < this.oldest - 1 || this.seq - ackSeq >= HISTORY) {
      // nothing usable to compare against: adopt the server's word outright
      const far = ackSeq > this.seq;
      this.state.copyFrom(server);
      this.prev.copyFrom(server);
      if (far) this.seq = ackSeq;
      this.oldest = ackSeq + 1;
      this.errX = this.errY = this.errZ = 0;
      return true;
    }
    if (ackSeq >= this.oldest) {
      const i = ackSeq % HISTORY;
      if (this.simulated[i] && this.states[i]!.matches(server)) {
        this.oldest = ackSeq + 1;
        return false;
      }
    }

    const oldX = this.state.x;
    const oldY = this.state.y;
    const oldZ = this.state.z;
    this.state.copyFrom(server);
    this.prev.copyFrom(server);
    for (let s = ackSeq + 1; s <= this.seq; s++) {
      const i = s % HISTORY;
      this.prev.copyFrom(this.state);
      stepPlayer(this.state, this.cmds[i]!, this.world, this.scratch);
      this.states[i]!.copyFrom(this.state);
      this.simulated[i] = 1;
    }
    this.oldest = ackSeq + 1;

    const ex = oldX - this.state.x;
    const ey = oldY - this.state.y;
    const ez = oldZ - this.state.z;
    const err = Math.sqrt(ex * ex + ey * ey + ez * ez);
    this.lastErr = err;
    if (err < 1e-4) return false;
    this.corrections++;
    this.sumErr += err;
    if (err > this.maxErr) this.maxErr = err;
    if (err > NET.snapErrorMeters) {
      this.snaps++;
      this.errX = this.errY = this.errZ = 0;
    } else {
      this.errX += ex;
      this.errY += ey;
      this.errZ += ez;
    }
    return true;
  }

  /** Shrinks the visual error. Call once per rendered frame. */
  decayError(dtSec: number): void {
    const keep = Math.exp(-dtSec / (NET.errorBlendSec / 3));
    this.errX *= keep;
    this.errY *= keep;
    this.errZ *= keep;
    if (this.errX * this.errX + this.errY * this.errY + this.errZ * this.errZ < 1e-8)
      this.errX = this.errY = this.errZ = 0;
  }
}
