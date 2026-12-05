/**
 * Records the pictures the README shows: a gameplay video with sound, a short looping GIF cut from it,
 * and screenshots of the menus. The match is played by the autopilot (apps/client/src/dev/autopilot.ts),
 * which presses the on-screen controls the way thumbs would.
 *
 * The game must be running as a dev build with test sign-in on:
 *   NODE_ENV=development DEV_AUTH=true pnpm dev
 *
 *   pnpm record                                   everything, into docs/media
 *   pnpm record --only video --map rust-harbor --seconds 40
 *   pnpm record --only shots --candidates /tmp/shots     in-match screenshots go to a folder to pick from
 *   pnpm record --chrome /usr/bin/google-chrome --url http://127.0.0.1:5173
 *
 * The video is recorded by Chrome itself (it captures its own tab), so nothing else needs installing.
 * Google Chrome records MP4; a Chromium without H.264 records WebM instead. It needs a GPU: with software
 * rendering the game runs too slowly to be worth recording.
 */
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { appendFileSync, createReadStream, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { num, parseArgs, sleep } from './lib/args';

const args = parseArgs(process.argv.slice(2));
const base = (args.get('url') ?? 'http://127.0.0.1:5173').replace(/\/+$/, '');
const out = resolve(args.get('out') ?? 'docs/media');
const candidates = resolve(args.get('candidates') ?? join(tmpdir(), 'dustline-shots'));
const only = args.get('only') ?? 'all';
const map = args.get('map') ?? 'dust-yard';
const seconds = num(args, 'seconds', 40);
const kills = num(args, 'kills', 20);
const firstUser = num(args, 'user', 700);
const width = num(args, 'width', 1280);
const height = num(args, 'height', 592);
const fps = num(args, 'fps', 30);
const bitrate = num(args, 'bitrate', 3_500_000);
const gifSeconds = num(args, 'gif-seconds', 8);
const gifWidth = num(args, 'gif-width', 560);
const gifFps = num(args, 'gif-fps', 12);
const gifColours = num(args, 'gif-colours', 128);
const chromePath = args.get('chrome') ?? process.env.PW_CHROME_PATH ?? undefined;
const touches = args.has('touches');

mkdirSync(out, { recursive: true });
mkdirSync(candidates, { recursive: true });

interface PilotEvent {
  t: number;
  type: string;
}

/** Opens the game signed in as a test player, with the autopilot loaded and the best graphics preset. */
async function open(context: BrowserContext, user: number, practiceMap: string): Promise<Page> {
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error(`[page] ${e.message}`));
  await page.addInitScript(
    `localStorage.setItem('dustline.settings.v1', JSON.stringify({ measured: 'high', quality: 'high' }));
     localStorage.setItem('dustline.practice', ${JSON.stringify(JSON.stringify({ skill: 'hard', kills, map: practiceMap }))});`,
  );
  await page.goto(`${base}/?dev=1&user=${user}&autopilot=1${touches ? '&touches=1' : ''}`);
  // the dev server may reload the page once, the first time it meets the navigation library
  for (let i = 0; i < 4; i++) {
    try {
      await page.locator('.online', { hasText: 'Signed in' }).waitFor({ timeout: 60_000 });
      await page.waitForFunction('Boolean(window.__autopilot)', null, { timeout: 30_000 });
      await sleep(1200);
      if (await page.evaluate('Boolean(window.__autopilot)')) return page;
    } catch {
      /* reloaded under us: wait again */
    }
  }
  throw new Error(
    `The game at ${base} did not come up with the autopilot. Is it a dev build (pnpm dev) with DEV_AUTH=true?`,
  );
}

async function startPractice(page: Page): Promise<void> {
  // the 3D backdrop behind the menu is built a moment after the menu appears
  await page.waitForFunction('Boolean(window.__app && window.__app.gfx && window.__app.gfx.map)', null, { timeout: 60_000 });
  await page.locator('.menu').getByText('Practice vs bots').tap();
  await page.getByText('Start', { exact: true }).tap();
  await page.locator('.hud').waitFor({ timeout: 60_000 });
  await page.waitForFunction('Boolean(window.__game && window.__game.session.alive)', null, { timeout: 60_000 });
}

const shot = async (page: Page, file: string): Promise<void> => {
  await page.screenshot({ path: file, type: 'jpeg', quality: 88 });
  console.log(`  ${file}`);
};

// ---------------------------------------------------------------------------------------------------------

