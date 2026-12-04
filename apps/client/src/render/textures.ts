/**
 * Every surface texture in the game is painted here, in code, when a map loads. Nothing is downloaded:
 * colour and normal maps are generated from tileable noise, so the art is original, tiny, and identical
 * on every device. Swapping in photographic PBR sets later only means replacing `lookFor`.
 */
import type { MaterialId } from '@dustline/shared';
import * as THREE from 'three';

export interface SurfaceLook {
  color: THREE.CanvasTexture;
  normal: THREE.CanvasTexture | null;
  roughness: number;
  metalness: number;
  /** World metres covered by one repeat of the texture. */
  tile: number;
  normalScale: number;
  transparent?: boolean;
  opacity?: number;
}

interface Px {
  r: number;
  g: number;
  b: number;
  /** Height 0–1, turned into the normal map. */
  h: number;
}

interface Recipe {
  tile: number;
  rough: number;
  metal: number;
  /** Texture edge in pixels. */
  size: number;
  bump: number;
  paint(u: number, v: number, o: Px): void;
  transparent?: boolean;
  opacity?: number;
}

// --- tileable noise -----------------------------------------------------------------------------------

function hash(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise on a lattice that wraps every `period` cells. */
function vnoise(x: number, y: number, px: number, py: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const xa = ((x0 % px) + px) % px;
  const ya = ((y0 % py) + py) % py;
  const xb = (xa + 1) % px;
  const yb = (ya + 1) % py;
  const a = hash(xa, ya, seed);
  const b = hash(xb, ya, seed);
  const c = hash(xa, yb, seed);
  const d = hash(xb, yb, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Fractal noise over the unit square, tileable. `fx`/`fy` are the base cell counts along each axis. */
function fbm(u: number, v: number, fx: number, fy: number, octaves: number, seed: number): number {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  let ax = fx;
  let ay = fy;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(u * ax, v * ay, ax, ay, seed + o * 31);
    norm += amp;
    amp *= 0.5;
    ax *= 2;
    ay *= 2;
  }
  return sum / norm;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
type Rgb = readonly [number, number, number];

function shade(o: Px, c: Rgb, k: number): void {
  o.r = c[0] * k;
  o.g = c[1] * k;
  o.b = c[2] * k;
}

function blend(o: Px, c: Rgb, t: number): void {
  o.r += (c[0] - o.r) * t;
  o.g += (c[1] - o.g) * t;
  o.b += (c[2] - o.b) * t;
}

// --- recipes ------------------------------------------------------------------------------------------

function plaster(base: Rgb, seed: number): Recipe {
  return {
    tile: 3.2,
    rough: 0.93,
    metal: 0,
    size: 256,
    bump: 1.1,
    paint(u, v, o) {
      const blotch = fbm(u, v, 3, 3, 4, seed);
      const fine = fbm(u, v, 48, 48, 2, seed + 7);
      // rain streaks run down the wall
      const streak = fbm(u, v, 22, 2, 3, seed + 3);
      shade(o, base, 0.84 + blotch * 0.24 + fine * 0.07 - smooth(0.62, 0.9, streak) * 0.1);
      // hairline cracks, and only where the wall is already weathered
      const crack = Math.abs(fbm(u, v, 4, 4, 4, seed + 11) - 0.5);
      const worn = smooth(0.5, 0.7, fbm(u, v, 2, 2, 2, seed + 13));
      const c = (1 - smooth(0, 0.0045, crack)) * worn;
      blend(o, [96, 80, 64], c * 0.4);
      // patches where the render has come away to a paler coat
      const patch = smooth(0.7, 0.78, fbm(u, v, 4, 4, 3, seed + 19));
      blend(o, [232, 222, 204], patch * 0.35);
      o.h = 0.5 + blotch * 0.25 + fine * 0.25 - c * 0.3 - patch * 0.15;
    },
  };
}

function container(base: Rgb, seed: number): Recipe {
  return {
    tile: 2.4,
    rough: 0.58,
    metal: 0.35,
    size: 256,
    bump: 2.6,
    paint(u, v, o) {
      // corrugation: twelve flat-topped ribs across the tile
      const rib = Math.abs(((u * 12) % 1) - 0.5) * 2;
      const profile = smooth(0.25, 0.55, rib);
      const wear = fbm(u, v, 6, 6, 4, seed);
      const streak = fbm(u, v, 30, 2, 3, seed + 5);
      shade(o, base, 0.8 + profile * 0.22 + wear * 0.16);
      const rust = smooth(0.6, 0.78, wear * 0.6 + streak * 0.5);
      blend(o, [126, 68, 38], rust * 0.75);
      const chip = smooth(0.8, 0.86, fbm(u, v, 40, 40, 2, seed + 9));
      blend(o, [60, 54, 50], chip * 0.6);
      o.h = profile * 0.9 + wear * 0.08;
    },
  };
}

function cloth(base: Rgb, seed: number): Recipe {
  return {
    tile: 1.6,
    rough: 0.96,
    metal: 0,
    size: 256,
    bump: 0.9,
    paint(u, v, o) {
      const weave = Math.sin(u * Math.PI * 2 * 72) * Math.sin(v * Math.PI * 2 * 72);
      const fold = fbm(u, v, 3, 5, 3, seed);
      const stripe = smooth(0.42, 0.5, Math.abs(((u * 4) % 1) - 0.5));
      shade(o, base, 0.78 + fold * 0.3 + weave * 0.04 + stripe * 0.06);
      const fade = fbm(u, v, 5, 5, 3, seed + 3);
      blend(o, [220, 206, 180], smooth(0.55, 0.9, fade) * 0.25);
      o.h = fold * 0.8 + weave * 0.08;
    },
  };
}

function wood(base: Rgb, seed: number): Recipe {
  return {
    tile: 2,
    rough: 0.82,
    metal: 0,
    size: 256,
    bump: 1.5,
    paint(u, v, o) {
      const planks = 6;
      const row = Math.floor(v * planks);
      const inPlank = (v * planks) % 1;
      const tint = hash(row, 3, seed);
      const grain = fbm(u + tint * 3.7, v, 3, 96, 3, seed + row);
      const knot = smooth(0.78, 0.9, fbm(u + tint, v, 6, 12, 2, seed + 40));
      shade(o, base, 0.72 + tint * 0.26 + grain * 0.22 - knot * 0.25);
      const gap = 1 - smooth(0.02, 0.07, Math.min(inPlank, 1 - inPlank));
      // butt joints, staggered per row
      const joint = 1 - smooth(0.004, 0.012, Math.abs(((u + tint) % 0.5) - 0.25));
      blend(o, [34, 24, 16], Math.max(gap, joint * 0.8) * 0.85);
      o.h = 0.6 + grain * 0.25 - Math.max(gap, joint) * 0.6;
    },
  };
}

const RECIPES: Record<MaterialId, Recipe> = {
  sand: {
    tile: 6,
    rough: 0.97,
    metal: 0,
    size: 512,
    bump: 1.4,
    paint(u, v, o) {
      const dune = fbm(u, v, 3, 3, 5, 1);
      const grain = fbm(u, v, 96, 96, 2, 2);
      const ripple = Math.sin((v + dune * 0.12) * Math.PI * 2 * 26) * 0.5 + 0.5;
      shade(o, [205, 170, 118], 0.8 + dune * 0.26 + grain * 0.1 + ripple * 0.035);
      // darker, damper drifts and scattered pebbles
      blend(o, [150, 116, 76], smooth(0.58, 0.8, fbm(u, v, 5, 5, 3, 5)) * 0.4);
      const pebble = smooth(0.82, 0.88, fbm(u, v, 64, 64, 2, 9));
      blend(o, [112, 96, 78], pebble * 0.7);
      o.h = dune * 0.5 + grain * 0.2 + ripple * 0.1 + pebble * 0.4;
    },
  },
  dirt: {
    tile: 4,
    rough: 0.96,
    metal: 0,
    size: 256,
    bump: 1.6,
    paint(u, v, o) {
      const n = fbm(u, v, 4, 4, 5, 21);
      const grain = fbm(u, v, 64, 64, 2, 22);
      shade(o, [142, 110, 78], 0.78 + n * 0.3 + grain * 0.12);
      const pebble = smooth(0.74, 0.82, fbm(u, v, 40, 40, 2, 23));
      blend(o, [98, 86, 72], pebble * 0.7);
      o.h = n * 0.5 + grain * 0.2 + pebble * 0.45;
    },
  },
  asphalt: {
    tile: 4,
    rough: 0.9,
    metal: 0,
    size: 512,
    bump: 1.3,
    paint(u, v, o) {
      const n = fbm(u, v, 4, 4, 4, 31);
      const speck = fbm(u, v, 128, 128, 2, 32);
      shade(o, [84, 82, 80], 0.74 + n * 0.3 + speck * 0.22);
      const crack = 1 - smooth(0, 0.01, Math.abs(fbm(u, v, 4, 4, 4, 33) - 0.5));
      blend(o, [30, 28, 26], crack * 0.8);
      // sand blown across the road
      blend(o, [188, 158, 112], smooth(0.55, 0.85, fbm(u, v, 3, 3, 4, 34)) * 0.4);
      o.h = 0.5 + speck * 0.35 - crack * 0.5;
    },
  },
  concrete: {
    tile: 3,
    rough: 0.9,
    metal: 0,
    size: 256,
    bump: 1.2,
    paint(u, v, o) {
      const n = fbm(u, v, 3, 3, 4, 41);
      const pores = smooth(0.7, 0.78, fbm(u, v, 72, 72, 2, 42));
      shade(o, [156, 150, 140], 0.82 + n * 0.24);
      blend(o, [92, 88, 82], pores * 0.6);
      const seam = 1 - smooth(0.006, 0.016, Math.min(Math.abs(((u * 2) % 1) - 0.5), Math.abs(((v * 2) % 1) - 0.5)));
      blend(o, [70, 66, 62], seam * 0.7);
      blend(o, [120, 100, 74], smooth(0.55, 0.9, fbm(u, v, 20, 2, 3, 43)) * 0.22);
      o.h = 0.6 + n * 0.2 - pores * 0.3 - seam * 0.5;
    },
  },
  stone: {
    tile: 2.4,
    rough: 0.88,
    metal: 0,
    size: 256,
    bump: 2,
    paint(u, v, o) {
      const rows = 6;
      const row = Math.floor(v * rows);
      const uu = u * 4 + (row % 2) * 0.5;
      const col = Math.floor(uu);
      const fx = uu % 1;
      const fy = (v * rows) % 1;
      const tint = hash(col % 4, row, 51);
      const n = fbm(u, v, 24, 24, 3, 52);
      shade(o, [168, 150, 124], 0.74 + tint * 0.28 + n * 0.14);
      const edge = Math.min(fx, 1 - fx, fy * 0.66, (1 - fy) * 0.66);
      const gap = 1 - smooth(0.02, 0.06, edge);
      blend(o, [86, 72, 56], gap * 0.85);
      o.h = 0.7 + n * 0.2 - gap * 0.7 + tint * 0.08;
    },
  },
  plaster_warm: plaster([216, 188, 148], 61),
  plaster_white: plaster([228, 220, 204], 62),
  plaster_ochre: plaster([208, 154, 88], 63),
  plaster_rose: plaster([202, 146, 126], 64),
  brick: {
    tile: 2,
    rough: 0.9,
    metal: 0,
    size: 256,
    bump: 2.2,
    paint(u, v, o) {
      const rows = 10;
      const row = Math.floor(v * rows);
      const uu = u * 4 + (row % 2) * 0.5;
      const col = Math.floor(uu);
      const fx = uu % 1;
      const fy = (v * rows) % 1;
      const tint = hash(col % 4, row, 71);
      const n = fbm(u, v, 40, 40, 3, 72);
      shade(o, [164, 88, 64], 0.72 + tint * 0.34 + n * 0.14);
      const edge = Math.min(fx * 2.5, (1 - fx) * 2.5, fy, 1 - fy);
      const mortar = 1 - smooth(0.06, 0.14, edge);
      blend(o, [196, 184, 164], mortar * 0.9);
      o.h = 0.75 + n * 0.15 - mortar * 0.6;
    },
  },
  wood: wood([156, 112, 68], 81),
  wood_dark: wood([98, 68, 42], 82),
  metal: {
    tile: 2,
    rough: 0.48,
    metal: 0.85,
    size: 256,
    bump: 0.7,
    paint(u, v, o) {
      const brushed = fbm(u, v, 3, 128, 3, 91);
      const n = fbm(u, v, 5, 5, 3, 92);
      shade(o, [128, 132, 136], 0.76 + brushed * 0.22 + n * 0.14);
      const scratch = smooth(0.82, 0.86, fbm(u, v, 96, 6, 2, 93));
      blend(o, [190, 194, 198], scratch * 0.5);
      o.h = 0.5 + brushed * 0.3 - scratch * 0.3;
    },
  },
  metal_rust: {
    tile: 2,
    rough: 0.84,
    metal: 0.4,
    size: 256,
    bump: 1.6,
    paint(u, v, o) {
      const n = fbm(u, v, 5, 5, 5, 101);
      const fine = fbm(u, v, 64, 64, 2, 102);
      shade(o, [112, 110, 108], 0.8 + fine * 0.2);
      const rust = smooth(0.36, 0.62, n);
      blend(o, [138, 74, 38], rust * 0.9);
      blend(o, [84, 40, 22], smooth(0.62, 0.8, n) * 0.6);
      o.h = 0.4 + rust * 0.4 + fine * 0.2;
    },
  },
  metal_yellow: {
    tile: 2,
    rough: 0.55,
    metal: 0.3,
    size: 256,
    bump: 1,
    paint(u, v, o) {
      const n = fbm(u, v, 4, 4, 4, 111);
      shade(o, [226, 178, 40], 0.84 + n * 0.2);
      const chip = smooth(0.66, 0.72, fbm(u, v, 28, 28, 3, 112));
      blend(o, [58, 54, 52], chip * 0.85);
      blend(o, [140, 78, 36], smooth(0.6, 0.85, fbm(u, v, 24, 3, 3, 113)) * 0.35);
      o.h = 0.6 + n * 0.15 - chip * 0.4;
    },
  },
  container_blue: container([44, 92, 156], 121),
  container_red: container([166, 56, 46], 122),
  container_green: container([56, 114, 82], 123),
  container_orange: container([208, 114, 46], 124),
  cloth_red: cloth([176, 52, 46], 131),
  cloth_blue: cloth([48, 90, 166], 132),
  cloth_sand: cloth([210, 188, 144], 133),
  sandbag: {
    tile: 1.2,
    rough: 0.97,
    metal: 0,
    size: 256,
    bump: 2.8,
    paint(u, v, o) {
      const rows = 4;
      const row = Math.floor(v * rows);
      const uu = u * 2 + (row % 2) * 0.5;
      const fx = (uu % 1) - 0.5;
      const fy = ((v * rows) % 1) - 0.5;
      // each bag is a soft pillow
      const pillow = clamp01(1 - (fx * fx * 4) ** 2 - (fy * fy * 4) ** 2);
      const weave = Math.sin(u * Math.PI * 2 * 90) * Math.sin(v * Math.PI * 2 * 90);
      const n = fbm(u, v, 8, 8, 3, 141);
      const tint = hash(Math.floor(uu) % 2, row, 142);
      shade(o, [172, 150, 108], 0.56 + pillow * 0.34 + n * 0.16 + weave * 0.04 + tint * 0.1);
      o.h = Math.sqrt(pillow) * 0.9 + weave * 0.03;
    },
  },
  glass_dark: {
    tile: 2,
    rough: 0.14,
    metal: 0.1,
    size: 128,
    bump: 0.2,
    paint(u, v, o) {
      const n = fbm(u, v, 3, 3, 3, 151);
      shade(o, [30, 42, 56], 0.8 + n * 0.3);
      // dust in the corners of each pane
      const fx = Math.abs(((u * 2) % 1) - 0.5);
      const fy = Math.abs(((v * 2) % 1) - 0.5);
      blend(o, [150, 132, 104], smooth(0.36, 0.5, Math.max(fx, fy)) * 0.5);
      o.h = 0.5;
    },
  },
  roof: {
    tile: 3,
    rough: 0.95,
    metal: 0,
    size: 256,
    bump: 1.4,
    paint(u, v, o) {
      const n = fbm(u, v, 4, 4, 4, 161);
      const gravel = fbm(u, v, 96, 96, 2, 162);
      shade(o, [124, 106, 88], 0.72 + n * 0.3 + gravel * 0.2);
      blend(o, [176, 150, 110], smooth(0.5, 0.85, fbm(u, v, 3, 3, 3, 163)) * 0.35);
      o.h = n * 0.3 + gravel * 0.6;
    },
  },
  rubber: {
    tile: 1,
    rough: 0.92,
    metal: 0,
    size: 128,
    bump: 1.2,
    paint(u, v, o) {
      const tread = smooth(0.3, 0.5, Math.abs(((u * 10 + v * 3) % 1) - 0.5));
      const n = fbm(u, v, 16, 16, 2, 171);
      shade(o, [36, 35, 36], 0.7 + n * 0.3 + tread * 0.2);
      blend(o, [150, 128, 96], smooth(0.6, 0.9, n) * 0.25);
      o.h = tread * 0.8;
    },
  },
  water: {
    tile: 8,
    rough: 0.08,
    metal: 0.1,
    size: 256,
    bump: 1.8,
    transparent: true,
    opacity: 0.9,
    paint(u, v, o) {
      const wave = fbm(u, v, 6, 6, 4, 181);
      const chop = fbm(u, v, 24, 24, 2, 182);
      shade(o, [32, 74, 92], 0.7 + wave * 0.5);
      o.h = wave * 0.7 + chop * 0.3;
    },
  },
};

// --- baking ------------------------------------------------------------------------------------------

export interface TextureOptions {
  normalMaps: boolean;
  anisotropy: number;
  /** Largest texture edge allowed, per the performance budget. */
  maxSize: number;
}

function bake(recipe: Recipe, opts: TextureOptions): { color: THREE.CanvasTexture; normal: THREE.CanvasTexture | null } {
  const size = Math.min(recipe.size, opts.maxSize);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const height = opts.normalMaps ? new Float32Array(size * size) : null;
  const px: Px = { r: 0, g: 0, b: 0, h: 0 };
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      recipe.paint(x / size, v, px);
      const i = (y * size + x) * 4;
      data[i] = px.r;
      data[i + 1] = px.g;
      data[i + 2] = px.b;
      data[i + 3] = 255;
      if (height) height[y * size + x] = px.h;
    }
  }
  ctx.putImageData(img, 0, 0);
  const color = new THREE.CanvasTexture(canvas);
  color.colorSpace = THREE.SRGBColorSpace;
  color.wrapS = color.wrapT = THREE.RepeatWrapping;
  color.anisotropy = opts.anisotropy;

  let normal: THREE.CanvasTexture | null = null;
  if (height) {
    const nc = document.createElement('canvas');
    nc.width = nc.height = size;
    const nctx = nc.getContext('2d')!;
    const nimg = nctx.createImageData(size, size);
    const nd = nimg.data;
    const k = recipe.bump * (size / 256) * 2.2;
    for (let y = 0; y < size; y++) {
      const ym = ((y - 1 + size) % size) * size;
      const yp = ((y + 1) % size) * size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;
        const dx = (height[y * size + xp]! - height[y * size + xm]!) * k;
        // canvas rows run downward while texture v runs upward
        const dy = (height[ym + x]! - height[yp + x]!) * k;
        const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
        const i = (y * size + x) * 4;
        nd[i] = (-dx * inv * 0.5 + 0.5) * 255;
        nd[i + 1] = (-dy * inv * 0.5 + 0.5) * 255;
        nd[i + 2] = (inv * 0.5 + 0.5) * 255;
        nd[i + 3] = 255;
      }
    }
    nctx.putImageData(nimg, 0, 0);
    normal = new THREE.CanvasTexture(nc);
    normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
    normal.anisotropy = opts.anisotropy;
  }
  return { color, normal };
}

/** Bakes surface looks on demand and keeps them for the life of the page. */
export class TextureLibrary {
  private readonly cache = new Map<MaterialId, SurfaceLook>();

  constructor(private readonly opts: TextureOptions) {}

  lookFor(id: MaterialId): SurfaceLook {
    let look = this.cache.get(id);
    if (!look) {
      const r = RECIPES[id];
      const { color, normal } = bake(r, this.opts);
      look = {
        color,
        normal,
        roughness: r.rough,
        metalness: r.metal,
        tile: r.tile,
        normalScale: 1,
        transparent: r.transparent,
        opacity: r.opacity,
      };
      this.cache.set(id, look);
    }
    return look;
  }

  dispose(): void {
    for (const l of this.cache.values()) {
      l.color.dispose();
      l.normal?.dispose();
    }
    this.cache.clear();
  }
}
