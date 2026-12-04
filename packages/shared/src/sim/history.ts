/** Where a player was on recent ticks, for lag compensation. Fixed-size ring, no allocation after start. */
export class PositionHistory {
  private readonly size: number;
  private readonly ticks: Int32Array;
  private readonly data: Float32Array; // x, y, z, height per entry
  private readonly alive: Uint8Array;
  private head = 0;
  private count = 0;

  constructor(size = 96) {
    this.size = size;
    this.ticks = new Int32Array(size).fill(-1);
    this.data = new Float32Array(size * 4);
    this.alive = new Uint8Array(size);
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.ticks.fill(-1);
  }

  push(tick: number, x: number, y: number, z: number, height: number, alive: boolean): void {
    const i = this.head;
    this.ticks[i] = tick;
    this.data[i * 4] = x;
    this.data[i * 4 + 1] = y;
    this.data[i * 4 + 2] = z;
    this.data[i * 4 + 3] = height;
    this.alive[i] = alive ? 1 : 0;
    this.head = (i + 1) % this.size;
    if (this.count < this.size) this.count++;
  }

  /**
   * Samples the position at a fractional tick. Returns false when the player was not alive then or the
   * time is outside what is remembered.
   */
  sample(tick: number, out: { x: number; y: number; z: number; height: number }): boolean {
    if (this.count === 0) return false;
    const newest = (this.head - 1 + this.size) % this.size;
    const newestTick = this.ticks[newest]!;
    const oldestTick = newestTick - (this.count - 1);
    let t = tick;
    if (t > newestTick) t = newestTick;
    if (t < oldestTick) t = oldestTick;
    const base = Math.floor(t);
    const frac = t - base;
    // entries are pushed once per tick in order, so the index follows directly from the tick
    const i0 = (newest - (newestTick - base) + this.size * 2) % this.size;
    if (this.ticks[i0] !== base || !this.alive[i0]) return false;
    const d = this.data;
    if (frac < 1e-4 || base >= newestTick) {
      out.x = d[i0 * 4]!;
      out.y = d[i0 * 4 + 1]!;
      out.z = d[i0 * 4 + 2]!;
      out.height = d[i0 * 4 + 3]!;
      return true;
    }
    const i1 = (i0 + 1) % this.size;
    if (!this.alive[i1]) return false;
    out.x = d[i0 * 4]! + (d[i1 * 4]! - d[i0 * 4]!) * frac;
    out.y = d[i0 * 4 + 1]! + (d[i1 * 4 + 1]! - d[i0 * 4 + 1]!) * frac;
    out.z = d[i0 * 4 + 2]! + (d[i1 * 4 + 2]! - d[i0 * 4 + 2]!) * frac;
    out.height = d[i0 * 4 + 3]! + (d[i1 * 4 + 3]! - d[i0 * 4 + 3]!) * frac;
    return true;
  }
}
