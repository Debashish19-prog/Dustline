/**
 * Other players. One soldier model, built in code, with two team variants (vest tint, armbands, helmet
 * band) and two levels of detail. Each character is a single skinned mesh: eleven rigid bones posed
 * every frame from what the snapshots say, so there are no animation clips to download or blend.
 */
import {
  BODY,
  EntFlag,
  MAX_PLAYERS,
  Surface,
  Team,
  type LobbyPlayer,
  type NetSession,
  type PhysicsWorld,
  type RemoteSample,
  makeRemoteSample,
} from '@dustline/shared';
import * as THREE from 'three';
import type { Gfx } from './Renderer';
import { MeshBuilder } from './shapes';
import { weaponMaterial, weaponModel } from './weapons';

const B = {
  PELVIS: 0,
  SPINE: 1,
  HEAD: 2,
  ARM_R: 3,
  FORE_R: 4,
  ARM_L: 5,
  FORE_L: 6,
  THIGH_R: 7,
  SHIN_R: 8,
  THIGH_L: 9,
  SHIN_L: 10,
} as const;

/** Bind pose: [parent, x, y, z] in model space. The model faces -Z; +X is its right. */
const BIND: readonly (readonly [number, number, number, number])[] = [
  [-1, 0, 0.96, 0],
  [0, 0, 1.08, 0],
  [1, 0, 1.5, 0],
  [1, 0.21, 1.42, 0],
  [3, 0.21, 1.14, 0],
  [1, -0.21, 1.42, 0],
  [5, -0.21, 1.14, 0],
  [0, 0.1, 0.92, 0],
  [7, 0.1, 0.5, 0],
  [0, -0.1, 0.92, 0],
  [9, -0.1, 0.5, 0],
];
const UPPER_ARM = 0.28;
const FOREARM = 0.275;

const UNIFORM = 0x8f7c58;
const UNIFORM_DARK = 0x6f6046;
const WEBBING = 0x3b3729;
const BOOT = 0x231e19;
const GLOVE = 0x1d1e21;
const HOOD = 0x2b2a28;
const VISOR = 0x0d1721;
const HELMET = 0x54563f;
const TEAM_BRIGHT = [0x2f8cff, 0xff4545] as const;
const TEAM_VEST = [0x2c4f7c, 0x7d302c] as const;

function buildBody(team: Team, detailed: boolean): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const bright = TEAM_BRIGHT[team];
  const vest = TEAM_VEST[team];
  const seg = detailed ? 8 : 6;
  const rings = detailed ? 5 : 3;

  b.bone = B.PELVIS;
  b.at(0, 0.99, 0).box(0.34, 0.2, 0.21, UNIFORM);
  if (detailed) b.at(0, 1.075, 0).box(0.36, 0.05, 0.235, WEBBING);

  b.bone = B.SPINE;
  b.at(0, 1.28, 0).box(0.38, 0.42, 0.22, UNIFORM);
  b.at(0, 1.3, 0).box(0.41, 0.34, 0.265, vest);
  if (detailed) {
    for (const x of [-0.11, 0, 0.11]) b.at(x, 1.2, -0.145).box(0.085, 0.1, 0.04, WEBBING);
    b.at(0, 1.31, 0.16).box(0.27, 0.27, 0.08, WEBBING);
    b.at(0.14, 1.42, -0.135).box(0.07, 0.05, 0.02, bright);
  }

  b.bone = B.HEAD;
  b.at(0, 1.53, 0).box(0.1, 0.08, 0.1, HOOD);
  b.at(0, 1.63, 0).ball(0.095, 0.115, 0.105, HOOD, seg, rings);
  b.at(0, 1.645, -0.085).box(0.15, 0.046, 0.05, VISOR);
  b.at(0, 1.7, 0.008).ball(0.118, 0.085, 0.128, HELMET, seg, rings);
  // the helmet band is the clearest team marker at range
  b.at(0, 1.668, 0.008).ball(0.124, 0.014, 0.134, bright, seg, 2);
  if (detailed) b.at(0, 1.782, 0.008).box(0.03, 0.012, 0.2, bright);

  for (const side of [1, -1]) {
    const x = 0.21 * side;
    b.bone = side > 0 ? B.ARM_R : B.ARM_L;
    b.at(x, 1.28, 0).box(0.1, 0.3, 0.11, UNIFORM);
    b.at(x, 1.33, 0).box(0.114, 0.065, 0.124, bright);
    b.bone = side > 0 ? B.FORE_R : B.FORE_L;
    b.at(x, 1.02, 0).box(0.088, 0.26, 0.095, UNIFORM_DARK);
    b.at(x, 0.865, 0).box(0.08, 0.09, 0.09, GLOVE);

    const lx = 0.1 * side;
    b.bone = side > 0 ? B.THIGH_R : B.THIGH_L;
    b.at(lx, 0.71, 0).box(0.15, 0.44, 0.17, UNIFORM);
    b.bone = side > 0 ? B.SHIN_R : B.SHIN_L;
    b.at(lx, 0.3, 0).box(0.12, 0.4, 0.135, UNIFORM_DARK);
    if (detailed) b.at(lx, 0.5, -0.07).box(0.11, 0.1, 0.04, WEBBING);
    b.at(lx, 0.06, -0.035).box(0.115, 0.12, 0.27, BOOT);
  }
  const g = b.build(true);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.7);
  return g;
}