async function recordVideo(browser: Browser): Promise<void> {
  console.log(`Video: ${seconds} s of a practice match on ${map}, ${width}x${height} at ${fps} fps`);
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  });
  const page = await open(context, firstUser, map);
  const raw = join(out, 'gameplay.part');
  rmSync(raw, { force: true });
  await page.exposeFunction('__recChunk', (b64: string) => appendFileSync(raw, Buffer.from(b64, 'base64')));
  await startPractice(page);
  // let the countdown finish and the first steps be taken before the tape rolls
  await sleep(4500);

  const started = (await page.evaluate(`(async () => {
    const types = [
      'video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1.640028,opus', 'video/mp4;codecs=avc1.42E01E,opus', 'video/mp4',
      'video/webm;codecs=vp9,opus', 'video/webm',
    ];
    const mime = types.find((t) => MediaRecorder.isTypeSupported(t));
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: ${fps} }, audio: true, preferCurrentTab: true });
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: ${bitrate}, audioBitsPerSecond: 96000 });
    const state = { rec, stream, chain: Promise.resolve(), startedAt: 0 };
    rec.ondataavailable = (e) => {
      state.chain = state.chain.then(async () => {
        const buf = new Uint8Array(await e.data.arrayBuffer());
        let s = '';
        for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        await window.__recChunk(btoa(s));
      });
    };
    window.__rec = state;
    rec.start(1000);
    state.startedAt = performance.now();
    const v = stream.getVideoTracks()[0].getSettings();
    return { mime, startedAt: state.startedAt, width: v.width, height: v.height, audio: stream.getAudioTracks().length };
  })()`)) as { mime: string; startedAt: number; width: number; height: number; audio: number };
  console.log(`  recording ${started.mime}, ${started.width}x${started.height}, ${started.audio ? 'with' : 'without'} sound`);

  await sleep(seconds * 1000);
  await page.evaluate(`(async () => {
    const r = window.__rec;
    await new Promise((res) => { r.rec.onstop = res; r.rec.stop(); });
    await r.chain;
    r.stream.getTracks().forEach((t) => t.stop());
  })()`);
  const events = (await page.evaluate('window.__autopilot.events')) as PilotEvent[];
  await context.close();

  const ext = started.mime.startsWith('video/mp4') ? 'mp4' : 'webm';
  const video = join(out, `gameplay.${ext}`);
  renameSync(raw, video);
  console.log(`  ${video}  ${(statSync(video).size / 1e6).toFixed(1)} MB`);

  // the liveliest stretch for the GIF: the window with the most kills in it
  const at = events
    .filter((e) => e.type === 'kill')
    .map((e) => (e.t - started.startedAt) / 1000)
    .filter((t) => t > 0 && t < seconds);
  let from = Math.min(2, Math.max(0, seconds - gifSeconds));
  let most = -1;
  for (let t = 0; t <= seconds - gifSeconds; t += 0.5) {
    const n = at.filter((k) => k >= t + 1.5 && k <= t + gifSeconds - 0.8).length;
    if (n > most) {
      most = n;
      from = t;
    }
  }
  console.log(`  kills at ${at.map((t) => t.toFixed(1)).join(', ') || 'none'} s; the GIF starts at ${from} s`);
  writeFileSync(join(candidates, 'events.json'), JSON.stringify({ startedAt: started.startedAt, events }, null, 1));
  await makeGif(video, ext, Number(args.get('gif-from') ?? from));
}

