/**
 * The static collision world. One instance per map, shared by every player in a match (and by the
 * client's prediction). Players are not rigid bodies: movement is a pure function of (state, input, map),
 * solved with Rapier's kinematic character controller against a probe capsule that is moved to wherever
 * the player being stepped is. That keeps the simulation stateless, which is what lets the client replay
 * inputs after a server correction and land on exactly the same result.
 */
import type { Capsule, Collider, KinematicCharacterController, Ray, World } from '@dimforge/rapier3d-compat';
import { BODY, MOVE } from '../config/game';
import { Surface, type BuiltMap } from '../maps/types';

type Rapier = (typeof import('@dimforge/rapier3d-compat'))['default'];

const GROUP_WORLD = (0x0001 << 16) | 0xffff;
/** Probe capsules and queries only ever see the static world. */
const GROUP_QUERY = (0x0002 << 16) | 0x0001;

/** The physics library, once initPhysics() has loaded it. */
let RAPIER: Rapier;
let ready: Promise<void> | null = null;

/**
 * Loads the Rapier WebAssembly module. Safe to call more than once. The library is imported here and not
 * at the top of the file, so that a browser can show its first screen before a megabyte of physics has
 * arrived; nothing may build a PhysicsWorld until this has resolved.
 */
export function initPhysics(): Promise<void> {
  if (!ready) {
    ready = import('@dimforge/rapier3d-compat').then(
      async (m) => {
        await m.default.init();
        RAPIER = m.default;
      },
      (e: unknown) => {
        // a failed download can be tried again
        ready = null;
        throw e;
      },
    );
  }
  return ready;
}

export interface RayHit {
  /** Distance along the ray. */
  t: number;
  nx: number;
  ny: number;
  nz: number;
  surface: Surface;
}

export interface MoveResult {
  x: number;
  y: number;
  z: number;
  grounded: boolean;
}

const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };

export class PhysicsWorld {
  readonly map: BuiltMap;
  /** Result of the last successful raycast. */
  readonly hit: RayHit = { t: 0, nx: 0, ny: 1, nz: 0, surface: Surface.None };
  /** Movement actually achieved by the last movePlayer call. */
  readonly move: MoveResult = { x: 0, y: 0, z: 0, grounded: false };

  private readonly world: World;
  private readonly kcc: KinematicCharacterController;
  private readonly probeStand: Collider;
  private readonly probeCrouch: Collider;
  private readonly standShape: Capsule;
  private readonly surfaces = new Map<number, Surface>();
  private readonly ray: Ray;
  private readonly tmp = { x: 0, y: 0, z: 0 };
  private readonly desired = { x: 0, y: 0, z: 0 };

  constructor(map: BuiltMap) {
    this.map = map;
    const world = new RAPIER.World({ x: 0, y: -MOVE.gravity, z: 0 });
    this.world = world;

    for (const p of map.prims) {
      if (!p.collide) continue;
      const desc =
        p.shape === 'cyl'
          ? RAPIER.ColliderDesc.cylinder(p.hy, p.hx)
          : RAPIER.ColliderDesc.cuboid(p.hx, p.hy, p.hz);
      desc.setTranslation(p.x, p.y, p.z);
      if (p.rotY !== 0 || p.pitch !== 0) {
        // orientation = yaw about Y applied after pitch about local Z
        const sy = Math.sin(p.rotY / 2);
        const cy = Math.cos(p.rotY / 2);
        const sz = Math.sin(p.pitch / 2);
        const cz = Math.cos(p.pitch / 2);
        desc.setRotation({ x: sy * sz, y: sy * cz, z: cy * sz, w: cy * cz });
      }
      desc.setCollisionGroups(GROUP_WORLD);
      const collider = world.createCollider(desc);
      this.surfaces.set(collider.handle, p.surface);
    }

    const r = BODY.radius;
    const standHalf = BODY.standHeight / 2 - r;
    const crouchHalf = BODY.crouchHeight / 2 - r;
    this.probeStand = world.createCollider(
      RAPIER.ColliderDesc.capsule(standHalf, r).setCollisionGroups(GROUP_QUERY),
    );
    this.probeCrouch = world.createCollider(
      RAPIER.ColliderDesc.capsule(crouchHalf, r).setCollisionGroups(GROUP_QUERY),
    );
    // slightly slimmer so a player hugging a wall can still stand up
    this.standShape = new RAPIER.Capsule(standHalf, r - 0.03);

    const kcc = world.createCharacterController(MOVE.skin);
    kcc.enableAutostep(MOVE.stepUp, 0.15, false);
    kcc.enableSnapToGround(MOVE.snapToGround);
    kcc.setMaxSlopeClimbAngle((MOVE.maxSlopeDeg * Math.PI) / 180);
    kcc.setMinSlopeSlideAngle((MOVE.slideSlopeDeg * Math.PI) / 180);
    kcc.setApplyImpulsesToDynamicBodies(false);
    this.kcc = kcc;

    this.ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    // one step so the broad phase knows about every collider before the first query
    world.step();
  }

