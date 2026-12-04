import { TICK_MS } from '../config/game';

/**
 * Estimates the server's tick clock from snapshot arrival times.
 *
 * Each snapshot gives a sample of (server time − local time). Packets that arrive late pull the sample
 * down, never up, so the estimate chases high samples quickly and low ones slowly: it settles near the
 * fastest path and jitter is absorbed by the interpolation delay instead of wobbling the clock.
 */
export class ServerClock {
  private offset = 0;
  private synced = false;

  get ready(): boolean {
    return this.synced;
  }

  onSnapshot(tick: number, nowMs: number): void {
    const sample = tick * TICK_MS - nowMs;
    if (!this.synced) {
      this.offset = sample;
      this.synced = true;
      return;
    }
    const err = sample - this.offset;
    if (err > 250 || err < -500)
      this.offset = sample; // tab was suspended, or the match restarted
    else this.offset += err * (err > 0 ? 0.12 : 0.015);
  }

  /** Estimated server tick (fractional) for a local time. */
  tickAt(nowMs: number): number {
    return (nowMs + this.offset) / TICK_MS;
  }

  reset(): void {
    this.synced = false;
    this.offset = 0;
  }
}
