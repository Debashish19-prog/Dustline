/**
 * Writes a Brotli (.br) and a gzip (.gz) copy next to every text file of the built client, so the web
 * server can send them as they are instead of compressing on every request. Caddy (`precompressed`) and
 * the game server's own static handler both look for these.
 *
 *   tsx tools/compress-dist.ts [folder]     default: apps/client/dist
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = resolve(process.argv[2] ?? join(root, 'apps/client/dist'));
// fonts and images are compressed already
const TEXT = new Set(['.js', '.css', '.html', '.svg', '.json', '.wasm', '.txt']);
const MIN_BYTES = 1024;

function* walk(folder: string): Generator<string> {
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

let plain = 0;
let br = 0;
let gz = 0;
let other = 0;
let count = 0;
for (const file of walk(dir)) {
  const ext = extname(file);
  if (ext === '.br' || ext === '.gz') continue;
  const size = statSync(file).size;
  if (!TEXT.has(ext) || size < MIN_BYTES) {
    other += size;
    continue;
  }
  const data = readFileSync(file);
  const brotli = brotliCompressSync(data, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
      [constants.BROTLI_PARAM_SIZE_HINT]: data.length,
    },
  });
  const gzip = gzipSync(data, { level: 9 });
  writeFileSync(`${file}.br`, brotli);
  writeFileSync(`${file}.gz`, gzip);
  plain += data.length;
  br += brotli.length;
  gz += gzip.length;
  count++;
  console.log(
    `${relative(dir, file).padEnd(44)} ${String(Math.round(data.length / 1024)).padStart(6)} KB  br ${String(Math.round(brotli.length / 1024)).padStart(5)} KB  gz ${String(Math.round(gzip.length / 1024)).padStart(5)} KB`,
  );
}
const mb = (n: number): string => `${(n / 1048576).toFixed(2)} MB`;
console.log(`\n${count} files: ${mb(plain)} plain, ${mb(br)} Brotli, ${mb(gz)} gzip. Fonts and other files: ${mb(other)}.`);
console.log(`A first visit downloads about ${mb(br + other)} with Brotli (less in practice: a browser fetches one font format, not both).`);
