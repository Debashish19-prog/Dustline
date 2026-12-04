/**
 * Map tool: prints what each map is made of and draws a top-down plan of it.
 *
 *   pnpm maps                 summary of every map, plans written to docs/maps/<id>.png
 *   pnpm maps --map dust-yard --scale 16
 *   pnpm maps --no-image      summary only
 *
 * The plan is drawn from the same primitives the game builds its collision and meshes from, lowest
 * first, so it is always what is really in the map. Blue and red arrows are spawn points and yellow
 * dots are the hotspots the bots patrol between. To walk around a map instead, start `pnpm dev` and
 * open /?view=1&map=<id>.
 */
import { MAP_IDS, getMap, type BuiltMap, type MaterialId, type Prim } from '@dustline/shared';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { num, parseArgs, table } from './lib/args';

const COLOURS: Readonly<Record<MaterialId, string>> = {
  sand: '#d8bf8a',
  dirt: '#b99c6b',
  asphalt: '#55585d',
  concrete: '#9d9c95',
  stone: '#8f897e',
  plaster_warm: '#d9b98c',
  plaster_white: '#e6dfd0',
  plaster_ochre: '#cf9d52',
  plaster_rose: '#cf9486',
  brick: '#9c5c46',
  wood: '#a87e54',
  wood_dark: '#6f5035',
  metal: '#7e868d',
  metal_rust: '#8c5c3e',
  metal_yellow: '#d8a623',
  container_blue: '#356a9c',
  container_red: '#a8443a',
  container_green: '#4b7d55',
  container_orange: '#c9742f',
  cloth_red: '#b8483f',
  cloth_blue: '#3f6fb0',
  cloth_sand: '#cdb88c',
  sandbag: '#b6a87c',
  glass_dark: '#2c3541',
  roof: '#6c5b51',
  rubber: '#2b2b2b',
  water: '#2f6f8e',
};

/** Lighter the higher a surface is, so roofs stand out from the ground. */
function shade(hex: string, top: number): string {
  const k = Math.max(0.72, Math.min(1.25, 0.86 + top * 0.035));
  const part = (i: number): string =>
    Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k)))
      .toString(16)
      .padStart(2, '0');
  return `#${part(1)}${part(3)}${part(5)}`;
}

function plan(map: BuiltMap, scale: number): string {
  const [minX, minZ, maxX, maxZ] = map.layout.playArea;
  const pad = 6;
  const x0 = minX - pad;
  const z0 = minZ - pad;
  const w = (maxX - minX + pad * 2) * scale;
  const h = (maxZ - minZ + pad * 2) * scale;
  const px = (x: number): string => ((x - x0) * scale).toFixed(1);
  const pz = (z: number): string => ((z - z0) * scale).toFixed(1);
  const len = (m: number): string => (m * scale).toFixed(1);

  const drawn = map.prims.filter((p) => p.render).sort((a, b) => a.y + a.hy - (b.y + b.hy));
  const shapes = drawn.map((p: Prim) => {
    const fill = shade(COLOURS[p.mat], p.y + p.hy);
    if (p.shape === 'cyl') return `<circle cx="${px(p.x)}" cy="${pz(p.z)}" r="${len(p.hx)}" fill="${fill}" stroke="#0006" stroke-width="0.6"/>`;
    // a pitched box (stairs, ramps, awnings) covers less ground than its length
    const hx = Math.abs(p.hx * Math.cos(p.pitch)) + Math.abs(p.hy * Math.sin(p.pitch));
    const deg = (-p.rotY * 180) / Math.PI;
    return `<rect x="${len(-hx)}" y="${len(-p.hz)}" width="${len(hx * 2)}" height="${len(p.hz * 2)}" fill="${fill}" stroke="#0005" stroke-width="0.6" transform="translate(${px(p.x)} ${pz(p.z)}) rotate(${deg.toFixed(1)})"/>`;
  });

  const arrow = (x: number, z: number, yaw: number, colour: string): string => {
    // yaw 0 looks toward -z, which is up on the plan
    const deg = (-yaw * 180) / Math.PI;
    return `<path d="M0 -9 L6 7 L0 3 L-6 7 Z" fill="${colour}" stroke="#fff" stroke-width="1.2" transform="translate(${px(x)} ${pz(z)}) rotate(${deg.toFixed(1)})"/>`;
  };
  const marks = [
    ...map.hotspots.map((s) => `<circle cx="${px(s.x)}" cy="${pz(s.z)}" r="4.5" fill="#ffd23f" stroke="#111" stroke-width="1.2"/>`),
    ...map.spawns.blue.map((s) => arrow(s.x, s.z, s.yaw, '#2f8cff')),
    ...map.spawns.red.map((s) => arrow(s.x, s.z, s.yaw, '#ff4545')),
  ];
  // a 10 m scale bar
  const bar = `<g transform="translate(${len(2)} ${(h - scale * 2).toFixed(1)})"><rect width="${len(10)}" height="5" fill="#fff" stroke="#111"/><text x="${len(10.6)}" y="7" font-family="sans-serif" font-size="14" fill="#fff" stroke="#111" stroke-width="0.4">10 m</text></g>`;
  const border = `<rect x="${px(minX)}" y="${pz(minZ)}" width="${len(maxX - minX)}" height="${len(maxZ - minZ)}" fill="none" stroke="#fff" stroke-dasharray="8 6" stroke-width="1.5" opacity="0.7"/>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w.toFixed(0)}" height="${h.toFixed(0)}" viewBox="0 0 ${w.toFixed(1)} ${h.toFixed(1)}">` +
    `<rect width="100%" height="100%" fill="#1b2028"/>${shapes.join('')}${border}${marks.join('')}${bar}</svg>`
  );
}

const args = parseArgs(process.argv.slice(2));
const only = args.get('map');
const scale = num(args, 'scale', 12);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'docs/maps');
const ids = only ? MAP_IDS.filter((id) => id === only) : [...MAP_IDS];
if (ids.length === 0) {
  console.error(`No map called "${only}". Maps: ${MAP_IDS.join(', ')}`);
  process.exit(1);
}

const rows: (string | number)[][] = [['map', 'size m', 'pieces', 'solids', 'colliders', 'drawn', 'spawns', 'hotspots', 'lanes']];
for (const id of ids) {
  const map = getMap(id);
  const [minX, minZ, maxX, maxZ] = map.layout.playArea;
  const lanes = [...new Set(map.hotspots.map((s) => s.lane))];
  rows.push([
    id,
    `${(maxX - minX).toFixed(0)} x ${(maxZ - minZ).toFixed(0)}`,
    map.layout.pieces.length,
    map.prims.length,
    map.prims.filter((p) => p.collide).length,
    map.prims.filter((p) => p.render).length,
    `${map.spawns.blue.length} + ${map.spawns.red.length}`,
    map.hotspots.length,
    lanes.join(' '),
  ]);
  if (!args.has('no-image')) {
    mkdirSync(outDir, { recursive: true });
    const file = join(outDir, `${id}.png`);
    await sharp(Buffer.from(plan(map, scale))).png({ compressionLevel: 9, palette: true }).toFile(file);
    console.log(`wrote ${file}`);
  }
}
console.log(table(rows));
