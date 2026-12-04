/** What a surface sounds and looks like when walked on or shot. Sent as one byte in shot events. */
export enum Surface {
  Sand = 0,
  Concrete = 1,
  Metal = 2,
  Wood = 3,
  Cloth = 4,
  Water = 5,
  /** A shot that hit a player. */
  Flesh = 6,
  /** A shot that hit nothing within range. */
  None = 7,
}

/** Look of a primitive. The client maps each of these to one shared PBR material. */
export type MaterialId =
  | 'sand'
  | 'dirt'
  | 'asphalt'
  | 'concrete'
  | 'stone'
  | 'plaster_warm'
  | 'plaster_white'
  | 'plaster_ochre'
  | 'plaster_rose'
  | 'brick'
  | 'wood'
  | 'wood_dark'
  | 'metal'
  | 'metal_rust'
  | 'metal_yellow'
  | 'container_blue'
  | 'container_red'
  | 'container_green'
  | 'container_orange'
  | 'cloth_red'
  | 'cloth_blue'
  | 'cloth_sand'
  | 'sandbag'
  | 'glass_dark'
  | 'roof'
  | 'rubber'
  | 'water';

export const MATERIAL_SURFACE: Readonly<Record<MaterialId, Surface>> = {
  sand: Surface.Sand,
  dirt: Surface.Sand,
  asphalt: Surface.Concrete,
  concrete: Surface.Concrete,
  stone: Surface.Concrete,
  plaster_warm: Surface.Concrete,
  plaster_white: Surface.Concrete,
  plaster_ochre: Surface.Concrete,
  plaster_rose: Surface.Concrete,
  brick: Surface.Concrete,
  wood: Surface.Wood,
  wood_dark: Surface.Wood,
  metal: Surface.Metal,
  metal_rust: Surface.Metal,
  metal_yellow: Surface.Metal,
  container_blue: Surface.Metal,
  container_red: Surface.Metal,
  container_green: Surface.Metal,
  container_orange: Surface.Metal,
  cloth_red: Surface.Cloth,
  cloth_blue: Surface.Cloth,
  cloth_sand: Surface.Cloth,
  sandbag: Surface.Sand,
  glass_dark: Surface.Concrete,
  roof: Surface.Concrete,
  rubber: Surface.Concrete,
  water: Surface.Water,
};

export type PrimShape = 'box' | 'cyl';

/**
 * One primitive solid. Every kit piece expands into a handful of these. The server and client build
 * collision from the ones marked `collide`; the client builds meshes from the ones marked `render`.
 */
export interface Prim {
  shape: PrimShape;
  /** Centre. */
  x: number;
  y: number;
  z: number;
  /** Half extents. For a cylinder hx is the radius and hy the half height (hz is unused). */
  hx: number;
  hy: number;
  hz: number;
  /** Rotation about Y in radians, applied after pitch. */
  rotY: number;
  /** Rotation about the local Z axis in radians (ramps, sloped awnings). */
  pitch: number;
  mat: MaterialId;
  surface: Surface;
  collide: boolean;
  render: boolean;
  /** Primitives with the same key are drawn with one instanced mesh. */
  instance?: string;
  /** Skip in the shadow pass (thin cloth, tiny trim). */
  noShadow?: boolean;
}

export interface MapPiece {
  kit: string;
  /** Centre of the footprint, at the base of the piece. */
  pos: [number, number, number];
  /** Meaning depends on the kit; usually [width (local X), height, depth (local Z)]. */
  size?: number[];
  /** Degrees about Y. */
  rot?: number;
  mat?: MaterialId;
  /** Keep this piece out of the mirrored copy (anything that straddles the centre line). */
  once?: boolean;
  /** Wall openings: [offset along the wall from its centre, width, bottom, height]. */
  openings?: number[][];
  /** Building dressing for `block`: 'house' adds windows and a cornice, 'warehouse' adds ribs. */
  facade?: string;
  /** Free-form extra for a kit (awning colour, container variant…). */
  variant?: string;
}

export interface MapEnvironment {
  /** Direction the sunlight travels (from the sun toward the ground). */
  sunDir: [number, number, number];
  sunColor: string;
  sunIntensity: number;
  skyTop: string;
  skyHorizon: string;
  groundColor: string;
  fogColor: string;
  fogDensity: number;
  ambient: number;
  exposure: number;
}

export interface MapHotspot {
  pos: [number, number, number];
  lane: string;
}

export interface MapLayout {
  id: string;
  name: string;
  description: string;
  /** When set, every piece, spawn and hotspot not marked `once` is duplicated mirrored across z = 0. */
  mirrorZ?: boolean;
  /** Box used to quantise positions on the wire. Must contain everything a player can reach. */
  bounds: { min: [number, number, number]; max: [number, number, number] };
  /** Rectangle the invisible boundary walls enclose: [minX, minZ, maxX, maxZ]. */
  playArea: [number, number, number, number];
  /** Anything below this height dies. */
  killY: number;
  killZones?: { min: [number, number, number]; max: [number, number, number] }[];
  environment: MapEnvironment;
  /** [x, y, z, yaw in degrees]. Red spawns are the mirrored blue ones when mirrorZ is set and red is omitted. */
  spawns: { blue: number[][]; red?: number[][] };
  hotspots: MapHotspot[];
  pieces: MapPiece[];
}

export interface SpawnPoint {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface Aabb {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface BuiltMap {
  id: string;
  /** Index on the wire. */
  index: number;
  name: string;
  layout: MapLayout;
  prims: Prim[];
  bounds: Aabb;
  killY: number;
  killZones: Aabb[];
  spawns: { blue: SpawnPoint[]; red: SpawnPoint[] };
  hotspots: { x: number; y: number; z: number; lane: string }[];
}