const bodies = new Map<string, THREE.BufferGeometry>();
function bodyGeometry(team: Team, detailed: boolean): THREE.BufferGeometry {
  const key = `${team}:${detailed ? 1 : 0}`;
  let g = bodies.get(key);
  if (!g) {
    g = buildBody(team, detailed);
    bodies.set(key, g);
  }
  return g;
}

function blobTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(0,0,0,0.75)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0.4)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

const DOWN = new THREE.Vector3(0, -1, 0);
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const v3 = new THREE.Vector3();
const v4 = new THREE.Vector3();
const q1 = new THREE.Quaternion();

export class Character {
  readonly mesh: THREE.SkinnedMesh;
  readonly outline: THREE.SkinnedMesh;
  readonly bones: THREE.Bone[] = [];
  readonly gun: THREE.Mesh;
  readonly sample: RemoteSample = makeRemoteSample();
  slot = 0;
  team: Team = Team.Blue;
  name = '';
  isBot = false;
  /** In the world this frame (alive or lying dead). */
  present = false;
  alive = false;
  x = 0;
  y = 0;
  z = 0;
  yaw = 0;
  /** Current body height, for hit tests against what is drawn. */
  height: number = BODY.standHeight;
  /** Distance from the camera, and whether there is a clear line to it. */
  dist = 0;
  inSight = false;
  /** performance.now() of this player's last shot, for the minimap. */
  firedAt = -1e9;

  private weapon = -1;
  private detailed = true;
  private phase = 0;
  private crouch = 0;
  private run = 0;
  private sprint = 0;
  private aim = 0;
  private reload = 0;
  private melee = 0;
  private cook = 0;
  private deadFor = -1;
  private deathYaw = 0;
  private deathSide = 1;
  private hitFlash = 0;
  private lastStepSign = 1;
  private wasAlive = false;

  constructor(private readonly material: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial, outlineMat: THREE.Material) {
    for (const [parent, x, y, z] of BIND) {
      const bone = new THREE.Bone();
      if (parent < 0) bone.position.set(x, y, z);
      else {
        const p = BIND[parent]!;
        bone.position.set(x - p[1], y - p[2], z - p[3]);
        this.bones[parent]!.add(bone);
      }
      this.bones.push(bone);
    }
    this.bones[0]!.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(this.bones);
    const geo = bodyGeometry(Team.Blue, true);
    this.mesh = new THREE.SkinnedMesh(geo, material);
    this.mesh.add(this.bones[0]!);
    this.mesh.bind(skeleton);
    this.outline = new THREE.SkinnedMesh(geo, outlineMat);
    this.mesh.add(this.outline);
    this.outline.bind(skeleton, this.mesh.matrixWorld);
    this.outline.visible = false;
    this.outline.frustumCulled = false;
    this.gun = new THREE.Mesh(weaponModel(0).whole, weaponMaterial());
    this.bones[B.SPINE]!.add(this.gun);
    this.mesh.visible = false;
    this.mesh.rotation.order = 'YXZ';
  }

