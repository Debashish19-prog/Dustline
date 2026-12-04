/**
 * The modular kit. Each kit turns one line of a map layout into primitive solids. Collision and render
 * geometry come from the same list, so what you see is what you bump into, while staying cheap: collision
 * only ever sees boxes and cylinders.
 */
import { hash32 } from '../math/rng';
import { MATERIAL_SURFACE, type MapPiece, type MaterialId, type Prim } from './types';

const DEG = Math.PI / 180;

export class PrimSink {
  readonly prims: Prim[] = [];
  private cx = 0;
  private cy = 0;
  private cz = 0;
  private rot = 0;
  private cos = 1;
  private sin = 0;

  /** Sets the frame the next primitives are placed in. */
  frame(x: number, y: number, z: number, rotDeg: number): void {
    this.cx = x;
    this.cy = y;
    this.cz = z;
    this.rot = rotDeg * DEG;
    this.cos = Math.cos(this.rot);
    this.sin = Math.sin(this.rot);
  }

  /**
   * Adds a box. (lx, ly, lz) is the centre in the piece's local frame with ly measured from the base;
   * (w, h, d) are full sizes.
   */
  box(
    lx: number,
    ly: number,
    lz: number,
    w: number,
    h: number,
    d: number,
    mat: MaterialId,
    opts: Partial<Pick<Prim, 'collide' | 'render' | 'instance' | 'noShadow' | 'pitch'>> & {
      yaw?: number;
    } = {},
  ): Prim {
    const p: Prim = {
      shape: 'box',
      x: this.cx + lx * this.cos + lz * this.sin,
      y: this.cy + ly,
      z: this.cz - lx * this.sin + lz * this.cos,
      hx: w / 2,
      hy: h / 2,
      hz: d / 2,
      rotY: this.rot + (opts.yaw ?? 0) * DEG,
      pitch: opts.pitch ?? 0,
      mat,
      surface: MATERIAL_SURFACE[mat],
      collide: opts.collide ?? true,
      render: opts.render ?? true,
    };
    if (opts.instance) p.instance = opts.instance;
    if (opts.noShadow) p.noShadow = true;
    this.prims.push(p);
    return p;
  }

  /** Adds an upright cylinder. ly is the centre height above the base. */
  cyl(
    lx: number,
    ly: number,
    lz: number,
    radius: number,
    h: number,
    mat: MaterialId,
    opts: Partial<Pick<Prim, 'collide' | 'render' | 'instance' | 'noShadow'>> = {},
  ): Prim {
    const p: Prim = {
      shape: 'cyl',
      x: this.cx + lx * this.cos + lz * this.sin,
      y: this.cy + ly,
      z: this.cz - lx * this.sin + lz * this.cos,
      hx: radius,
      hy: h / 2,
      hz: radius,
      rotY: this.rot,
      pitch: 0,
      mat,
      surface: MATERIAL_SURFACE[mat],
      collide: opts.collide ?? true,
      render: opts.render ?? true,
    };
    if (opts.instance) p.instance = opts.instance;
    if (opts.noShadow) p.noShadow = true;
    this.prims.push(p);
    return p;
  }
}

type Kit = (piece: MapPiece, s: PrimSink) => void;

const sz = (p: MapPiece, i: number, fallback: number): number => p.size?.[i] ?? fallback;

/** Stable pseudo-random value in [0, 1) for a piece, so dressing looks the same on every machine. */
function pieceRand(p: MapPiece, salt: number): number {
  return (
    hash32(
      Math.round(p.pos[0] * 16),
      Math.round(Math.abs(p.pos[2]) * 16) + Math.round(p.pos[1] * 4096),
      salt,
    ) / 4294967296
  );
}

