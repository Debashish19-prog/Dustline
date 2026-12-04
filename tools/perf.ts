/**
 * Runs the scripted camera fly-through (/?perf=1) in headless Chrome and prints the table that goes
 * into docs/PERF.md. The game must already be reachable: `pnpm dev`, or a built game behind `pnpm start`.
 *
 *   pnpm perf                                  every map on every preset, software rendering
 *   pnpm perf --gpu                            use this machine's GPU instead of the software renderer
 *   pnpm perf --map dust-yard --q medium       one map, one preset
 *   pnpm perf --width 915 --height 412 --dpr 2.6 --stops 4
 *   pnpm perf --url http://127.0.0.1:2567 --chrome /usr/bin/google-chrome --json
 *
 * Draw calls and triangles are the same on every machine. Frame times are only as good as the machine
 * they were taken on: for a phone, open the same address on the phone and read the table off the screen.
 */
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { num, parseArgs, table } from './lib/args';

interface PerfRun {
  map: string;
  quality: string;
  frames: number;
  seconds: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  worstMs: number;
  fps: number;
  costMs: number;
  maxDrawCalls: number;
  maxTriangles: number;
  minScale: number;
  textures: number;
  geometries: number;
  heapMb: number;
}
interface PerfResult {
  runs: PerfRun[];
  gpu: string;
  width: number;
  height: number;
  dpr: number;
}

const args = parseArgs(process.argv.slice(2));
const base = (args.get('url') ?? 'http://127.0.0.1:5173').replace(/\/+$/, '');
const width = num(args, 'width', 844);
const height = num(args, 'height', 390);
const dpr = num(args, 'dpr', 2);
const useGpu = args.has('gpu');

const query = new URLSearchParams({ perf: '1' });
for (const name of ['map', 'q', 'stops']) {
  const v = args.get(name);
  if (v !== undefined) query.set(name, v);
}

/** Resident memory of a process in MB, on Linux. 0 anywhere else. */
function rssMb(pid: number): number {
  try {
    const m = /VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'));
    return m ? Math.round(Number(m[1]) / 1024) : 0;
  } catch {
    return 0;
  }
}

const browser = await chromium.launch({
  executablePath: args.get('chrome') ?? process.env.PW_CHROME_PATH ?? undefined,
  args: useGpu
    ? ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=gl-egl']
    : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'],
});
try {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error(`[page] ${e.message}`));
  await page.goto(`${base}/?${query.toString()}`, { waitUntil: 'load' });
  // six stops take 28 s a run; the software renderer needs longer to get through its frames
  await page.waitForSelector('body[data-perf="done"]', { timeout: 30 * 60_000 });
  const result = (await page.evaluate('window.__perf')) as PerfResult;

  // what the tab and the GPU process hold at the end, with every preset's leftovers still around
  let tabMb = 0;
  let gpuMb = 0;
  try {
    const cdp = await browser.newBrowserCDPSession();
    const info = (await cdp.send('SystemInfo.getProcessInfo')) as { processInfo: { type: string; id: number }[] };
    for (const p of info.processInfo) {
      if (p.type === 'renderer') tabMb = Math.max(tabMb, rssMb(p.id));
      if (p.type === 'GPU') gpuMb = Math.max(gpuMb, rssMb(p.id));
    }
  } catch {
    // not every Chrome build answers this; the table is still worth printing
  }

  if (args.has('json')) {
    console.log(JSON.stringify({ ...result, tabMb, gpuMb }, null, 2));
  } else {
    console.log(`Renderer: ${result.gpu}`);
    console.log(`Canvas:   ${result.width}x${result.height} CSS px at device pixel ratio ${result.dpr}\n`);
    const rows: (string | number)[][] = [
      ['map', 'preset', 'fps', 'avg ms', 'p95 ms', 'p99 ms', 'worst ms', 'cost ms', 'draw calls', 'triangles', 'min scale', 'heap MB'],
    ];
    for (const r of result.runs) {
      rows.push([
        r.map,
        r.quality,
        r.fps.toFixed(0),
        r.avgMs.toFixed(1),
        r.p95Ms.toFixed(1),
        r.p99Ms.toFixed(1),
        r.worstMs.toFixed(0),
        r.costMs.toFixed(1),
        r.maxDrawCalls,
        r.maxTriangles,
        r.minScale.toFixed(2),
        r.heapMb,
      ]);
    }
    console.log(table(rows));
    if (tabMb > 0) console.log(`\nMemory at the end: tab ${tabMb} MB, GPU process ${gpuMb} MB (resident).`);
  }
} finally {
  await browser.close();
}
