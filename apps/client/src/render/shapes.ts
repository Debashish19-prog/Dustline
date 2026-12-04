/**
 * A small geometry builder: boxes, cylinders and spheres with per-vertex colour, merged into one mesh.
 * The weapon and character models are assembled with it, so they cost one draw call each and need no
 * model files.
 */
import * as THREE from 'three';

const color = new THREE.Color();
const v = new THREE.Vector3();
const n = new THREE.Vector3();
const nm = new THREE.Matrix3();

export class MeshBuilder {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly col: number[] = [];
  private readonly idx: number[] = [];
  private readonly skin: number[] = [];
  private readonly hull: number[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly centre = new THREE.Vector3();
  private readonly euler = new THREE.Euler();
  private readonly q = new THREE.Quaternion();
  private readonly one = new THREE.Vector3(1, 1, 1);
  /** Bone the following shapes are bound to (skinned models only). */
  bone = 0;
  /** Offset added to every shape that follows, for building a part away from the origin. */
  readonly origin = new THREE.Vector3();

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  /** Places the next shape: its centre, then rotation about X, Y and Z in radians. */
  at(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): this {
    this.centre.set(x + this.origin.x, y + this.origin.y, z + this.origin.z);
    this.q.setFromEuler(this.euler.set(rx, ry, rz, 'YXZ'));
    this.m.compose(this.centre, this.q, this.one);
    nm.getNormalMatrix(this.m);
    return this;
  }

  private vert(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
    const i = this.pos.length / 3;
    v.set(x, y, z).applyMatrix4(this.m);
    n.set(nx, ny, nz).applyMatrix3(nm).normalize();
    this.pos.push(v.x, v.y, v.z);
    this.nrm.push(n.x, n.y, n.z);
    this.col.push(color.r, color.g, color.b);
    this.skin.push(this.bone);
    // direction away from the middle of the shape: an outline pushed along it has no gaps at the edges
    v.sub(this.centre);
    if (v.lengthSq() < 1e-10) v.set(0, 1, 0);
    v.normalize();
    this.hull.push(v.x, v.y, v.z);
    return i;
  }

  /**
   * A box of the given full size. `topX`/`topZ` scale the top face for tapered shapes (stocks, grips).
   */
  box(sx: number, sy: number, sz: number, hex: number, topX = 1, topZ = 1): this {
    color.setHex(hex);
    const hx = sx / 2;
    const hy = sy / 2;
    const hz = sz / 2;
    const tx = hx * topX;
    const tz = hz * topZ;
    // corners: bottom ring then top ring, counter-clockwise seen from above
    const c: [number, number, number][] = [
      [-hx, -hy, -hz],
      [-hx, -hy, hz],
      [hx, -hy, hz],
      [hx, -hy, -hz],
      [-tx, hy, -tz],
      [-tx, hy, tz],
      [tx, hy, tz],
      [tx, hy, -tz],
    ];
    const face = (a: number, b: number, d: number, e: number): void => {
      const A = c[a]!;
      const B = c[b]!;
      const D = c[d]!;
      const ux = B[0] - A[0];
      const uy = B[1] - A[1];
      const uz = B[2] - A[2];
      const wx = D[0] - A[0];
      const wy = D[1] - A[1];
      const wz = D[2] - A[2];
      const nx = uy * wz - uz * wy;
      const ny = uz * wx - ux * wz;
      const nz = ux * wy - uy * wx;
      const i0 = this.vert(A[0], A[1], A[2], nx, ny, nz);
      const i1 = this.vert(B[0], B[1], B[2], nx, ny, nz);
      const i2 = this.vert(D[0], D[1], D[2], nx, ny, nz);
      const E = c[e]!;
      const i3 = this.vert(E[0], E[1], E[2], nx, ny, nz);
      this.idx.push(i0, i1, i2, i0, i2, i3);
    };
    face(4, 5, 6, 7); // top
    face(0, 3, 2, 1); // bottom
    face(1, 2, 6, 5); // +z
    face(3, 0, 4, 7); // -z
    face(2, 3, 7, 6); // +x
    face(0, 1, 5, 4); // -x
    return this;
  }

  /** A cylinder along the local Z axis. `r2` gives the radius at the -Z end for a taper. */
  cyl(r: number, len: number, hex: number, sides = 8, r2 = r, caps = true): this {
    color.setHex(hex);
    const h = len / 2;
    const base = this.vertexCount;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const cx = Math.cos(a);
      const sy = Math.sin(a);
      this.vert(cx * r, sy * r, h, cx, sy, 0);
      this.vert(cx * r2, sy * r2, -h, cx, sy, 0);
    }
    for (let i = 0; i < sides; i++) {
      const a = base + i * 2;
      this.idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
    if (caps) {
      for (const [z, rad, nz] of [
        [h, r, 1],
        [-h, r2, -1],
      ] as const) {
        const centre = this.vert(0, 0, z, 0, 0, nz);
        const first = this.vertexCount;
        for (let i = 0; i < sides; i++) {
          const a = (i / sides) * Math.PI * 2;
          this.vert(Math.cos(a) * rad, Math.sin(a) * rad, z, 0, 0, nz);
        }
        for (let i = 0; i < sides; i++) {
          const j = (i + 1) % sides;
          if (nz > 0) this.idx.push(centre, first + i, first + j);
          else this.idx.push(centre, first + j, first + i);
        }
      }
    }
    return this;
  }

  /** A low-poly ellipsoid. */
  ball(rx: number, ry: number, rz: number, hex: number, seg = 8, rings = 5): this {
    color.setHex(hex);
    const base = this.vertexCount;
    for (let j = 0; j <= rings; j++) {
      const t = (j / rings) * Math.PI;
      const st = Math.sin(t);
      const ct = Math.cos(t);
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        const x = Math.cos(a) * st;
        const z = Math.sin(a) * st;
        this.vert(x * rx, ct * ry, z * rz, x / rx, ct / ry, z / rz);
      }
    }
    const row = seg + 1;
    for (let j = 0; j < rings; j++)
      for (let i = 0; i < seg; i++) {
        const a = base + j * row + i;
        const b = a + row;
        this.idx.push(a, a + 1, b + 1, a, b + 1, b);
      }
    return this;
  }

  build(skinned = false): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (skinned) {
      const count = this.vertexCount;
      const si = new Uint16Array(count * 4);
      const sw = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        si[i * 4] = this.skin[i]!;
        sw[i * 4] = 1;
      }
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
      g.setAttribute('hull', new THREE.Float32BufferAttribute(this.hull, 3));
    }
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