/** A wall along local X with rectangular holes cut in it. */
function wallWithOpenings(
  s: PrimSink,
  w: number,
  h: number,
  t: number,
  mat: MaterialId,
  openings: number[][],
  baseY = 0,
): void {
  const cuts = openings
    .map((o) => ({
      x0: o[0]! - o[1]! / 2,
      x1: o[0]! + o[1]! / 2,
      bottom: o[2] ?? 0,
      top: (o[2] ?? 0) + (o[3] ?? 2.1),
    }))
    .sort((a, b) => a.x0 - b.x0);
  let cursor = -w / 2;
  for (const c of cuts) {
    if (c.x0 > cursor + 1e-3) s.box((cursor + c.x0) / 2, baseY + h / 2, 0, c.x0 - cursor, h, t, mat);
    const cw = c.x1 - c.x0;
    const cx = (c.x0 + c.x1) / 2;
    if (c.bottom > 1e-3) s.box(cx, baseY + c.bottom / 2, 0, cw, c.bottom, t, mat);
    if (c.top < h - 1e-3) s.box(cx, baseY + (c.top + h) / 2, 0, cw, h - c.top, t, mat);
    // a dark wooden frame makes openings read from a distance
    const f = 0.07;
    s.box(c.x0 + f / 2, baseY + (c.bottom + c.top) / 2, 0, f, c.top - c.bottom, t + 0.04, 'wood_dark', {
      collide: false,
      noShadow: true,
    });
    s.box(c.x1 - f / 2, baseY + (c.bottom + c.top) / 2, 0, f, c.top - c.bottom, t + 0.04, 'wood_dark', {
      collide: false,
      noShadow: true,
    });
    s.box(cx, baseY + c.top - f / 2, 0, cw, f, t + 0.04, 'wood_dark', { collide: false, noShadow: true });
    cursor = c.x1;
  }
  if (cursor < w / 2 - 1e-3) s.box((cursor + w / 2) / 2, baseY + h / 2, 0, w / 2 - cursor, h, t, mat);
}

/** Windows, shutters and a cornice on the four faces of a solid block. Render only. */
function houseFacade(p: MapPiece, s: PrimSink, w: number, h: number, d: number): void {
  const storeys = Math.max(1, Math.floor(h / 3));
  const storeyH = h / storeys;
  const faces: { len: number; nx: number; nz: number; off: number }[] = [
    { len: w, nx: 0, nz: 1, off: d / 2 },
    { len: w, nx: 0, nz: -1, off: d / 2 },
    { len: d, nx: 1, nz: 0, off: w / 2 },
    { len: d, nx: -1, nz: 0, off: w / 2 },
  ];
  let salt = 1;
  for (const f of faces) {
    const count = Math.floor(f.len / 3.2);
    if (count < 1) continue;
    const gap = f.len / count;
    for (let st = 0; st < storeys; st++) {
      for (let i = 0; i < count; i++) {
        const r = pieceRand(p, salt++);
        if (r < 0.22) continue;
        const along = -f.len / 2 + gap * (i + 0.5);
        const isDoor = st === 0 && r > 0.86;
        const ww = isDoor ? 1.1 : 0.95;
        const wh = isDoor ? 2.05 : 1.15;
        const wy = st * storeyH + (isDoor ? wh / 2 : storeyH * 0.52);
        const out = f.off + 0.015;
        const lx = f.nx !== 0 ? f.nx * out : along;
        const lz = f.nz !== 0 ? f.nz * out : along;
        const bw = f.nx !== 0 ? 0.05 : ww;
        const bd = f.nz !== 0 ? 0.05 : ww;
        s.box(lx, wy, lz, bw, wh, bd, isDoor ? 'wood_dark' : 'glass_dark', {
          collide: false,
          noShadow: true,
        });
        if (!isDoor && r > 0.5) {
          // a shutter hanging open beside the window
          const side = r > 0.75 ? 1 : -1;
          const sl = along + side * (ww / 2 + 0.24);
          s.box(
            f.nx !== 0 ? f.nx * (out + 0.02) : sl,
            wy,
            f.nz !== 0 ? f.nz * (out + 0.02) : sl,
            f.nx !== 0 ? 0.05 : 0.45,
            wh,
            f.nz !== 0 ? 0.05 : 0.45,
            'wood',
            { collide: false, noShadow: true },
          );
        }
        if (!isDoor) {
          // sill
          s.box(
            f.nx !== 0 ? f.nx * (out + 0.05) : along,
            wy - wh / 2 - 0.05,
            f.nz !== 0 ? f.nz * (out + 0.05) : along,
            f.nx !== 0 ? 0.16 : ww + 0.2,
            0.08,
            f.nz !== 0 ? 0.16 : ww + 0.2,
            'stone',
            { collide: false, noShadow: true },
          );
        }
      }
    }
  }
  // cornice
  s.box(0, h + 0.1, 0, w + 0.3, 0.2, d + 0.3, 'stone', { collide: false });
}

