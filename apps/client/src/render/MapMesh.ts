/**
 * Turns a map's primitives into a handful of meshes: everything that shares a material is merged into
 * one piece of geometry, so the whole static world draws in a few dozen calls however many props it has.
 */
import type { BuiltMap, MaterialId, Prim } from '@dustline/shared';
import * as THREE from 'three';
import type { TextureLibrary } from './textures';

/** Sides of tall solids get an extra row of vertices this far up, to hold the contact shading. */
const AO_BAND = 0.55;
const AO_FLOOR = 0.56;
const AO_UNDERSIDE = 0.5;

class Batch {
  readonly pos: number[] = [];
  readonly nrm: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];

  constructor(
    readonly mat: MaterialId,
    readonly castShadow: boolean,
    readonly tile: number,
  ) {}

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, shade: number): number {
    const i = this.pos.length / 3;
    this.pos.push(x, y, z);
    this.nrm.push(nx, ny, nz);
    this.uv.push(u, v);
    this.col.push(shade, shade, shade);
    return i;
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d);
  }
}

function hash01(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

const tmp = { x: 0, y: 0, z: 0 };
const tmpN = { x: 0, y: 0, z: 0 };

/** Local to world for a point of a primitive (pitch about local Z, then yaw, then translate). */
function toWorld(p: Prim, cp: number, sp: number, cy: number, sy: number, lx: number, ly: number, lz: number, out: typeof tmp): void {
  const x = lx * cp - ly * sp;
  const y = lx * sp + ly * cp;
  out.x = p.x + x * cy + lz * sy;
  out.y = p.y + y;
  out.z = p.z - x * sy + lz * cy;
}

function dirToWorld(cp: number, sp: number, cy: number, sy: number, lx: number, ly: number, lz: number, out: typeof tmp): void {
  const x = lx * cp - ly * sp;
  const y = lx * sp + ly * cp;
  out.x = x * cy + lz * sy;
  out.y = y;
  out.z = -x * sy + lz * cy;
}

function addBox(b: Batch, p: Prim, tint: number): void {
  const cp = Math.cos(p.pitch);
  const sp = Math.sin(p.pitch);
  const cy = Math.cos(p.rotY);
  const sy = Math.sin(p.rotY);
  const { hx, hy, hz } = p;
  const t = b.tile;
  const height = hy * 2;
  // slabs and thin things are lit evenly; anything with real height is darker where it meets the ground
  const banded = height > AO_BAND * 2;
  const low = height > 0.4 ? AO_FLOOR : 1;
  const off = hash01(p.x, p.z) * 7;

  const side = (nx: number, nz: number, ax: number, az: number, half: number): void => {
    // a vertical face with outward normal (nx, 0, nz), spanning `half` either way along (ax, 0, az)
    dirToWorld(cp, sp, cy, sy, nx, 0, nz, tmpN);
    const ox = nx * hx;
    const oz = nz * hz;
    const rows = banded ? [-hy, -hy + AO_BAND, hy] : [-hy, hy];
    const shades = banded ? [low, 1, 1] : [low, 1];
    let prevL = -1;
    let prevR = -1;
    for (let r = 0; r < rows.length; r++) {
      const ly = rows[r]!;
      const s = shades[r]! * tint;
      toWorld(p, cp, sp, cy, sy, ox - ax * half, ly, oz - az * half, tmp);
      const l = b.vertex(tmp.x, tmp.y, tmp.z, tmpN.x, tmpN.y, tmpN.z, (off - half) / t, tmp.y / t, s);
      toWorld(p, cp, sp, cy, sy, ox + ax * half, ly, oz + az * half, tmp);
      const rgt = b.vertex(tmp.x, tmp.y, tmp.z, tmpN.x, tmpN.y, tmpN.z, (off + half) / t, tmp.y / t, s);
      if (r > 0) b.quad(prevL, prevR, rgt, l);
      prevL = l;
      prevR = rgt;
    }
  };
  // the tangent is chosen so that tangent x up points out of the face, which keeps the winding outward
  side(1, 0, 0, -1, hz);
  side(-1, 0, 0, 1, hz);
  side(0, 1, 1, 0, hx);
  side(0, -1, -1, 0, hx);

  const cap = (ly: number, ny: number, shadeK: number): void => {
    dirToWorld(cp, sp, cy, sy, 0, ny, 0, tmpN);
    const v: number[] = [];
    // counter-clockwise seen from the side the normal points to
    const corners = ny > 0 ? [-1, -1, -1, 1, 1, 1, 1, -1] : [-1, -1, 1, -1, 1, 1, -1, 1];
    for (let i = 0; i < 4; i++) {
      toWorld(p, cp, sp, cy, sy, corners[i * 2]! * hx, ly, corners[i * 2 + 1]! * hz, tmp);
      // planar world mapping, so floors made of several pieces tile without a seam
      v.push(b.vertex(tmp.x, tmp.y, tmp.z, tmpN.x, tmpN.y, tmpN.z, tmp.x / t, tmp.z / t, shadeK * tint));
    }
    b.quad(v[0]!, v[1]!, v[2]!, v[3]!);
  };
  cap(hy, 1, 1);
  cap(-hy, -1, AO_UNDERSIDE);
}

function addCyl(b: Batch, p: Prim, tint: number): void {
  const r = p.hx;
  const hy = p.hy;
  const n = r > 0.8 ? 18 : r > 0.25 ? 12 : 8;
  const t = b.tile;
  const circumference = Math.PI * 2 * r;
  const low = hy * 2 > 0.4 ? AO_FLOOR : 1;
  const ring: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const u = ((i / n) * circumference) / t;
    const bottom = b.vertex(p.x + c * r, p.y - hy, p.z + s * r, c, 0, s, u, (p.y - hy) / t, low * tint);
    const top = b.vertex(p.x + c * r, p.y + hy, p.z + s * r, c, 0, s, u, (p.y + hy) / t, tint);
    ring.push(bottom, top);
  }
  for (let i = 0; i < n; i++) {
    const b0 = ring[i * 2]!;
    const t0 = ring[i * 2 + 1]!;
    const b1 = ring[i * 2 + 2]!;
    const t1 = ring[i * 2 + 3]!;
    // angle grows from +X toward +Z: clockwise seen from above
    b.quad(b0, t0, t1, b1);
  }
  for (const [y, ny, k] of [
    [p.y + hy, 1, 1],
    [p.y - hy, -1, AO_UNDERSIDE],
  ] as const) {
    const centre = b.vertex(p.x, y, p.z, 0, ny, 0, p.x / t, p.z / t, k * tint);
    const first = b.pos.length / 3;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = p.x + Math.cos(a) * r;
      const z = p.z + Math.sin(a) * r;
      b.vertex(x, y, z, 0, ny, 0, x / t, z / t, k * tint);
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (ny > 0) b.idx.push(centre, first + j, first + i);
      else b.idx.push(centre, first + i, first + j);
    }
  }
}

