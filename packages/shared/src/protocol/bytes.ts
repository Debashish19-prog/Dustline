/** Minimal little-endian binary reader and writer over reusable buffers. No allocation per message. */

export class ByteWriter {
  private buf: ArrayBuffer;
  private view: DataView;
  private u8arr: Uint8Array;
  pos = 0;

  constructor(capacity = 2048) {
    this.buf = new ArrayBuffer(capacity);
    this.view = new DataView(this.buf);
    this.u8arr = new Uint8Array(this.buf);
  }

  reset(): this {
    this.pos = 0;
    return this;
  }

  private ensure(n: number): void {
    if (this.pos + n <= this.buf.byteLength) return;
    let cap = this.buf.byteLength * 2;
    while (cap < this.pos + n) cap *= 2;
    const next = new ArrayBuffer(cap);
    new Uint8Array(next).set(this.u8arr.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(next);
    this.u8arr = new Uint8Array(next);
  }

  u8(v: number): void {
    this.ensure(1);
    this.view.setUint8(this.pos, v);
    this.pos += 1;
  }
  i8(v: number): void {
    this.ensure(1);
    this.view.setInt8(this.pos, v);
    this.pos += 1;
  }
  u16(v: number): void {
    this.ensure(2);
    this.view.setUint16(this.pos, v, true);
    this.pos += 2;
  }
  i16(v: number): void {
    this.ensure(2);
    this.view.setInt16(this.pos, v, true);
    this.pos += 2;
  }
  u32(v: number): void {
    this.ensure(4);
    this.view.setUint32(this.pos, v >>> 0, true);
    this.pos += 4;
  }
  f32(v: number): void {
    this.ensure(4);
    this.view.setFloat32(this.pos, v, true);
    this.pos += 4;
  }
  /** Overwrites a byte written earlier (for counts known only afterwards). */
  patchU8(at: number, v: number): void {
    this.view.setUint8(at, v);
  }

  /** A view of what has been written. Valid only until the next reset; copy it if it must outlive that. */
  bytes(): Uint8Array {
    return this.u8arr.subarray(0, this.pos);
  }

  /** A standalone copy of what has been written. */
  toBytes(): Uint8Array {
    return this.u8arr.slice(0, this.pos);
  }
}

export class ByteReader {
  private view: DataView = new DataView(new ArrayBuffer(0));
  pos = 0;
  length = 0;

  /** Points the reader at a message. Accepts anything a WebSocket or Colyseus hands over. */
  reset(data: ArrayBuffer | ArrayBufferView | ArrayLike<number>): this {
    if (data instanceof ArrayBuffer) {
      this.view = new DataView(data);
    } else if (ArrayBuffer.isView(data)) {
      this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    } else {
      const copy = Uint8Array.from(data);
      this.view = new DataView(copy.buffer);
    }
    this.pos = 0;
    this.length = this.view.byteLength;
    return this;
  }

  get remaining(): number {
    return this.length - this.pos;
  }

  u8(): number {
    const v = this.view.getUint8(this.pos);
    this.pos += 1;
    return v;
  }
  i8(): number {
    const v = this.view.getInt8(this.pos);
    this.pos += 1;
    return v;
  }
  u16(): number {
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }
  i16(): number {
    const v = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return v;
  }
  u32(): number {
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }
  f32(): number {
    const v = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    return v;
  }
}
