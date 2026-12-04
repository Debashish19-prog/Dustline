/**
 * Asset build: turns raw art in `assets-src/` into what the game ships in `apps/client/public/assets/`.
 *
 *   pnpm build-assets             build everything that changed
 *   pnpm build-assets --force     rebuild everything
 *   pnpm build-assets --strict    fail if a source file is not named in CREDITS.md
 *
 *   assets-src/models/**.glb|gltf          -> .glb, meshopt-compressed, textures inside as WebP
 *   assets-src/textures/**.png|jpg|webp    -> .webp
 *   assets-src/audio/**.mp3|m4a|aac        -> copied as they are (MP3 and AAC play everywhere, iOS included)
 *
 * No texture leaves here larger than 1024 px on a side, which is the game's budget. Every source file
 * must be named in CREDITS.md with where it came from and its licence; the build lists the ones that
 * are not.
 *
 * Today the game has no files to build: its maps, soldiers, weapons, textures and sounds are generated
 * in code (see CREDITS.md), so with no `assets-src/` folder this prints a line and exits. The pipeline
 * is here for when real art replaces that. WebP and meshopt were chosen over KTX2/Basis because they
 * need no program outside `pnpm install`; see docs/DECISIONS.md.
 */
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, resample, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { parseArgs, table } from './lib/args';

const MAX_TEXTURE = 1024;
const MODEL_TRIANGLE_WARNING = 20_000;

const args = parseArgs(process.argv.slice(2));
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = resolve(args.get('src') ?? join(root, 'assets-src'));
const outDir = resolve(args.get('out') ?? join(root, 'apps/client/public/assets'));
const force = args.has('force');
const strict = args.has('strict');

if (!existsSync(srcDir)) {
  console.log(`No ${relative(root, srcDir) || srcDir} folder: nothing to build.`);
  console.log('The game generates its maps, characters, weapons, textures and sounds in code.');
  process.exit(0);
}

function* walk(folder: string): Generator<string> {
  for (const name of readdirSync(folder).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(folder, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

/** True when `out` exists and is newer than `src`. */
function upToDate(src: string, out: string): boolean {
  return !force && existsSync(out) && statSync(out).mtimeMs >= statSync(src).mtimeMs;
}

function triangles(doc: Document): number {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const count = prim.getIndices()?.getCount() ?? prim.getAttribute('POSITION')?.getCount() ?? 0;
      // mode 4 is a triangle list, which is what every exporter writes
      n += prim.getMode() === 4 ? count / 3 : 0;
    }
  }
  return Math.round(n);
}

let io: NodeIO | null = null;
async function gltfIo(): Promise<NodeIO> {
  if (!io) {
    await MeshoptDecoder.ready;
    await MeshoptEncoder.ready;
    io = new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  }
  return io;
}

async function buildModel(src: string, out: string): Promise<string> {
  const reader = await gltfIo();
  const doc = await reader.read(src);
  const tris = triangles(doc);
  await doc.transform(
    dedup(),
    prune(),
    weld(),
    resample(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 82, resize: [MAX_TEXTURE, MAX_TEXTURE] }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  await reader.write(out, doc);
  const textures = doc.getRoot().listTextures().length;
  return `${tris.toLocaleString('en')} triangles, ${textures} texture${textures === 1 ? '' : 's'}${tris > MODEL_TRIANGLE_WARNING ? '  (heavy: the whole scene has 300k)' : ''}`;
}

async function buildTexture(src: string, out: string): Promise<string> {
  const image = sharp(src);
  const meta = await image.metadata();
  const info = await image
    .resize({ width: MAX_TEXTURE, height: MAX_TEXTURE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 84, effort: 6 })
    .toFile(out);
  const shrunk = (meta.width ?? 0) > MAX_TEXTURE || (meta.height ?? 0) > MAX_TEXTURE;
  return `${info.width}x${info.height}${shrunk ? ` (from ${meta.width}x${meta.height})` : ''}`;
}

const MODEL = new Set(['.glb', '.gltf']);
const TEXTURE = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const AUDIO = new Set(['.mp3', '.m4a', '.aac']);
// files a .gltf points at are packed into the .glb, not built on their own
const SIDE_FILES = new Set(['.bin']);

const credits = existsSync(join(root, 'CREDITS.md')) ? readFileSync(join(root, 'CREDITS.md'), 'utf8') : '';
const rows: (string | number)[][] = [['source', 'built', 'KB', 'notes']];
const uncredited: string[] = [];
const skipped: string[] = [];
let built = 0;
let fresh = 0;
let failed = 0;

for (const src of walk(srcDir)) {
  const rel = relative(srcDir, src);
  const ext = extname(src).toLowerCase();
  const stem = rel.slice(0, rel.length - extname(rel).length);
  const kind = MODEL.has(ext) ? 'model' : TEXTURE.has(ext) ? 'texture' : AUDIO.has(ext) ? 'audio' : null;
  if (!kind) {
    if (!SIDE_FILES.has(ext)) skipped.push(rel);
    continue;
  }
  // a texture that sits beside a .gltf belongs to that model
  if (kind === 'texture' && rel.startsWith('models')) continue;
  if (!credits.includes(basename(src))) uncredited.push(rel);

  const out = join(outDir, kind === 'model' ? `${stem}.glb` : kind === 'texture' ? `${stem}.webp` : rel);
  mkdirSync(dirname(out), { recursive: true });
  if (upToDate(src, out)) {
    fresh++;
    continue;
  }
  try {
    let notes = '';
    if (kind === 'model') notes = await buildModel(src, out);
    else if (kind === 'texture') notes = await buildTexture(src, out);
    else copyFileSync(src, out);
    built++;
    rows.push([rel, relative(outDir, out), Math.round(statSync(out).size / 1024), notes]);
  } catch (e) {
    failed++;
    rows.push([rel, 'FAILED', 0, e instanceof Error ? e.message : String(e)]);
  }
}

if (rows.length > 1) console.log(table(rows));
console.log(`\n${built} built, ${fresh} already up to date${failed > 0 ? `, ${failed} failed` : ''}. Output: ${relative(root, outDir)}`);
if (skipped.length > 0) console.log(`Not an asset type this build knows, left alone: ${skipped.join(', ')}`);
if (uncredited.length > 0) {
  console.log(`\nNot named in CREDITS.md (add the source and the licence of each before shipping):`);
  for (const f of uncredited) console.log(`  ${f}`);
}
if (failed > 0 || (strict && uncredited.length > 0)) process.exit(1);