export interface MapMeshOptions {
  shadows: boolean;
  envIntensity: number;
  /** Cheaper diffuse-only shading, for the Low preset. */
  simple: boolean;
}

export interface MapMeshes {
  group: THREE.Group;
  triangles: number;
  drawCalls: number;
  dispose(): void;
}

export function buildMapMeshes(map: BuiltMap, textures: TextureLibrary, opts: MapMeshOptions): MapMeshes {
  const batches = new Map<string, Batch>();
  let index = 0;
  for (const p of map.prims) {
    index++;
    if (!p.render) continue;
    const cast = opts.shadows && !p.noShadow && p.mat !== 'water';
    const key = `${p.mat}|${cast ? 1 : 0}`;
    let b = batches.get(key);
    if (!b) {
      b = new Batch(p.mat, cast, textures.lookFor(p.mat).tile);
      batches.set(key, b);
    }
    // a few percent of brightness variation between neighbouring pieces breaks up flat walls
    const tint = 0.95 + hash01(index * 1.37, p.y + 3.1) * 0.1;
    if (p.shape === 'box') addBox(b, p, tint);
    else addCyl(b, p, tint);
  }

  const group = new THREE.Group();
  group.name = `map:${map.id}`;
  const materials = new Map<MaterialId, THREE.Material>();
  const geometries: THREE.BufferGeometry[] = [];
  let triangles = 0;
  for (const b of batches.values()) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.nrm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
    geo.setIndex(b.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(b.idx, 1) : new THREE.Uint16BufferAttribute(b.idx, 1));
    geo.computeBoundingSphere();
    geometries.push(geo);
    triangles += b.idx.length / 3;

    let mat = materials.get(b.mat);
    if (!mat) {
      const look = textures.lookFor(b.mat);
      if (opts.simple) {
        mat = new THREE.MeshLambertMaterial({
          map: look.color,
          vertexColors: true,
          transparent: look.transparent ?? false,
          opacity: look.opacity ?? 1,
        });
      } else {
        const std = new THREE.MeshStandardMaterial({
          map: look.color,
          normalMap: look.normal,
          roughness: look.roughness,
          metalness: look.metalness,
          vertexColors: true,
          envMapIntensity: opts.envIntensity,
          transparent: look.transparent ?? false,
          opacity: look.opacity ?? 1,
        });
        if (look.normal) std.normalScale.set(look.normalScale, look.normalScale);
        mat = std;
      }
      materials.set(b.mat, mat);
    }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `${b.mat}${b.castShadow ? '' : ':noshadow'}`;
    mesh.castShadow = b.castShadow;
    mesh.receiveShadow = opts.shadows && b.mat !== 'water';
    mesh.matrixAutoUpdate = false;
    // the map never moves and is nearly always in view: skip the per-frame culling test
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return {
    group,
    triangles,
    drawCalls: batches.size,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials.values()) m.dispose();
    },
  };
}