/** Plays the recording back in a page and turns a stretch of it into a looping GIF. */
async function makeGif(video: string, ext: string, from: number): Promise<void> {
  const gifHeight = Math.round((gifWidth * height) / width / 2) * 2;
  const type = ext === 'mp4' ? 'video/mp4' : 'video/webm';
  const size = statSync(video).size;
  // a real server, because a video element asks for byte ranges when it seeks
  const server = createServer((req, res) => {
    if (req.url !== '/clip') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><video id="v" muted playsinline></video>');
      return;
    }
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
    const a = m ? Number(m[1]) : 0;
    const b = m && m[2] ? Number(m[2]) : size - 1;
    res.writeHead(m ? 206 : 200, {
      'content-type': type,
      'accept-ranges': 'bytes',
      'content-length': b - a + 1,
      ...(m ? { 'content-range': `bytes ${a}-${b}/${size}` } : {}),
    });
    createReadStream(video, { start: a, end: b }).pipe(res);
  }).listen(0, '127.0.0.1');
  // a second browser without the GPU switches: with them, headless Chrome fails to decode H.264
  const player = await chromium.launch({ executablePath: chromePath });
  const frames: Buffer[] = [];
  try {
    const page = await player.newPage({ viewport: { width: 640, height: 360 } });
    await page.exposeFunction('__frame', (b64: string) => frames.push(Buffer.from(b64, 'base64')));
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await page.evaluate(`(async () => {
      const v = document.getElementById('v');
      const within = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what)), ms))]);
      v.src = '/clip';
      await within(new Promise((res) => { v.onloadeddata = res; }), 20000, 'the recording would not load');
      const c = document.createElement('canvas');
      c.width = ${gifWidth}; c.height = ${gifHeight};
      const g = c.getContext('2d');
      const count = Math.round(${gifSeconds} * ${gifFps});
      for (let i = 0; i < count; i++) {
        const t = ${from} + i / ${gifFps};
        if (t > v.duration - 0.05) break;
        const seeked = new Promise((res) => { v.onseeked = res; });
        v.currentTime = t;
        await within(seeked, 10000, 'the recording would not seek to ' + t.toFixed(2) + ' s');
        g.drawImage(v, 0, 0, c.width, c.height);
        await window.__frame(c.toDataURL('image/png').split(',')[1]);
      }
    })()`);
  } finally {
    await player.close();
    server.close();
  }
  if (frames.length < 4) throw new Error(`Only ${frames.length} frames came out of the recording; no GIF made.`);

  const gif = join(out, 'gameplay.gif');
  await sharp(frames, { join: { animated: true } })
    .gif({ delay: Math.round(1000 / gifFps), loop: 0, effort: 10, colours: gifColours, dither: 0.7, interFrameMaxError: 4 })
    .toFile(gif);
  console.log(`  ${gif}  ${frames.length} frames, ${(statSync(gif).size / 1e6).toFixed(1)} MB`);
}

// ---------------------------------------------------------------------------------------------------------

async function takeShots(browser: Browser): Promise<void> {
  console.log('Screenshots: menu, loadout, lobby, then a practice match to its results');
  const phone = { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

  // --- menu, loadout and a lobby with bots in it ---
  let context = await browser.newContext(phone);
  let page = await open(context, firstUser + 1, map);
  await page.waitForFunction('Boolean(window.__app && window.__app.gfx && window.__app.gfx.map)', null, { timeout: 60_000 });
  await sleep(1500);
  await shot(page, join(out, 'menu.jpg'));
  await page.getByText('Loadout', { exact: true }).tap();
  await sleep(900);
  await shot(page, join(out, 'loadout.jpg'));
  await page.locator('.stop .chip').tap();
  await page.locator('.menu').getByText('Play with friends').tap();
  await page.getByText('Create a room').tap();
  await page.locator('.lob').waitFor({ timeout: 30_000 });
  for (let i = 0; i < 6; i++) {
    await page.getByText('+ Add bot').first().tap();
    await sleep(350);
  }
  await sleep(1200);
  await shot(page, join(out, 'lobby.jpg'));
  await context.close();

  // --- a whole practice match: a picture every second and a half to choose from, then the results ---
  context = await browser.newContext(phone);
  page = await open(context, firstUser + 2, map);
  await startPractice(page);
  await sleep(4000);
  const end = page.locator('.end');
  let n = 0;
  let seen = 0;
  const t0 = Date.now();
  while (!(await end.isVisible()) && Date.now() - t0 < 8 * 60_000) {
    const events = (await page.evaluate('window.__autopilot.events')) as PilotEvent[];
    const killed = events.filter((e) => e.type === 'kill').length;
    const tag = killed > seen ? '-kill' : '';
    seen = killed;
    await page.screenshot({
      path: join(candidates, `${map}-${String(n++).padStart(3, '0')}${tag}.jpg`),
      type: 'jpeg',
      quality: 88,
    });
    await sleep(tag ? 250 : 1400);
  }
  console.log(`  ${n} in-match pictures in ${candidates}`);
  await end.waitFor({ timeout: 30_000 });
  await sleep(2500);
  await shot(page, join(out, 'results.jpg'));
  await context.close();
}

// ---------------------------------------------------------------------------------------------------------

const browser = await chromium.launch({
  executablePath: chromePath,
  args: [
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--use-angle=gl-egl',
    // lets the page record its own tab without the "choose what to share" dialog
    '--auto-accept-this-tab-capture',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
try {
  if (only === 'all' || only === 'video') await recordVideo(browser);
  if (only === 'gif') {
    const ext = args.get('ext') ?? 'mp4';
    await makeGif(join(out, `gameplay.${ext}`), ext, num(args, 'gif-from', 2));
  }
  if (only === 'all' || only === 'shots') await takeShots(browser);
} finally {
  await browser.close();
}