  setIdentity(p: LobbyPlayer): void {
    this.slot = p.id;
    this.team = p.team;
    this.name = p.name;
    this.isBot = p.isBot;
    this.applyGeometry();
  }

  private applyGeometry(): void {
    const g = bodyGeometry(this.team, this.detailed);
    this.mesh.geometry = g;
    this.outline.geometry = g;
  }

  setShadows(on: boolean): void {
    this.mesh.castShadow = on;
    this.gun.castShadow = on;
  }

  hide(): void {
    this.present = false;
    this.alive = false;
    this.mesh.visible = false;
    this.wasAlive = false;
    this.deadFor = -1;
  }

  flash(): void {
    this.hitFlash = 1;
  }

  /** World position of the muzzle of the gun this character holds. */
  muzzle(out: THREE.Vector3): THREE.Vector3 {
    return this.gun.localToWorld(out.copy(weaponModel(this.weapon < 0 ? 0 : this.weapon).muzzle));
  }

  /**
   * Poses the character from its interpolated snapshot.
   * Returns the surface under a foot when it has just come down (for the footstep sound), else -1.
   */
  update(dt: number, cam: THREE.Vector3, lodDistance: number, world: PhysicsWorld, showOutline: boolean): number {
    const s = this.sample;
    if (!s.present) {
      this.hide();
      return -1;
    }
    const alive = (s.flags & EntFlag.Alive) !== 0;
    this.present = true;
    this.alive = alive;
    let step = -1;

    if (alive) {
      if (!this.wasAlive) {
        // fresh from a respawn: forget the old pose
        this.deadFor = -1;
        this.phase = 0;
        this.crouch = s.flags & EntFlag.Crouched ? 1 : 0;
        this.mesh.rotation.set(0, s.yaw, 0);
      }
      this.x = s.x;
      this.y = s.y;
      this.z = s.z;
      this.yaw = s.yaw;
    } else {
      if (this.wasAlive || this.deadFor < 0) {
        this.deadFor = this.wasAlive ? 0 : 99;
        this.deathYaw = this.yaw;
        this.deathSide = Math.random() < 0.5 ? 1 : -1;
      }
      this.deadFor += dt;
    }
    this.wasAlive = alive;
    if (!alive && this.deadFor > 4.5) {
      this.mesh.visible = false;
      return -1;
    }
    this.mesh.visible = true;

    const dx = this.x - cam.x;
    const dy = this.y + 1 - cam.y;
    const dz = this.z - cam.z;
    this.dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const detailed = this.dist < lodDistance;
    if (detailed !== this.detailed) {
      this.detailed = detailed;
      this.applyGeometry();
    }
    this.gun.visible = this.dist < lodDistance * 2.2;
    if (s.weapon !== this.weapon && s.weapon < 6) {
      this.weapon = s.weapon;
      this.gun.geometry = weaponModel(s.weapon).whole;
    }

    // --- smoothed state ------------------------------------------------------------------------------
    const k = Math.min(1, dt * 12);
    const f = s.flags;
    const speed = Math.sqrt(s.vx * s.vx + s.vz * s.vz);
    const grounded = (f & EntFlag.Grounded) !== 0;
    this.crouch += ((f & EntFlag.Crouched ? 1 : 0) - this.crouch) * Math.min(1, dt * 10);
    this.run += ((alive && grounded ? Math.min(1, speed / 6) : 0) - this.run) * k;
    this.sprint += ((f & EntFlag.Sprinting ? 1 : 0) - this.sprint) * k;
    this.aim += ((f & EntFlag.Ads ? 1 : 0) - this.aim) * k;
    this.reload += ((f & EntFlag.Reloading ? 1 : 0) - this.reload) * k;
    this.melee += ((f & EntFlag.Melee ? 1 : 0) - this.melee) * Math.min(1, dt * 20);
    this.cook += ((f & EntFlag.Cooking ? 1 : 0) - this.cook) * k;
    const c = this.crouch;
    this.height = BODY.standHeight + (BODY.crouchHeight - BODY.standHeight) * c;

    // which way the legs are carrying the body, relative to where it faces
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const fwd = -(s.vx * sinY + s.vz * cosY);
    const side = s.vx * cosY - s.vz * sinY;
    const dir = fwd < -0.5 ? -1 : 1;
    if (alive && grounded) {
      const before = Math.sin(this.phase);
      this.phase += speed * dt * 1.9 * dir;
      const after = Math.sin(this.phase);
      if (speed > 2.4 && before * after <= 0 && Math.sign(after || 1) !== this.lastStepSign) {
        this.lastStepSign = Math.sign(after || 1);
        step = world.raycast(this.x, this.y + 0.4, this.z, 0, -1, 0, 1.2) ? world.hit.surface : Surface.Concrete;
      }
    }
    const A = this.run * (0.62 + 0.2 * this.sprint) * (1 - 0.35 * c);
    const sw = Math.sin(this.phase);
    const cw = Math.cos(this.phase);
    const strafe = speed > 0.5 ? Math.max(-1, Math.min(1, side / speed)) : 0;
    const air = alive && !grounded ? 1 : 0;

    const bones = this.bones;
    const pelvis = bones[B.PELVIS]!;
    const spine = bones[B.SPINE]!;
    const head = bones[B.HEAD]!;

    // --- body ----------------------------------------------------------------------------------------
    let pitch = alive ? s.pitch : 0;
    const dead = alive ? 0 : Math.min(1, this.deadFor / 0.42);
    const fall = dead * dead * (3 - 2 * dead);
    this.mesh.position.set(this.x, this.y, this.z);
    this.mesh.rotation.set(fall * 1.5, alive ? this.yaw : this.deathYaw + fall * 0.5 * this.deathSide, 0);
    if (!alive) {
      // tip over backwards and settle onto the ground
      this.mesh.position.y = this.y + 0.12 * fall;
      pitch = 0;
    }
    pelvis.position.set(0, 0.96 - 0.44 * c + Math.abs(sw) * 0.035 * A - 0.3 * fall, 0.04 * c);
    pelvis.rotation.set(0, strafe * 0.25 * this.run, sw * 0.04 * A);
    const lean = -0.6 * c - 0.16 * this.sprint * this.run - 0.05 * this.run;
    spine.rotation.set(lean + pitch * 0.5 + 0.2 * fall, -strafe * 0.25 * this.run, 0);
    head.rotation.set(-lean * 0.75 + pitch * 0.35 - 0.3 * fall, 0, 0);

    // --- legs ----------------------------------------------------------------------------------------
    const crouchThigh = 1.25 * c;
    const crouchShin = -2.1 * c;
    for (const sideSign of [1, -1]) {
      const thigh = bones[sideSign > 0 ? B.THIGH_R : B.THIGH_L]!;
      const shin = bones[sideSign > 0 ? B.SHIN_R : B.SHIN_L]!;
      const s1 = sw * sideSign;
      const c1 = cw * sideSign * dir;
      const swing = A * s1;
      thigh.rotation.set(
        crouchThigh + swing * (1 - Math.abs(strafe) * 0.5) + 0.35 * air * (sideSign > 0 ? 1 : 0.4) - 0.1 * fall,
        0,
        A * 0.45 * s1 * strafe + 0.12 * fall * sideSign,
      );
      shin.rotation.set(crouchShin - (0.12 + 1.05 * Math.max(0, c1)) * A - 0.5 * air - 0.25 * fall, 0, 0);
    }

    // --- weapon and arms, in the spine's own space ----------------------------------------------------
    const gun = this.gun;
    const carry = this.sprint * this.run * (1 - this.aim);
    const extraPitch = pitch * 0.5 - 0.55 * carry - 0.2 * this.reload + 0.15 * this.melee;
    gun.position.set(0.085 - 0.05 * this.aim + 0.02 * carry, 0.3 + 0.07 * this.aim - 0.1 * carry - 0.3 * fall, -0.22 - 0.02 * this.aim - 0.12 * this.melee);
    gun.rotation.set(extraPitch - 0.9 * fall, 0.04 + 0.5 * carry, 0.5 * fall, 'YXZ');
    gun.updateMatrix();

    // right hand on the grip, left on the fore-end (or working the magazine, or holding a grenade)
    v1.set(0, -0.045, 0.04).applyMatrix4(gun.matrix);
    const m = weaponModel(this.weapon < 0 ? 0 : this.weapon);
    v2.copy(m.support).applyMatrix4(gun.matrix);
    if (this.reload > 0.01) {
      v3.set(0, -0.16 + Math.sin(performance.now() * 0.006) * 0.05, -0.08).applyMatrix4(gun.matrix);
      v2.lerp(v3, this.reload);
    }
    if (this.cook > 0.01) v2.lerp(v3.set(-0.3, 0.52, 0.12), this.cook);
    if (dead > 0) {
      v1.lerp(v3.set(0.34, 0.1, 0.05), fall);
      v2.lerp(v3.set(-0.34, 0.1, 0.05), fall);
    }
    this.solveArm(B.ARM_R, B.FORE_R, 0.21, v1, 0.75, -0.6, 0.25);
    this.solveArm(B.ARM_L, B.FORE_L, -0.21, v2, -0.6, -0.75, 0.2);

    // --- feedback ------------------------------------------------------------------------------------
    const mat = this.material;
    this.hitFlash = Math.max(0, this.hitFlash - dt * 7);
    const prot = alive && f & EntFlag.Protected ? 0.25 + 0.2 * Math.sin(performance.now() * 0.012) : 0;
    const glow = Math.max(this.hitFlash * 0.7, prot);
    mat.emissive.setRGB(glow, glow, glow);
    if (!alive && this.deadFor > 3) {
      // sink into the ground instead of popping out of existence
      this.mesh.position.y -= (this.deadFor - 3) * 0.25;
    }
    this.outline.visible = showOutline && alive;
    return step;
  }

