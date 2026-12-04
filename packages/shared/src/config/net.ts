import { TICK_RATE } from './game';

export const NET = {
  /** Remote players are drawn this far in the past so there are always two snapshots to blend between. */
  interpDelayMs: 100,
  /** The server rewinds hitboxes at most this far when checking a shot. */
  lagCompMaxMs: 200,
  /** Inputs per message. Two ticks per message gives 30 input messages a second. */
  inputBatch: 2,
  /** Inputs a client may bank while its connection stalls. Anything beyond this is discarded. */
  inputBurstTicks: 30,
  /** At most this many queued inputs are simulated for one player in one server tick. */
  maxInputsPerTick: 3,
  /** Inputs older than this many ticks are dropped from a backed-up queue. */
  maxInputQueue: 45,
  /** Snapshots kept for delta baselines, per side. */
  snapshotHistory: 64,
  /** A slot is held this long after a client drops (for example a phone call backgrounding Telegram). */
  reconnectSec: 45,
  /** Ping above this for highPingSec seconds shows the player a warning. */
  highPingMs: 250,
  highPingSec: 10,
  pingIntervalMs: 1000,
  /** Prediction error below this is blended away; above it the view snaps. */
  snapErrorMeters: 2.0,
  /** Seconds over which a prediction error is blended out. */
  errorBlendSec: 0.12,
  /** Hard cap on client messages per second, enforced by the server. */
  maxMessagesPerSecond: 90,
} as const;

export const INTERP_DELAY_TICKS = (NET.interpDelayMs / 1000) * TICK_RATE;
export const LAG_COMP_MAX_TICKS = (NET.lagCompMaxMs / 1000) * TICK_RATE;