const KITS: Record<string, Kit> = {
  /** Flat ground slab. size: [width, depth]. The top surface is at pos.y. */
  ground(p, s) {
    s.box(0, -0.5, 0, sz(p, 0, 10), 1, sz(p, 1, 10), p.mat ?? 'sand');
  },

  /** Thin decorative ground cover (paving, road). Render only. size: [width, depth]. */
  paving(p, s) {
    s.box(0, 0.012, 0, sz(p, 0, 10), 0.024, sz(p, 1, 10), p.mat ?? 'stone', {
      collide: false,
      noShadow: true,
    });
  },

  /** Solid box: building masses, slabs, lintels, low walls. size: [w, h, d]. */
  block(p, s) {
    const w = sz(p, 0, 4);
    const h = sz(p, 1, 4);
    const d = sz(p, 2, 4);
    const mat = p.mat ?? 'plaster_warm';
    s.box(0, h / 2, 0, w, h, d, mat);
    if (p.facade === 'house') houseFacade(p, s, w, h, d);
    else if (p.facade === 'warehouse') {
      // corrugated ribs and a flat roof lip
      const n = Math.floor(w / 2.5);
      for (let i = 0; i <= n; i++) {
        const lx = -w / 2 + (w / Math.max(1, n)) * i;
        s.box(lx, h / 2, d / 2 + 0.04, 0.16, h, 0.08, 'metal', { collide: false, noShadow: true });
        s.box(lx, h / 2, -d / 2 - 0.04, 0.16, h, 0.08, 'metal', { collide: false, noShadow: true });
      }
      s.box(0, h + 0.08, 0, w + 0.2, 0.16, d + 0.2, 'metal', { collide: false });
    } else if (p.facade === 'cap') {
      s.box(0, h + 0.06, 0, w + 0.12, 0.12, d + 0.12, 'stone', { collide: false, noShadow: true });
    }
  },

  /** Thin wall along local X with optional door and window holes. size: [w, h, thickness]. */
  wall(p, s) {
    const w = sz(p, 0, 4);
    const h = sz(p, 1, 3);
    const t = sz(p, 2, 0.3);
    const mat = p.mat ?? 'plaster_warm';
    if (p.openings?.length) wallWithOpenings(s, w, h, t, mat, p.openings);
    else s.box(0, h / 2, 0, w, h, t, mat);
    if (p.facade === 'cap')
      s.box(0, h + 0.05, 0, w + 0.06, 0.1, t + 0.12, 'stone', { collide: false, noShadow: true });
  },

  /**
   * Stairs rising along local +X. size: [run, rise, width].
   * Visible steps are solid down to the base; an invisible ramp on top makes walking them smooth.
   */
  stairs(p, s) {
    const run = sz(p, 0, 4);
    const rise = sz(p, 1, 3);
    const width = sz(p, 2, 1.4);
    const mat = p.mat ?? 'stone';
    const n = Math.max(2, Math.ceil(rise / 0.2));
    const tread = run / n;
    const riser = rise / n;
    for (let i = 0; i < n; i++) {
      const x0 = -run / 2 + tread * i;
      s.box((x0 + run / 2) / 2, riser * (i + 0.5), 0, run / 2 - x0, riser, width, mat);
    }
    // ramp through the front top edges of the steps, starting one tread early at ground level
    const len = Math.sqrt(run * run + rise * rise);
    const ang = Math.atan2(rise, run);
    const thick = 0.24;
    const mx = -tread;
    const my = rise / 2;
    // push the slab down along its normal so its top face is the walking surface
    s.box(mx + Math.sin(ang) * (thick / 2), my - Math.cos(ang) * (thick / 2), 0, len, thick, width, mat, {
      pitch: ang,
      render: false,
    });
  },

  /** Wooden crate. size: [w, h, d] or [side]. */
  crate(p, s) {
    const w = sz(p, 0, 1.2);
    const h = sz(p, 1, w);
    const d = sz(p, 2, w);
    s.box(0, h / 2, 0, w, h, d, p.mat ?? 'wood', { instance: 'crate' });
  },

  /** Shipping container, long axis on local X. size: [length, height, width]. */
  container(p, s) {
    const l = sz(p, 0, 6.06);
    const h = sz(p, 1, 2.59);
    const w = sz(p, 2, 2.44);
    const mat = p.mat ?? 'container_blue';
    if (p.variant === 'open') {
      // both ends open: a tunnel you can run through
      const t = 0.12;
      s.box(0, t / 2, 0, l, t, w, mat);
      s.box(0, h - t / 2, 0, l, t, w, mat);
      s.box(0, h / 2, w / 2 - t / 2, l, h, t, mat);
      s.box(0, h / 2, -w / 2 + t / 2, l, h, t, mat);
    } else {
      s.box(0, h / 2, 0, l, h, w, mat, { instance: `container:${mat}` });
    }
  },

  /** Sandbag wall along local X. size: [w, h, d]. */
  sandbags(p, s) {
    const w = sz(p, 0, 3);
    const h = sz(p, 1, 0.95);
    const d = sz(p, 2, 0.7);
    s.box(0, h / 2, 0, w, h, d, 'sandbag', { render: false });
    const rows = Math.max(2, Math.round(h / 0.24));
    const bagH = h / rows;
    const bagW = 0.72;
    for (let r = 0; r < rows; r++) {
      const count = Math.max(1, Math.round(w / bagW));
      const step = w / count;
      const shift = r % 2 === 0 ? 0 : step / 2;
      for (let i = 0; i < count + (r % 2); i++) {
        let lx = -w / 2 + step * (i + 0.5) - shift;
        let bw = step * 0.97;
        if (lx - bw / 2 < -w / 2) {
          const cut = -w / 2 - (lx - bw / 2);
          bw -= cut;
          lx += cut / 2;
        }
        if (lx + bw / 2 > w / 2) {
          const cut = lx + bw / 2 - w / 2;
          bw -= cut;
          lx -= cut / 2;
        }
        if (bw < 0.1) continue;
        s.box(lx, bagH * (r + 0.5), 0, bw, bagH * 0.94, d * (r === rows - 1 ? 0.86 : 1), 'sandbag', {
          collide: false,
          instance: 'sandbag',
        });
      }
    }
  },

  /** Oil drum. size: [radius, height]. */
  barrel(p, s) {
    const r = sz(p, 0, 0.3);
    const h = sz(p, 1, 0.92);
    s.cyl(0, h / 2, 0, r, h, p.mat ?? 'metal_rust', { instance: `barrel:${p.mat ?? 'metal_rust'}` });
  },

  /** Market stall: a counter you can take cover behind, under a cloth awning. size: [w, h, d]. */
  stall(p, s) {
    const w = sz(p, 0, 3);
    const h = sz(p, 1, 2.5);
    const d = sz(p, 2, 1.8);
    const cloth = (p.variant as MaterialId | undefined) ?? 'cloth_red';
    s.box(0, 0.5, 0, w, 1.0, d * 0.5, 'wood');
    s.box(0, 1.03, 0, w + 0.1, 0.06, d * 0.5 + 0.1, 'wood_dark', { collide: false, noShadow: true });
    for (const sx of [-1, 1])
      for (const sdz of [-1, 1])
        s.box(sx * (w / 2 - 0.05), h / 2, sdz * (d / 2 - 0.05), 0.09, h, 0.09, 'wood_dark', {
          collide: false,
        });
    // sloped awning, low at the front
    s.box(0, h + 0.05, 0, w + 0.5, 0.05, d + 0.5, cloth, { collide: false, pitch: 0, yaw: 0 });
    s.box(0, h - 0.12, d / 2 + 0.25, w + 0.5, 0.3, 0.04, cloth, { collide: false, noShadow: true });
    // goods on the counter
    const n = Math.max(1, Math.floor(w / 0.8));
    for (let i = 0; i < n; i++) {
      const r = pieceRand(p, 40 + i);
      const lx = -w / 2 + (w / n) * (i + 0.5);
      s.box(lx, 1.06 + 0.11, (r - 0.5) * 0.25, 0.5, 0.22, 0.4, r > 0.5 ? 'wood' : 'cloth_sand', {
        collide: false,
        noShadow: true,
      });
    }
  },

  /** Square stone pillar. size: [side, h]. */
  pillar(p, s) {
    const side = sz(p, 0, 0.6);
    const h = sz(p, 1, 3.4);
    s.box(0, h / 2, 0, side, h, side, p.mat ?? 'stone');
    s.box(0, 0.12, 0, side + 0.16, 0.24, side + 0.16, p.mat ?? 'stone', { collide: false, noShadow: true });
    s.box(0, h - 0.1, 0, side + 0.16, 0.2, side + 0.16, p.mat ?? 'stone', { collide: false, noShadow: true });
  },

  /** Street lamp or mast. size: [radius, h]. */
  pole(p, s) {
    const r = sz(p, 0, 0.08);
    const h = sz(p, 1, 5);
    s.cyl(0, h / 2, 0, r, h, p.mat ?? 'metal');
    s.box(0.45, h - 0.1, 0, 1.0, 0.07, 0.07, p.mat ?? 'metal', { collide: false, noShadow: true });
    s.box(0.9, h - 0.22, 0, 0.3, 0.14, 0.2, 'metal_yellow', { collide: false, noShadow: true });
  },

  /** Cloth canopy stretched overhead. Render only. size: [w, d]. */
  awning(p, s) {
    const cloth = (p.variant as MaterialId | undefined) ?? p.mat ?? 'cloth_sand';
    s.box(0, 0, 0, sz(p, 0, 4), 0.04, sz(p, 1, 3), cloth, {
      collide: false,
      pitch: (sz(p, 2, 0) * Math.PI) / 180,
    });
  },

  /** Burnt-out flatbed truck, nose toward local +X. Good mid-street cover. */
  truck(p, s) {
    const mat = p.mat ?? 'metal_rust';
    s.box(1.75, 1.25, 0, 2.0, 1.9, 2.3, mat); // cab
    s.box(-1.2, 0.95, 0, 3.9, 0.5, 2.3, mat); // bed
    s.box(-1.2, 0.45, 0, 3.6, 0.5, 1.2, 'metal', { collide: true }); // chassis: no crawling under
    s.box(-1.2, 1.5, 1.1, 3.9, 0.6, 0.08, mat, { collide: false });
    s.box(-1.2, 1.5, -1.1, 3.9, 0.6, 0.08, mat, { collide: false });
    s.box(-3.1, 1.5, 0, 0.08, 0.6, 2.3, mat, { collide: false });
    s.box(2.2, 1.7, 0, 0.9, 0.7, 2.0, 'glass_dark', { collide: false, noShadow: true });
    for (const wx of [1.7, -1.9])
      for (const wz of [-1, 1]) s.box(wx, 0.45, wz * 1.05, 0.9, 0.9, 0.34, 'rubber', { collide: false });
  },

  /** Raised walkway with railings. size: [length, width]. pos.y is the underside of the deck. */
  catwalk(p, s) {
    const l = sz(p, 0, 8);
    const w = sz(p, 1, 1.6);
    s.box(0, 0.06, 0, l, 0.12, w, 'metal');
    for (const side of [-1, 1]) {
      s.box(0, 1.1, side * (w / 2 - 0.03), l, 0.06, 0.06, 'metal_yellow', { collide: false, noShadow: true });
      s.box(0, 0.62, side * (w / 2 - 0.03), l, 1.0, 0.05, 'metal_yellow', { render: false });
      const posts = Math.max(2, Math.round(l / 1.6));
      for (let i = 0; i <= posts; i++)
        s.box(-l / 2 + (l / posts) * i, 0.6, side * (w / 2 - 0.03), 0.06, 1.0, 0.06, 'metal_yellow', {
          collide: false,
          noShadow: true,
        });
    }
  },

  /** Steel support column for catwalks and cranes. size: [side, h]. */
  column(p, s) {
    const side = sz(p, 0, 0.3);
    const h = sz(p, 1, 4);
    s.box(0, h / 2, 0, side, h, side, p.mat ?? 'metal');
  },

  /** Dockside gantry crane. Legs are solid; the boom overhead is decoration. size: [span, h, depth]. */
  crane(p, s) {
    const span = sz(p, 0, 12);
    const h = sz(p, 1, 14);
    const d = sz(p, 2, 6);
    const mat = p.mat ?? 'metal_yellow';
    for (const sx of [-1, 1])
      for (const sdz of [-1, 1]) {
        s.box(sx * (span / 2), h / 2, sdz * (d / 2), 0.7, h, 0.7, mat);
        s.box(sx * (span / 2), 0.3, sdz * (d / 2), 1.3, 0.6, 1.3, 'concrete');
      }
    for (const sdz of [-1, 1])
      s.box(0, h - 0.4, sdz * (d / 2), span + 0.7, 0.8, 0.7, mat, { collide: false });
    for (const sx of [-1, 1]) s.box(sx * (span / 2), h * 0.55, 0, 0.5, 0.5, d, mat, { collide: false });
    s.box(span * 0.25, h + 0.6, 0, span * 2.0, 1.2, 1.6, mat, { collide: false });
    s.box(0, h + 2.4, 0, 3.2, 2.4, 2.6, 'metal', { collide: false });
    s.box(span * 0.9, h - 3, 0, 0.12, 6, 0.12, 'metal', { collide: false, noShadow: true });
    s.box(span * 0.9, h - 6.4, 0, 2.4, 0.5, 1.4, 'metal_rust', { collide: false });
  },

  /** Rooftop water tank on legs. Decoration with a solid body. size: [radius, h]. */
  tank(p, s) {
    const r = sz(p, 0, 1.1);
    const h = sz(p, 1, 1.8);
    for (const sx of [-1, 1])
      for (const sdz of [-1, 1])
        s.box(sx * r * 0.6, 0.6, sdz * r * 0.6, 0.12, 1.2, 0.12, 'metal', { collide: false });
    s.cyl(0, 1.2 + h / 2, 0, r, h, p.mat ?? 'metal_rust');
  },

  /** Low stone planter with shrubs. size: [w, h, d]. */
  planter(p, s) {
    const w = sz(p, 0, 2.4);
    const h = sz(p, 1, 0.7);
    const d = sz(p, 2, 1.0);
    s.box(0, h / 2, 0, w, h, d, 'stone');
    s.box(0, h + 0.02, 0, w - 0.24, 0.06, d - 0.24, 'dirt', { collide: false, noShadow: true });
  },

  /** Bollard / mooring post. size: [radius, h]. */
  bollard(p, s) {
    s.cyl(0, sz(p, 1, 0.8) / 2, 0, sz(p, 0, 0.22), sz(p, 1, 0.8), p.mat ?? 'metal');
  },

  /** Flat water sheet. Render only; pair it with a kill zone. size: [w, d]. */
  water(p, s) {
    s.box(0, -0.05, 0, sz(p, 0, 100), 0.1, sz(p, 1, 100), 'water', { collide: false, noShadow: true });
  },
};

export const KIT_NAMES: readonly string[] = Object.keys(KITS);

export function expandPiece(piece: MapPiece, sink: PrimSink): void {
  const kit = KITS[piece.kit];
  if (!kit) throw new Error(`Unknown kit piece "${piece.kit}"`);
  sink.frame(piece.pos[0], piece.pos[1], piece.pos[2], piece.rot ?? 0);
  kit(piece, sink);
}
