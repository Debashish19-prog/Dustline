import { PrimSink, expandPiece } from './kit';
import type { Aabb, BuiltMap, MapLayout, MapPiece, SpawnPoint } from './types';

const DEG = Math.PI / 180;

function mirrorPiece(p: MapPiece): MapPiece {
  return { ...p, pos: [p.pos[0], p.pos[1], -p.pos[2]], rot: -(p.rot ?? 0) };
}

function toSpawn(s: number[]): SpawnPoint {
  return { x: s[0]!, y: s[1]!, z: s[2]!, yaw: (s[3] ?? 0) * DEG };
}

/** Expands a layout into primitives, spawn points and bounds. Pure and deterministic. */
export function buildMap(layout: MapLayout, index: number): BuiltMap {
  const sink = new PrimSink();
  for (const piece of layout.pieces) {
    expandPiece(piece, sink);
    if (layout.mirrorZ && !piece.once) expandPiece(mirrorPiece(piece), sink);
  }

  // invisible boundary walls
  const [minX, minZ, maxX, maxZ] = layout.playArea;
  const wallH = 40;
  const t = 2;
  const midX = (minX + maxX) / 2;
  const midZ = (minZ + maxZ) / 2;
  const spanX = maxX - minX + t * 2;
  const spanZ = maxZ - minZ + t * 2;
  sink.frame(0, layout.bounds.min[1], 0, 0);
  sink.box(midX, wallH / 2, minZ - t / 2, spanX, wallH, t, 'concrete', { render: false });
  sink.box(midX, wallH / 2, maxZ + t / 2, spanX, wallH, t, 'concrete', { render: false });
  sink.box(minX - t / 2, wallH / 2, midZ, t, wallH, spanZ, 'concrete', { render: false });
  sink.box(maxX + t / 2, wallH / 2, midZ, t, wallH, spanZ, 'concrete', { render: false });

  const blue = layout.spawns.blue.map(toSpawn);
  let red: SpawnPoint[];
  if (layout.spawns.red) red = layout.spawns.red.map(toSpawn);
  else if (layout.mirrorZ) red = blue.map((s) => ({ x: s.x, y: s.y, z: -s.z, yaw: Math.PI - s.yaw }));
  else throw new Error(`Map ${layout.id} has no red spawns`);

  const hotspots: BuiltMap['hotspots'] = [];
  for (const h of layout.hotspots) {
    hotspots.push({ x: h.pos[0], y: h.pos[1], z: h.pos[2], lane: h.lane });
    if (layout.mirrorZ && Math.abs(h.pos[2]) > 0.01)
      hotspots.push({ x: h.pos[0], y: h.pos[1], z: -h.pos[2], lane: h.lane });
  }

  const toAabb = (b: { min: number[]; max: number[] }): Aabb => ({
    minX: b.min[0]!,
    minY: b.min[1]!,
    minZ: b.min[2]!,
    maxX: b.max[0]!,
    maxY: b.max[1]!,
    maxZ: b.max[2]!,
  });

  return {
    id: layout.id,
    index,
    name: layout.name,
    layout,
    prims: sink.prims,
    bounds: toAabb(layout.bounds),
    killY: layout.killY,
    killZones: (layout.killZones ?? []).map(toAabb),
    spawns: { blue, red },
    hotspots,
  };
}