  /** Two-bone IK: bends the arm so the hand reaches `target` (in the spine's space). */
  private solveArm(upper: number, lower: number, shoulderX: number, target: THREE.Vector3, px: number, py: number, pz: number): void {
    const arm = this.bones[upper]!;
    const fore = this.bones[lower]!;
    // shoulder relative to the spine bone
    const sx = shoulderX;
    const sy = 0.34;
    v3.set(target.x - sx, target.y - sy, target.z);
    let d = v3.length();
    const max = UPPER_ARM + FOREARM - 0.004;
    if (d > max) {
      v3.multiplyScalar(max / d);
      d = max;
    }
    if (d < 0.08) d = 0.08;
    const along = v3.normalize();
    const cosA = (UPPER_ARM * UPPER_ARM + d * d - FOREARM * FOREARM) / (2 * UPPER_ARM * d);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    // the elbow swings toward the pole direction
    v4.set(px, py, pz);
    v4.addScaledVector(along, -v4.dot(along)).normalize();
    const ex = along.x * UPPER_ARM * cosA + v4.x * UPPER_ARM * sinA;
    const ey = along.y * UPPER_ARM * cosA + v4.y * UPPER_ARM * sinA;
    const ez = along.z * UPPER_ARM * cosA + v4.z * UPPER_ARM * sinA;
    // hand relative to elbow
    const hx = along.x * d - ex;
    const hy = along.y * d - ey;
    const hz = along.z * d - ez;
    v4.set(ex, ey, ez).normalize();
    arm.quaternion.setFromUnitVectors(DOWN, v4);
    q1.copy(arm.quaternion).invert();
    v4.set(hx, hy, hz).normalize().applyQuaternion(q1);
    fore.quaternion.setFromUnitVectors(DOWN, v4);
  }
}