  /**
   * Tries to move a player whose feet are at (x, y, z) by (dx, dy, dz), sliding along and stepping over
   * geometry. The achieved movement and grounded state are left in `this.move`.
   */
  movePlayer(x: number, y: number, z: number, crouched: boolean, dx: number, dy: number, dz: number): void {
    const probe = crouched ? this.probeCrouch : this.probeStand;
    const half = (crouched ? BODY.crouchHeight : BODY.standHeight) / 2;
    const t = this.tmp;
    t.x = x;
    t.y = y + half;
    t.z = z;
    probe.setTranslation(t);
    const d = this.desired;
    d.x = dx;
    d.y = dy;
    d.z = dz;
    this.kcc.computeColliderMovement(probe, d, undefined, GROUP_QUERY);
    const m = this.kcc.computedMovement();
    this.move.x = m.x;
    this.move.y = m.y;
    this.move.z = m.z;
    this.move.grounded = this.kcc.computedGrounded();
  }

  /** True when there is headroom to stand up at this feet position. */
  canStand(x: number, y: number, z: number): boolean {
    const t = this.tmp;
    t.x = x;
    t.y = y + BODY.standHeight / 2 + 0.04;
    t.z = z;
    return this.world.intersectionWithShape(t, IDENTITY, this.standShape, undefined, GROUP_QUERY) === null;
  }

  /**
   * Casts a ray against static geometry. (dx, dy, dz) must be a unit vector. On a hit, returns true and
   * fills `this.hit`.
   */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): boolean {
    const ray = this.ray;
    ray.origin.x = ox;
    ray.origin.y = oy;
    ray.origin.z = oz;
    ray.dir.x = dx;
    ray.dir.y = dy;
    ray.dir.z = dz;
    const res = this.world.castRayAndGetNormal(ray, maxDist, true, undefined, GROUP_QUERY);
    if (!res) return false;
    const h = this.hit;
    h.t = res.timeOfImpact;
    h.nx = res.normal.x;
    h.ny = res.normal.y;
    h.nz = res.normal.z;
    h.surface = this.surfaces.get(res.collider.handle) ?? Surface.Concrete;
    return true;
  }

  /** True when nothing solid lies on the straight line between the two points. */
  lineOfSight(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-4) return true;
    const ray = this.ray;
    ray.origin.x = ax;
    ray.origin.y = ay;
    ray.origin.z = az;
    ray.dir.x = dx / len;
    ray.dir.y = dy / len;
    ray.dir.z = dz / len;
    return this.world.castRay(ray, len - 0.02, true, undefined, GROUP_QUERY) === null;
  }

  /** Height of the ground under a point, or null when there is none within `maxDrop`. */
  groundBelow(x: number, y: number, z: number, maxDrop = 20): number | null {
    return this.raycast(x, y, z, 0, -1, 0, maxDrop) ? y - this.hit.t : null;
  }

  free(): void {
    this.world.free();
  }
}

const worlds = new Map<string, PhysicsWorld>();

/** Builds the collision world for a map. Call initPhysics() first. */
export function createPhysicsWorld(map: BuiltMap): PhysicsWorld {
  return new PhysicsWorld(map);
}

/** A cached world per map, for read-only users such as tests and tools. */
export function sharedPhysicsWorld(map: BuiltMap): PhysicsWorld {
  let w = worlds.get(map.id);
  if (!w || w.map !== map) {
    w = new PhysicsWorld(map);
    worlds.set(map.id, w);
  }
  return w;
}
