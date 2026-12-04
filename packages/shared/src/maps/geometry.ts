import type { Prim } from './types';

/** Corner order: bit 0 = +X, bit 1 = +Y, bit 2 = +Z. Triangles wind counter-clockwise seen from outside. */
const BOX_TRIS = [
  2,
  6,
  7,
  2,
  7,
  3, // top
  0,
  1,
  5,
  0,
  5,
  4, // bottom
  1,
  3,
  7,
  1,
  7,
  5, // +X
  0,
  4,
  6,
  0,
  6,
  2, // -X
  4,
  5,
  7,
  4,
  7,
  6, // +Z
  0,
  2,
  3,
  0,
  3,
  1, // -Z
];

/** Transforms a point from a primitive's local frame to the world: pitch about Z, yaw about Y, translate. */
export function primToWorld(
  p: Prim,
  lx: number,
  ly: number,
  lz: number,
  out: { x: number; y: number; z: number },
): void {
  let x = lx;
  let y = ly;
  if (p.pitch !== 0) {
    const c = Math.cos(p.pitch);
    const s = Math.sin(p.pitch);
    x = lx * c - ly * s;
    y = lx * s + ly * c;
  }
  const cy = Math.cos(p.rotY);
  const sy = Math.sin(p.rotY);
  out.x = p.x + x * cy + lz * sy;
  out.y = p.y + y;
  out.z = p.z - x * sy + lz * cy;
}

/**
 * Triangle soup of the collision primitives, for building the navigation mesh (and the debug view).
 * Cylinders become prisms with `cylSides` sides.
 */
export function collisionMesh(
  prims: readonly Prim[],
  cylSides = 10,
): { positions: Float32Array; indices: Uint32Array } {
  const pos: number[] = [];
  const idx: number[] = [];
  const v = { x: 0, y: 0, z: 0 };
  for (const p of prims) {
    if (!p.collide) continue;
    const base = pos.length / 3;
    if (p.shape === 'box') {
      for (let i = 0; i < 8; i++) {
        primToWorld(p, i & 1 ? p.hx : -p.hx, i & 2 ? p.hy : -p.hy, i & 4 ? p.hz : -p.hz, v);
        pos.push(v.x, v.y, v.z);
      }
      for (const t of BOX_TRIS) idx.push(base + t);
    } else {
      const n = cylSides;
      // ring vertices: bottom i, top n + i; centres 2n (bottom), 2n + 1 (top)
      for (const yy of [-p.hy, p.hy])
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          pos.push(p.x + Math.cos(a) * p.hx, p.y + yy, p.z + Math.sin(a) * p.hx);
        }
      pos.push(p.x, p.y - p.hy, p.z, p.x, p.y + p.hy, p.z);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        // angle increases from +X toward +Z, which is clockwise seen from above, so reverse for an upward normal
        idx.push(base + 2 * n + 1, base + n + j, base + n + i); // top
        idx.push(base + 2 * n, base + i, base + j); // bottom
        idx.push(base + i, base + n + i, base + n + j, base + i, base + n + j, base + j); // side
      }
    }
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}
