import { buildMap } from './build';
import dustYardJson from './dust-yard.json';
import rustHarborJson from './rust-harbor.json';
import type { BuiltMap, MapLayout } from './types';

export * from './types';
export { buildMap } from './build';
export { collisionMesh, primToWorld } from './geometry';
export { KIT_NAMES, PrimSink, expandPiece } from './kit';

/** Order here is the map index on the wire. Append only. */
const LAYOUTS: MapLayout[] = [dustYardJson as unknown as MapLayout, rustHarborJson as unknown as MapLayout];

export const MAP_IDS: readonly string[] = LAYOUTS.map((l) => l.id);
export const MAP_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  LAYOUTS.map((l) => [l.id, l.name]),
);
export const DEFAULT_MAP = 'dust-yard';

const cache = new Map<string, BuiltMap>();

export function getMap(id: string): BuiltMap {
  let built = cache.get(id);
  if (!built) {
    const index = LAYOUTS.findIndex((l) => l.id === id);
    if (index < 0) throw new Error(`Unknown map "${id}"`);
    built = buildMap(LAYOUTS[index]!, index);
    cache.set(id, built);
  }
  return built;
}

export function getLayout(id: string): MapLayout {
  const l = LAYOUTS.find((x) => x.id === id);
  if (!l) throw new Error(`Unknown map "${id}"`);
  return l;
}

/** Registers a layout at runtime (the dev map editor uses this to preview edits). */
export function registerLayout(layout: MapLayout): BuiltMap {
  const i = LAYOUTS.findIndex((l) => l.id === layout.id);
  if (i >= 0) LAYOUTS[i] = layout;
  else LAYOUTS.push(layout);
  cache.delete(layout.id);
  return getMap(layout.id);
}
