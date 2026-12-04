/** Navigation mesh for the bots, built from the same collision primitives players walk on. */
import { NavMeshQuery, init as initRecast, type NavMesh } from 'recast-navigation';
import { generateSoloNavMesh } from 'recast-navigation/generators';
import { BODY, MOVE } from '../config/game';
import { collisionMesh } from '../maps/geometry';
import type { BuiltMap } from '../maps/types';

let ready: Promise<void> | null = null;

/** Loads the recast WebAssembly module. Safe to call more than once. */
export function initNav(): Promise<void> {
  if (!ready) ready = initRecast();
  return ready;
}

/** Voxel size. Fine enough that 1.3 m stairways and 1.4 m doors stay open after the agent-radius margin. */
const CELL = 0.15;
const CELL_H = 0.1;

export class NavGraph {
  private readonly navMesh: NavMesh;
  private readonly query: NavMeshQuery;
  private readonly start = { x: 0, y: 0, z: 0 };
  private readonly end = { x: 0, y: 0, z: 0 };
  private readonly ext = { x: 1.2, y: 1.4, z: 1.2 };

  constructor(readonly map: BuiltMap) {
    const { positions, indices } = collisionMesh(map.prims);
    const res = generateSoloNavMesh(positions, indices, {
      cs: CELL,
      ch: CELL_H,
      walkableSlopeAngle: MOVE.maxSlopeDeg - 3,
      walkableHeight: Math.ceil(BODY.standHeight / CELL_H),
      walkableClimb: Math.floor(MOVE.stepUp / CELL_H),
      walkableRadius: Math.ceil((BODY.radius + 0.07) / CELL),
      maxEdgeLen: 60,
      maxSimplificationError: 1.1,
      // the generator squares these, so 6 keeps any island of 36 cells (under 1 m²) or more
      minRegionArea: 6,
      mergeRegionArea: 20,
      maxVertsPerPoly: 6,
      detailSampleDist: 6,
      detailSampleMaxError: 1,
    });
    if (!res.success) throw new Error(`Could not build the navmesh for ${map.id}: ${res.error}`);
    this.navMesh = res.navMesh;
    this.query = new NavMeshQuery(res.navMesh, { maxNodes: 2048 });
  }

  /**
   * Finds a walking route. Writes x, y, z triples into `out` and returns how many points there are
   * (0 when there is no route). The first point is the start itself.
   */
  findPath(ax: number, ay: number, az: number, bx: number, by: number, bz: number, out: number[]): number {
    const a = this.start;
    const b = this.end;
    a.x = ax;
    a.y = ay;
    a.z = az;
    b.x = bx;
    b.y = by;
    b.z = bz;
    const res = this.query.computePath(a, b, { halfExtents: this.ext });
    if (!res.success || res.path.length < 2) return 0;
    const pts = res.path;
    // a route that stops well short of the goal is not a route
    const last = pts[pts.length - 1]!;
    const dx = last.x - bx;
    const dz = last.z - bz;
    if (dx * dx + dz * dz > 4 || Math.abs(last.y - by) > 1.5) return 0;
    out.length = 0;
    for (const p of pts) out.push(p.x, p.y, p.z);
    return pts.length;
  }

  /** Nearest point on the mesh, or null when there is none close by. */
  closest(x: number, y: number, z: number): { x: number; y: number; z: number } | null {
    const a = this.start;
    a.x = x;
    a.y = y;
    a.z = z;
    const res = this.query.findClosestPoint(a, { halfExtents: this.ext });
    return res.success ? res.point : null;
  }

  free(): void {
    this.query.destroy();
    this.navMesh.destroy();
  }
}

const graphs = new Map<string, NavGraph>();

/** One navmesh per map, built on first use. Call initNav() first. */
export function getNavGraph(map: BuiltMap): NavGraph {
  let g = graphs.get(map.id);
  if (!g || g.map !== map) {
    g = new NavGraph(map);
    graphs.set(map.id, g);
  }
  return g;
}