export class Characters {
  readonly list: Character[] = [];
  /** Called when a remote player's foot lands: (x, y, z, surface, loudness). */
  onFootstep: ((x: number, y: number, z: number, surface: number, loud: number) => void) | null = null;

  private readonly group = new THREE.Group();
  private readonly blobs: THREE.InstancedMesh;
  private readonly outlineMat: THREE.MeshBasicMaterial;
  private readonly m4 = new THREE.Matrix4();
  private readonly camPos = new THREE.Vector3();
  private localSlot = -1;
  private localTeam: Team = Team.Blue;

  constructor(
    private readonly gfx: Gfx,
    private readonly world: PhysicsWorld,
  ) {
    this.outlineMat = new THREE.MeshBasicMaterial({ color: 0xff3b3b, side: THREE.BackSide, fog: false, toneMapped: false });
    this.outlineMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 hull;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += hull * 0.022;');
    };
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const mat =
        gfx.quality === 'low'
          ? new THREE.MeshLambertMaterial({ vertexColors: true })
          : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 });
      const c = new Character(mat, this.outlineMat);
      c.slot = i;
      c.setShadows(gfx.liveShadows);
      this.list.push(c);
      this.group.add(c.mesh);
    }
    const blobGeo = new THREE.PlaneGeometry(1.5, 1.5);
    blobGeo.rotateX(-Math.PI / 2);
    this.blobs = new THREE.InstancedMesh(
      blobGeo,
      new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, opacity: 0.8, fog: false }),
      MAX_PLAYERS,
    );
    this.blobs.frustumCulled = false;
    this.blobs.renderOrder = 2;
    this.blobs.visible = !gfx.liveShadows;
    this.group.add(this.blobs);
    gfx.scene.add(this.group);
  }

  setRoster(players: readonly LobbyPlayer[], localSlot: number): void {
    this.localSlot = localSlot;
    for (const c of this.list) c.hide();
    for (const p of players) {
      const c = this.list[p.id];
      if (!c) continue;
      c.setIdentity(p);
      if (p.id === localSlot) this.localTeam = p.team;
    }
  }

  get(slot: number): Character | null {
    return this.list[slot] ?? null;
  }

  /** Samples every other player at the current render time and poses them. */
  update(dt: number, nowMs: number, session: NetSession, camera: THREE.Camera): void {
    const cam = this.camPos.copy(camera.position);
    const lod = this.gfx.preset.lodDistance;
    const world = this.world;
    let blob = 0;
    for (const c of this.list) {
      if (c.slot === this.localSlot) {
        c.hide();
        continue;
      }
      session.sampleRemote(c.slot, nowMs, c.sample);
      // a clear line from the eye to the chest or the head counts as "in direct view"
      let inSight = false;
      if (c.sample.present && c.sample.flags & EntFlag.Alive) {
        const s = c.sample;
        inSight =
          world.lineOfSight(cam.x, cam.y, cam.z, s.x, s.y + c.height * 0.62, s.z) ||
          world.lineOfSight(cam.x, cam.y, cam.z, s.x, s.y + c.height - 0.15, s.z);
      }
      c.inSight = inSight;
      const enemy = c.team !== this.localTeam;
      const step = c.update(dt, cam, lod, world, enemy && inSight && c.dist < 40);
      if (step >= 0 && this.onFootstep) {
        const loud = c.sample.flags & EntFlag.Crouched ? 0.35 : c.sample.flags & EntFlag.Sprinting ? 1 : 0.7;
        this.onFootstep(c.x, c.y, c.z, step, loud);
      }
      if (this.blobs.visible && c.present && c.alive) {
        const ground = world.raycast(c.x, c.y + 0.5, c.z, 0, -1, 0, 8) ? c.y + 0.5 - world.hit.t : c.y;
        const lift = Math.max(0, c.y - ground);
        const s = Math.max(0.35, 1 - lift * 0.25);
        this.m4.makeScale(s, 1, s).setPosition(c.x, ground + 0.03, c.z);
        this.blobs.setMatrixAt(blob++, this.m4);
      }
    }
    if (this.blobs.visible) {
      this.blobs.count = blob;
      this.blobs.instanceMatrix.needsUpdate = true;
    }
  }

  /** The preset changed: shadows and blob shadows swap over. */
  refreshQuality(): void {
    for (const c of this.list) c.setShadows(this.gfx.liveShadows);
    this.blobs.visible = !this.gfx.liveShadows;
  }

  dispose(): void {
    this.gfx.scene.remove(this.group);
    for (const c of this.list) (c.mesh.material as THREE.Material).dispose();
    this.blobs.geometry.dispose();
    (this.blobs.material as THREE.Material).dispose();
    this.outlineMat.dispose();
  }
}
