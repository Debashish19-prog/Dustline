/**
 * Everything short-lived: tracers, impacts, bullet holes, blood, explosions, spent cases, grenades in
 * flight. Each kind lives in a fixed pool that is created once, so a firefight allocates nothing.
 */
import {
  GrenadeState,
  Surface,
  stepGrenade,
  type PhysicsWorld,
} from '@dustline/shared';
import * as THREE from 'three';
import type { Gfx } from './Renderer';
import { grenadeGeometry, weaponMaterial } from './weapons';

const MAX_TRACERS = 28;
const MAX_SHELLS = 14;
const MAX_GRENADES = 8;
const ARC_POINTS = 64;

const PARTICLE_VERT = /* glsl */ `
attribute vec4 tint;
attribute float size;
uniform float scale;
varying vec4 vTint;
void main() {
  vTint = tint;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = min(512.0, size * scale / max(0.05, -mv.z));
  gl_Position = projectionMatrix * mv;
}`;

const PARTICLE_FRAG = /* glsl */ `
varying vec4 vTint;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.12, d) * vTint.a;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vTint.rgb, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** A pool of soft round sprites drawn as one batch of points. */
class Particles {
  readonly points: THREE.Points;
  private readonly pos: Float32Array;
  private readonly tint: Float32Array;
  private readonly size: Float32Array;
  private readonly vel: Float32Array;
  /** per particle: life left, total life, start size, end size, gravity, drag, start alpha */
  private readonly data: Float32Array;
  private count = 0;
  private readonly material: THREE.ShaderMaterial;

  constructor(
    private readonly capacity: number,
    additive: boolean,
  ) {
    this.pos = new Float32Array(capacity * 3);
    this.tint = new Float32Array(capacity * 4);
    this.size = new Float32Array(capacity);
    this.vel = new Float32Array(capacity * 3);
    this.data = new Float32Array(capacity * 7);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('tint', new THREE.BufferAttribute(this.tint, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.material = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms: { scale: { value: 500 } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
  }

  spawn(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    life: number, size0: number, size1: number,
    r: number, g: number, b: number, a: number,
    gravity: number, drag: number,
  ): void {
    let i = this.count;
    if (i >= this.capacity) {
      // full: replace a random old one rather than drop the new effect
      i = (Math.random() * this.capacity) | 0;
    } else {
      this.count++;
    }
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.tint[i * 4] = r;
    this.tint[i * 4 + 1] = g;
    this.tint[i * 4 + 2] = b;
    this.tint[i * 4 + 3] = a;
    this.size[i] = size0;
    const d = i * 7;
    this.data[d] = life;
    this.data[d + 1] = life;
    this.data[d + 2] = size0;
    this.data[d + 3] = size1;
    this.data[d + 4] = gravity;
    this.data[d + 5] = drag;
    this.data[d + 6] = a;
  }

  update(dt: number, scale: number): void {
    this.material.uniforms.scale!.value = scale;
    const { pos, vel, tint, size, data } = this;
    let n = this.count;
    for (let i = 0; i < n; i++) {
      const d = i * 7;
      const life = data[d]! - dt;
      if (life <= 0) {
        // move the last live particle into this slot
        n--;
        if (i !== n) {
          pos.copyWithin(i * 3, n * 3, n * 3 + 3);
          vel.copyWithin(i * 3, n * 3, n * 3 + 3);
          tint.copyWithin(i * 4, n * 4, n * 4 + 4);
          data.copyWithin(d, n * 7, n * 7 + 7);
          size[i] = size[n]!;
          i--;
        }
        continue;
      }
      data[d] = life;
      const k = 1 - life / data[d + 1]!;
      const drag = Math.max(0, 1 - data[d + 5]! * dt);
      const p = i * 3;
      vel[p] = vel[p]! * drag;
      vel[p + 1] = vel[p + 1]! * drag - data[d + 4]! * dt;
      vel[p + 2] = vel[p + 2]! * drag;
      pos[p] = pos[p]! + vel[p]! * dt;
      pos[p + 1] = pos[p + 1]! + vel[p + 1]! * dt;
      pos[p + 2] = pos[p + 2]! + vel[p + 2]! * dt;
      size[i] = data[d + 2]! + (data[d + 3]! - data[d + 2]!) * k;
      tint[i * 4 + 3] = data[d + 6]! * (1 - k * k);
    }
    this.count = n;
    const g = this.points.geometry;
    g.setDrawRange(0, n);
    if (n > 0) {
      (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (g.getAttribute('tint') as THREE.BufferAttribute).needsUpdate = true;
      (g.getAttribute('size') as THREE.BufferAttribute).needsUpdate = true;
    }
    this.points.visible = n > 0;
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}

function holeTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.22, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.4)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,250,230,1)');
  grad.addColorStop(0.3, 'rgba(255,200,110,0.7)');
  grad.addColorStop(1, 'rgba(255,140,40,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Tracer {
  active: boolean;
  x: number; y: number; z: number;
  dx: number; dy: number; dz: number;
  length: number;
  travelled: number;
}

interface Shell {
  life: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  floor: number;
  spin: number;
}

interface FlyingGrenade {
  mesh: THREE.Mesh;
  state: GrenadeState;
  /** Seconds this has been waiting for the server's explosion after its own fuse ran out. */
  overdue: number;
  spin: number;
}

const Z_AXIS = new THREE.Vector3(0, 0, 1);

export class Effects {
  /** Called when a grenade bounces, for the sound. */
  onBounce: ((x: number, y: number, z: number) => void) | null = null;
  bloodEnabled = true;

  private readonly group = new THREE.Group();
  private readonly soft: Particles;
  private readonly glow: Particles;
  private readonly tracerMesh: THREE.InstancedMesh;
  private readonly tracers: Tracer[] = [];
  private readonly decals: THREE.InstancedMesh;
  private decalNext = 0;
  private decalMax: number;
  private readonly shellMesh: THREE.InstancedMesh;
  private readonly shells: Shell[] = [];
  private readonly light: THREE.PointLight | null;
  private lightLeft = 0;
  private lightTotal = 1;
  private lightPeak = 0;
  private readonly flashes: { sprite: THREE.Sprite; left: number }[] = [];
  private readonly grenades: FlyingGrenade[] = [];
  private readonly arc: THREE.Line;
  private readonly arcPos = new Float32Array(ARC_POINTS * 3);
  private readonly arcEnd: THREE.Mesh;
  private readonly bounce = { bounced: false };

  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly color = new THREE.Color();

  constructor(
    private readonly gfx: Gfx,
    private readonly world: PhysicsWorld,
  ) {
    const p = gfx.preset;
    this.soft = new Particles(Math.round(360 * p.particles), false);
    this.glow = new Particles(Math.round(220 * p.particles), true);
    this.group.add(this.soft.points, this.glow.points);

    const tGeo = new THREE.BoxGeometry(1, 1, 1);
    tGeo.translate(0, 0, 0.5);
    this.tracerMesh = new THREE.InstancedMesh(
      tGeo,
      new THREE.MeshBasicMaterial({ color: 0xffe2a0, blending: THREE.AdditiveBlending, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false, fog: false }),
      MAX_TRACERS,
    );
    this.tracerMesh.count = 0;
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.renderOrder = 7;
    for (let i = 0; i < MAX_TRACERS; i++)
      this.tracers.push({ active: false, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, length: 0, travelled: 0 });
    this.group.add(this.tracerMesh);

    this.decalMax = p.decals;
    this.decals = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: holeTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
      64,
    );
    this.decals.count = 0;
    this.decals.frustumCulled = false;
    this.decals.renderOrder = 3;
    this.decals.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.decals.setColorAt(0, this.color.setRGB(0, 0, 0));
    this.group.add(this.decals);

    this.shellMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.008, 0.008, 0.026),
      new THREE.MeshStandardMaterial({ color: 0xc9962e, roughness: 0.35, metalness: 0.9 }),
      MAX_SHELLS,
    );
    this.shellMesh.count = 0;
    this.shellMesh.frustumCulled = false;
    this.shellMesh.visible = p.shells;
    this.group.add(this.shellMesh);

    if (p.flashLights) {
      // always in the scene, at zero brightness when idle: adding or removing a light recompiles shaders
      this.light = new THREE.PointLight(0xffc878, 0, 14, 1.8);
      this.light.layers.enableAll();
      this.group.add(this.light);
    } else {
      this.light = null;
    }

    const glowMap = glowTexture();
    for (let i = 0; i < 5; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: glowMap, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, fog: false }),
      );
      sprite.visible = false;
      sprite.renderOrder = 8;
      this.flashes.push({ sprite, left: 0 });
      this.group.add(sprite);
    }

    const mat = weaponMaterial();
    for (let i = 0; i < MAX_GRENADES; i++) {
      const mesh = new THREE.Mesh(grenadeGeometry(), mat);
      mesh.visible = false;
      mesh.castShadow = gfx.liveShadows;
      this.grenades.push({ mesh, state: new GrenadeState(), overdue: 0, spin: 0 });
      this.group.add(mesh);
    }

    const arcGeo = new THREE.BufferGeometry();
    arcGeo.setAttribute('position', new THREE.BufferAttribute(this.arcPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.arc = new THREE.Line(arcGeo, new THREE.LineBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.8, depthWrite: false, fog: false, toneMapped: false }));
    this.arc.frustumCulled = false;
    this.arc.visible = false;
    this.arc.renderOrder = 9;
    const ring = new THREE.RingGeometry(0.22, 0.3, 20);
    ring.rotateX(-Math.PI / 2);
    this.arcEnd = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.85, depthWrite: false, fog: false, toneMapped: false, side: THREE.DoubleSide }));
    this.arcEnd.visible = false;
    this.arcEnd.renderOrder = 9;
    this.group.add(this.arc, this.arcEnd);

    gfx.scene.add(this.group);
  }

  // --- bullets -----------------------------------------------------------------------------------------

  /** A streak from the muzzle to where the bullet stopped. */
  tracer(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number): void {
    const dx = tx - fx;
    const dy = ty - fy;
    const dz = tz - fz;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1.5) return;
    let t = this.tracers.find((x) => !x.active);
    if (!t) t = this.tracers[(Math.random() * MAX_TRACERS) | 0]!;
    t.active = true;
    t.x = fx;
    t.y = fy;
    t.z = fz;
    t.dx = dx / len;
    t.dy = dy / len;
    t.dz = dz / len;
    t.length = len;
    // start a little way out so it never appears inside the gun
    t.travelled = Math.min(len * 0.3, 1.5);
  }

  /** What a bullet does to a surface: dust, chips or sparks, and a hole. */
  impact(x: number, y: number, z: number, nx: number, ny: number, nz: number, surface: number): void {
    const k = this.gfx.preset.particles;
    const soft = this.soft;
    const glow = this.glow;
    const r = Math.random;
    const puff = (count: number, cr: number, cg: number, cb: number, speed: number, size: number, life: number): void => {
      for (let i = 0; i < count * k; i++) {
        const sp = speed * (0.4 + r());
        soft.spawn(
          x + nx * 0.03, y + ny * 0.03, z + nz * 0.03,
          nx * sp + (r() - 0.5) * speed, ny * sp + (r() - 0.5) * speed + 0.4, nz * sp + (r() - 0.5) * speed,
          life * (0.6 + r() * 0.7), size * 0.4, size * (1 + r()),
          cr * 0.82, cg * 0.82, cb * 0.82, 0.36, -0.3, 2.4,
        );
      }
    };
    const chips = (count: number, cr: number, cg: number, cb: number): void => {
      for (let i = 0; i < count * k; i++) {
        soft.spawn(
          x, y, z,
          nx * 2.5 + (r() - 0.5) * 3.5, ny * 2.5 + r() * 2.5, nz * 2.5 + (r() - 0.5) * 3.5,
          0.45 + r() * 0.3, 0.035, 0.02, cr, cg, cb, 1, 9.8, 0.4,
        );
      }
    };
    switch (surface) {
      case Surface.Sand:
        puff(5, 0.78, 0.66, 0.46, 1.2, 0.28, 0.7);
        chips(2, 0.6, 0.5, 0.35);
        break;
      case Surface.Concrete:
        puff(4, 0.72, 0.7, 0.66, 1.3, 0.24, 0.6);
        chips(3, 0.55, 0.53, 0.5);
        break;
      case Surface.Metal:
        for (let i = 0; i < 6 * k; i++)
          glow.spawn(
            x, y, z,
            nx * 5 + (r() - 0.5) * 7, ny * 5 + (r() - 0.5) * 7, nz * 5 + (r() - 0.5) * 7,
            0.14 + r() * 0.16, 0.05, 0.015, 1, 0.8, 0.4, 1, 6, 0.6,
          );
        glow.spawn(x, y, z, 0, 0, 0, 0.05, 0.3, 0.1, 1, 0.85, 0.5, 0.8, 0, 0);
        break;
      case Surface.Wood:
        chips(5, 0.5, 0.34, 0.2);
        puff(2, 0.6, 0.5, 0.38, 0.8, 0.18, 0.4);
        break;
      case Surface.Cloth:
        puff(3, 0.7, 0.66, 0.6, 0.7, 0.18, 0.45);
        break;
      case Surface.Water:
        for (let i = 0; i < 7 * k; i++)
          soft.spawn(x, y, z, (r() - 0.5) * 1.6, 2 + r() * 2.2, (r() - 0.5) * 1.6, 0.5, 0.08, 0.18, 0.82, 0.9, 0.95, 0.7, 9.8, 0.2);
        return;
      default:
        return;
    }
    this.decal(x, y, z, nx, ny, nz, surface === Surface.Metal ? 0.075 : 0.11, 0.05, 0.045, 0.04, 0.85);
  }

  /** A hit on a player. Red when blood is switched on, a puff of dust when it is not. */
  blood(x: number, y: number, z: number, dx: number, dy: number, dz: number): void {
    const r = Math.random;
    const k = this.gfx.preset.particles;
    const red = this.bloodEnabled;
    for (let i = 0; i < 6 * k; i++) {
      this.soft.spawn(
        x, y, z,
        dx * 1.5 + (r() - 0.5) * 2.2, dy * 1.5 + r() * 1.4, dz * 1.5 + (r() - 0.5) * 2.2,
        0.3 + r() * 0.25, 0.07, 0.2,
        red ? 0.55 : 0.75, red ? 0.03 : 0.7, red ? 0.03 : 0.62, 0.8, red ? 5 : 0.5, 1.5,
      );
    }
  }

  private decal(x: number, y: number, z: number, nx: number, ny: number, nz: number, size: number, r: number, g: number, b: number, strength: number): void {
    if (this.decalMax <= 0) return;
    const i = this.decalNext;
    this.decalNext = (i + 1) % this.decalMax;
    this.n.set(nx, ny, nz);
    this.q.setFromUnitVectors(Z_AXIS, this.n);
    this.v.set(x + nx * 0.012, y + ny * 0.012, z + nz * 0.012);
    this.s.set(size, size, 1);
    this.m4.compose(this.v, this.q, this.s);
    this.decals.setMatrixAt(i, this.m4);
    // a weaker mark is a lighter colour, since the texture's alpha is shared
    this.decals.setColorAt(i, this.color.setRGB(r + (1 - strength) * 0.3, g + (1 - strength) * 0.3, b + (1 - strength) * 0.3));
    if (this.decals.count < this.decalMax) this.decals.count = Math.max(this.decals.count, i + 1);
    this.decals.instanceMatrix.needsUpdate = true;
    if (this.decals.instanceColor) this.decals.instanceColor.needsUpdate = true;
  }

  /** A brief warm light, shared by muzzle flashes and explosions. */
  flashLight(x: number, y: number, z: number, intensity: number, seconds: number, range: number): void {
    const l = this.light;
    if (!l || (this.lightLeft > 0 && intensity < this.lightPeak * 0.5)) return;
    l.position.set(x, y, z);
    l.distance = range;
    this.lightPeak = intensity;
    this.lightLeft = seconds;
    this.lightTotal = seconds;
  }

  /** Somebody else's muzzle flash. */
  muzzleFlash(x: number, y: number, z: number, size: number): void {
    let f = this.flashes.find((e) => e.left <= 0);
    if (!f) f = this.flashes[0]!;
    f.left = 0.055;
    f.sprite.position.set(x, y, z);
    f.sprite.scale.setScalar(size * (0.8 + Math.random() * 0.5));
    f.sprite.material.rotation = Math.random() * Math.PI;
    f.sprite.visible = true;
  }

  /** A spent case thrown out of the player's gun. */
  shell(x: number, y: number, z: number, vx: number, vy: number, vz: number, floor: number): void {
    if (!this.shellMesh.visible) return;
    let s: Shell;
    if (this.shells.length < MAX_SHELLS) {
      s = { life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, floor: 0, spin: 0 };
      this.shells.push(s);
    } else {
      s = this.shells.reduce((a, b) => (a.life < b.life ? a : b));
    }
    s.life = 1.3;
    s.x = x;
    s.y = y;
    s.z = z;
    s.vx = vx;
    s.vy = vy;
    s.vz = vz;
    s.floor = floor;
    s.spin = Math.random() * 6;
  }

  // --- grenades ----------------------------------------------------------------------------------------

  grenadeThrown(id: number, owner: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, fuseTicks: number): void {
    let g = this.grenades.find((e) => !e.state.active);
    if (!g) g = this.grenades[0]!;
    const s = g.state;
    s.id = id;
    s.owner = owner;
    s.x = x;
    s.y = y;
    s.z = z;
    s.vx = vx;
    s.vy = vy;
    s.vz = vz;
    s.fuse = fuseTicks;
    s.resting = false;
    s.active = true;
    g.overdue = 0;
    g.mesh.visible = true;
    g.mesh.position.set(x, y, z);
  }

  /** Advances grenades in flight by one simulation tick. */
  tick(): void {
    for (const g of this.grenades) {
      const s = g.state;
      if (!s.active || s.fuse <= 0) continue;
      stepGrenade(s, this.world, this.bounce);
      if (this.bounce.bounced) this.onBounce?.(s.x, s.y, s.z);
    }
  }

  /** The server says a grenade went off: the blast, and the grenade itself disappears. */
  explosion(id: number, x: number, y: number, z: number): void {
    for (const g of this.grenades) {
      if (g.state.active && g.state.id === id) {
        g.state.active = false;
        g.mesh.visible = false;
      }
    }
    const k = this.gfx.preset.particles;
    const r = Math.random;
    const glow = this.glow;
    const soft = this.soft;
    glow.spawn(x, y + 0.3, z, 0, 0, 0, 0.09, 7, 10, 1, 0.9, 0.7, 0.9, 0, 0);
    for (let i = 0; i < 12 * k; i++) {
      const a = r() * Math.PI * 2;
      const up = r();
      const sp = 3 + r() * 5;
      glow.spawn(x, y + 0.3, z, Math.cos(a) * sp * (1 - up * 0.5), up * 6, Math.sin(a) * sp * (1 - up * 0.5), 0.25 + r() * 0.25, 1.2, 2.6, 1, 0.55 + r() * 0.25, 0.15, 0.85, 0, 3.5);
    }
    for (let i = 0; i < 18 * k; i++) {
      const a = r() * Math.PI * 2;
      const sp = 6 + r() * 12;
      glow.spawn(x, y + 0.3, z, Math.cos(a) * sp, 3 + r() * 9, Math.sin(a) * sp, 0.4 + r() * 0.5, 0.09, 0.03, 1, 0.75, 0.35, 1, 14, 0.5);
    }
    for (let i = 0; i < 14 * k; i++) {
      const a = r() * Math.PI * 2;
      const sp = 1 + r() * 2.5;
      const shade = 0.16 + r() * 0.16;
      soft.spawn(x + Math.cos(a) * 0.4, y + 0.4 + r() * 0.6, z + Math.sin(a) * 0.4, Math.cos(a) * sp, 1.2 + r() * 2.2, Math.sin(a) * sp, 1.4 + r() * 1.2, 1.4, 4 + r() * 2, shade, shade, shade, 0.6, -0.4, 1.3);
    }
    for (let i = 0; i < 16 * k; i++) {
      const a = (i / (16 * k)) * Math.PI * 2;
      const sp = 7 + r() * 3;
      soft.spawn(x, y + 0.15, z, Math.cos(a) * sp, 0.4, Math.sin(a) * sp, 0.7 + r() * 0.4, 0.8, 2.6, 0.7, 0.6, 0.45, 0.4, 0, 4);
    }
    this.flashLight(x, y + 0.6, z, 90, 0.22, 26);
    if (this.world.raycast(x, y + 0.3, z, 0, -1, 0, 2.5)) {
      const h = this.world.hit;
      this.decal(x, y + 0.3 - h.t, z, h.nx, h.ny, h.nz, 3.4, 0.03, 0.03, 0.03, 0.8);
    }
  }

  /** Shows where a cooked grenade would go. `points` holds x, y, z triples. */
  showArc(points: Float32Array, count: number): void {
    const n = Math.min(count, ARC_POINTS);
    if (n < 2) {
      this.hideArc();
      return;
    }
    this.arcPos.set(points.subarray(0, n * 3));
    const g = this.arc.geometry;
    g.setDrawRange(0, n);
    (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    this.arc.visible = true;
    this.arcEnd.visible = true;
    this.arcEnd.position.set(points[(n - 1) * 3]!, points[(n - 1) * 3 + 1]! + 0.03, points[(n - 1) * 3 + 2]!);
  }

  hideArc(): void {
    this.arc.visible = false;
    this.arcEnd.visible = false;
  }

  // --- per frame ---------------------------------------------------------------------------------------

  update(dt: number, camera: THREE.PerspectiveCamera): void {
    // points are sized in metres: this converts to pixels at one metre from the eye
    const h = this.gfx.renderer.getDrawingBufferSize(TMP2).y;
    const scale = h / (2 * Math.tan((camera.fov * Math.PI) / 360));
    this.soft.update(dt, scale);
    this.glow.update(dt, scale);

    let n = 0;
    for (const t of this.tracers) {
      if (!t.active) continue;
      t.travelled += 280 * dt;
      const seg = Math.min(9, t.length * 0.5);
      const head = Math.min(t.travelled, t.length);
      const start = Math.max(0, head - seg);
      if (t.travelled - seg > t.length) {
        t.active = false;
        continue;
      }
      this.v.set(t.x + t.dx * start, t.y + t.dy * start, t.z + t.dz * start);
      this.n.set(t.dx, t.dy, t.dz);
      this.q.setFromUnitVectors(Z_AXIS, this.n);
      this.s.set(0.022, 0.022, Math.max(0.05, head - start));
      this.m4.compose(this.v, this.q, this.s);
      this.tracerMesh.setMatrixAt(n++, this.m4);
    }
    this.tracerMesh.count = n;
    if (n > 0) this.tracerMesh.instanceMatrix.needsUpdate = true;

    if (this.shellMesh.visible) {
      let live = 0;
      for (const s of this.shells) {
        if (s.life <= 0) continue;
        s.life -= dt;
        s.vy -= 9.8 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.z += s.vz * dt;
        if (s.y < s.floor + 0.01) {
          s.y = s.floor + 0.01;
          s.vy = -s.vy * 0.35;
          s.vx *= 0.5;
          s.vz *= 0.5;
        }
        s.spin += dt * 14;
        this.q.setFromAxisAngle(this.n.set(0.3, 1, 0.2).normalize(), s.spin);
        this.v.set(s.x, s.y, s.z);
        this.s.set(1, 1, 1);
        this.m4.compose(this.v, this.q, this.s);
        this.shellMesh.setMatrixAt(live++, this.m4);
      }
      this.shellMesh.count = live;
      if (live > 0) this.shellMesh.instanceMatrix.needsUpdate = true;
    }

    const l = this.light;
    if (l) {
      if (this.lightLeft > 0) {
        this.lightLeft -= dt;
        l.intensity = this.lightPeak * Math.max(0, this.lightLeft / this.lightTotal);
      } else if (l.intensity !== 0) {
        l.intensity = 0;
        this.lightPeak = 0;
      }
    }
    for (const f of this.flashes) {
      if (f.left <= 0) continue;
      f.left -= dt;
      if (f.left <= 0) f.sprite.visible = false;
    }

    for (const g of this.grenades) {
      const s = g.state;
      if (!s.active) continue;
      g.mesh.position.set(s.x, s.y, s.z);
      if (!s.resting) {
        g.spin += dt * 9;
        g.mesh.rotation.set(g.spin, g.spin * 0.7, 0);
      }
      if (s.fuse <= 0) {
        // our copy has run out; if the server's word never arrives, do not leave it lying there
        g.overdue += dt;
        if (g.overdue > 0.6) {
          s.active = false;
          g.mesh.visible = false;
        }
      }
    }
  }

  /** Clears everything between matches. */
  reset(): void {
    this.decals.count = 0;
    this.decalNext = 0;
    for (const t of this.tracers) t.active = false;
    for (const g of this.grenades) {
      g.state.active = false;
      g.mesh.visible = false;
    }
    for (const s of this.shells) s.life = 0;
    this.hideArc();
  }

  dispose(): void {
    this.gfx.scene.remove(this.group);
    this.soft.dispose();
    this.glow.dispose();
    for (const m of [this.tracerMesh, this.decals, this.shellMesh]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
      m.dispose();
    }
    for (const f of this.flashes) f.sprite.material.dispose();
    this.arc.geometry.dispose();
    (this.arc.material as THREE.Material).dispose();
    this.arcEnd.geometry.dispose();
    (this.arcEnd.material as THREE.Material).dispose();
  }
}

const TMP2 = new THREE.Vector2();
