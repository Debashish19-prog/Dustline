/**
 * Scripted camera fly-through, the source of the numbers in docs/PERF.md.
 *
 *   /?perf=1                      every map on every preset
 *   /?perf=1&map=dust-yard&q=low  one map, one preset
 *   /?perf=1&stops=4              fewer stops, for a quick run
 *
 * The camera stands at a spread of the map's hotspots at eye height, turns a full circle at each, and
 * glides to the next one over the rooftops. Eight soldiers stand around the route and a rifle is held
 * in view, so the scene carries what a match carries. Every frame's time is recorded.
 *
 * It needs no server and no sign-in, and it is part of the production build, so the same run can be made
 * on a phone inside Telegram: open the game's address with ?perf=1 added. Automation reads window.__perf.
 */
import {
  EntFlag,
  MAP_IDS,
  PlayerState,
  Team,
  createPhysicsWorld,
  getMap,
  initPhysics,
  type BuiltMap,
  type LobbyPlayer,
} from '@dustline/shared';
import { Characters } from '../render/Characters';
import { Gfx } from '../render/Renderer';
import { ViewModel } from '../render/ViewModel';
import { QUALITY_NAMES, type Quality } from '../render/quality';

export interface PerfRun {
  map: string;
  quality: Quality;
  frames: number;
  seconds: number;
  /** Frame time as the display saw it, in ms. */
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  worstMs: number;
  fps: number;
  /** What one frame costs with the display's refresh rate taken out of it, in ms. */
  costMs: number;
  maxDrawCalls: number;
  maxTriangles: number;
  /** Lowest resolution scale that dynamic resolution fell to. */
  minScale: number;
  textures: number;
  geometries: number;
  /** JavaScript heap in MB, where the browser reports it (Chrome), else 0. */
  heapMb: number;
}

const EYE = 1.62;
const TURN_SEC = 3;
const GLIDE_SEC = 2;
const ALL: readonly Quality[] = ['low', 'medium', 'high'];

const nextFrame = (): Promise<number> => new Promise((res) => requestAnimationFrame(res));
const smooth = (t: number): number => t * t * (3 - 2 * t);

/** `n` hotspots spread through the list, which is ordered lane by lane. */
function pickStops(map: BuiltMap, n: number): { x: number; y: number; z: number }[] {
  const all = map.hotspots;
  if (all.length <= n) return all.map((p) => ({ x: p.x, y: p.y, z: p.z }));
  const out: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i < n; i++) {
    const p = all[Math.floor(((i + 0.5) * all.length) / n)]!;
    out.push({ x: p.x, y: p.y, z: p.z });
  }
  return out;
}

async function flyOnce(gfx: Gfx, map: BuiltMap, quality: Quality, stopCount: number, status: (t: string) => void): Promise<PerfRun> {
  gfx.setQuality(quality);
  if (gfx.map !== map) {
    gfx.unloadMap();
    gfx.loadMap(map);
  }
  gfx.dynamicResolution = true;
  gfx.resize(window.innerWidth, window.innerHeight);

  const world = createPhysicsWorld(map);
  const chars = new Characters(gfx, world);
  const roster: LobbyPlayer[] = [];
  for (let i = 0; i < 8; i++)
    roster.push({ id: i, name: `P${i}`, level: 1, team: i < 4 ? Team.Blue : Team.Red, ready: true, isBot: true, connected: true, primary: i % 5, color: '#fff' });
  chars.setRoster(roster, -1);
  const vm = new ViewModel();
  gfx.scene.add(vm.root);
  gfx.drawViewLayer = true;
  const hands = new PlayerState();

  const stops = pickStops(map, stopCount);
  // the soldiers stand a few steps off the route, two to a stop, some of them running on the spot
  const posed = chars.list.slice(0, 8);
  posed.forEach((c, i) => {
    const at = stops[i % stops.length]!;
    const a = (i * 2.4) % (Math.PI * 2);
    const s = c.sample;
    s.present = true;
    s.x = at.x + Math.cos(a) * 3.2;
    s.y = at.y;
    s.z = at.z + Math.sin(a) * 3.2;
    s.yaw = a + Math.PI / 2;
    s.pitch = 0;
    s.vx = 0;
    s.vz = i % 3 === 1 ? 5 : 0;
    s.weapon = i % 6;
    s.flags = EntFlag.Alive | EntFlag.Grounded | (i % 4 === 2 ? EntFlag.Crouched : 0) | (i % 3 === 1 ? EntFlag.Sprinting : 0);
  });

  const cam = gfx.camera;
  const place = (x: number, y: number, z: number, yaw: number, pitch: number): void => {
    cam.position.set(x, y, z);
    cam.rotation.set(pitch, yaw, 0, 'YXZ');
    cam.updateMatrixWorld();
  };
  const first = stops[0]!;
  place(first.x, first.y + EYE, first.z, 0, 0);
  gfx.warmUp();

  // what a frame costs on its own, before the display's refresh rate hides it
  status(`${map.name} · ${QUALITY_NAMES[quality]} · measuring`);
  for (let i = 0; i < 6; i++) {
    await nextFrame();
    gfx.render(0);
  }
  const costMs = (await gfx.benchmark(1500)) ?? 0;

  const times: number[] = [];
  let maxCalls = 0;
  let maxTris = 0;
  let minScale = 1;
  const total = stops.length * TURN_SEC + (stops.length - 1) * GLIDE_SEC;
  let last = await nextFrame();
  let clock = 0;
  while (clock < total) {
    const now = await nextFrame();
    const raw = now - last;
    last = now;
    const dt = Math.max(0, Math.min(0.1, raw / 1000));
    clock += dt;

    // where the camera is at this moment of the script
    const leg = TURN_SEC + GLIDE_SEC;
    const i = Math.min(stops.length - 1, Math.floor(clock / leg));
    const t = clock - i * leg;
    const a = stops[i]!;
    if (t <= TURN_SEC || i === stops.length - 1) {
      const turn = Math.min(1, t / TURN_SEC);
      place(a.x, a.y + EYE, a.z, turn * Math.PI * 2, Math.sin(turn * Math.PI * 4) * 0.12);
    } else {
      const b = stops[i + 1]!;
      const k = smooth((t - TURN_SEC) / GLIDE_SEC);
      const heading = Math.atan2(-(b.x - a.x), -(b.z - a.z));
      const lift = Math.sin(k * Math.PI);
      place(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k + EYE + lift * 7, a.z + (b.z - a.z) * k, heading * k, -0.45 * lift);
    }

    for (const c of posed) c.update(dt, cam.position, gfx.preset.lodDistance, world, c.slot >= 4);
    vm.update(dt, cam, hands, 0, 0);
    gfx.render(dt);

    // a stall of a quarter of a second is the browser, not the renderer (tab switch, screenshot)
    if (raw < 250) times.push(raw);
    const s = gfx.stats;
    maxCalls = Math.max(maxCalls, s.drawCalls);
    maxTris = Math.max(maxTris, s.triangles);
    minScale = Math.min(minScale, s.resScale);
    if (times.length % 30 === 0) status(`${map.name} · ${QUALITY_NAMES[quality]} · ${Math.round((clock / total) * 100)}%`);
  }

  const info = gfx.renderer.info.memory;
  const heap = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
  gfx.scene.remove(vm.root);
  chars.dispose();
  world.free();

  const sorted = [...times].sort((x, y) => x - y);
  const at = (p: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
  const sum = times.reduce((x, y) => x + y, 0);
  const avg = times.length > 0 ? sum / times.length : 0;
  const r1 = (v: number): number => Math.round(v * 10) / 10;
  return {
    map: map.id,
    quality,
    frames: times.length,
    seconds: r1(sum / 1000),
    avgMs: r1(avg),
    p50Ms: r1(at(0.5)),
    p95Ms: r1(at(0.95)),
    p99Ms: r1(at(0.99)),
    worstMs: r1(sorted[sorted.length - 1] ?? 0),
    fps: r1(avg > 0 ? 1000 / avg : 0),
    costMs: r1(costMs),
    maxDrawCalls: maxCalls,
    maxTriangles: maxTris,
    minScale: Math.round(minScale * 100) / 100,
    textures: info.textures,
    geometries: info.geometries,
    heapMb: Math.round(heap / 1048576),
  };
}

function report(runs: readonly PerfRun[]): string {
  const head = ['map', 'preset', 'fps', 'avg', 'p95', 'p99', 'worst', 'cost', 'calls', 'tris', 'scale'];
  const rows = runs.map((r) => [
    r.map,
    r.quality,
    r.fps.toFixed(0),
    r.avgMs.toFixed(1),
    r.p95Ms.toFixed(1),
    r.p99Ms.toFixed(1),
    r.worstMs.toFixed(0),
    r.costMs.toFixed(1),
    String(r.maxDrawCalls),
    `${(r.maxTriangles / 1000).toFixed(1)}k`,
    r.minScale.toFixed(2),
  ]);
  const all = [head, ...rows];
  const width = head.map((_, i) => Math.max(...all.map((r) => r[i]!.length)));
  return all.map((r) => r.map((c, i) => (i < 2 ? c.padEnd(width[i]!) : c.padStart(width[i]!))).join('  ')).join('\n');
}

export async function startFlythrough(canvas: HTMLCanvasElement, params: URLSearchParams): Promise<void> {
  const maps = MAP_IDS.includes(params.get('map') ?? '') ? [params.get('map')!] : [...MAP_IDS];
  const q = params.get('q');
  const presets = q === 'low' || q === 'medium' || q === 'high' ? [q as Quality] : ALL;
  const stops = Math.max(2, Math.min(12, Number(params.get('stops')) || 6));

  const out = document.createElement('pre');
  out.style.cssText =
    'position:fixed;left:8px;top:8px;right:8px;margin:0;padding:8px 10px;background:rgba(0,0,0,.72);color:#fff;font:11px/1.4 ui-monospace,Menlo,Consolas,monospace;white-space:pre;overflow:auto;max-height:calc(100% - 16px);z-index:100';
  document.body.appendChild(out);

  await initPhysics();
  const gfx = new Gfx(canvas, presets[0]!);
  gfx.resize(window.innerWidth, window.innerHeight);
  window.addEventListener('resize', () => gfx.resize(window.innerWidth, window.innerHeight));
  document.body.dataset.ready = '1';

  const runs: PerfRun[] = [];
  const draw = (now: string): void => {
    out.textContent = `Dustline fly-through  ${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio}\n${runs.length > 0 ? `${report(runs)}\n` : ''}${now}`;
  };
  for (const id of maps) {
    const map = getMap(id);
    for (const preset of presets) {
      runs.push(await flyOnce(gfx, map, preset, stops, draw));
      draw('');
    }
  }
  const gl = gfx.renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  draw(`done · times in ms · cost = one frame without the display's refresh limit\nGPU: ${gpu}`);
  (window as unknown as { __perf: unknown }).__perf = { runs, gpu, width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio };
  document.body.dataset.perf = 'done';
}
