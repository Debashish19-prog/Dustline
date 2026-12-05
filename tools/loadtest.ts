/**
 * Load test: fills several rooms with eight connected players each and reports what a server tick costs.
 * The server runs as its own process, so the cost of the test clients is not counted against it.
 *
 *   pnpm loadtest                         4 rooms x 8 players for 60 s
 *   pnpm loadtest --rooms 6 --seconds 120
 *   pnpm loadtest --players 1             one connected player a room; the server runs seven Hard bots
 *                                         in each, which is the most its bot AI ever has to do
 *   pnpm loadtest --url http://host:2567  against a running server (needs DEV_AUTH)
 */
import { HeadlessPlayer, createRoomHttp } from '@dustline/server/testing';
import { Msg, TICK_MS } from '@dustline/shared';
import { spawn, type ChildProcess } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { num, parseArgs, sleep, table } from './lib/args';

interface Health {
  rooms: number;
  matchesRunning: number;
  players: number;
  tickAvgMs: number;
  tickWorstMs: number;
  cpuMs: number;
  rssMb: number;
}

const args = parseArgs(process.argv.slice(2));
const rooms = num(args, 'rooms', 4);
const seconds = num(args, 'seconds', 60);
const perRoom = Math.max(1, Math.min(8, num(args, 'players', 8)));
const port = num(args, 'port', 2599);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let child: ChildProcess | null = null;
let url = args.get('url') ?? '';
if (!url) {
  url = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: resolve(root, 'apps/server'),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      DEV_AUTH: 'true',
      PORT: String(port),
      DATABASE_PATH: ':memory:',
      BOT_TOKEN: '',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  child.on('exit', (code) => {
    if (code !== null && code !== 0) console.error(`The server process exited with code ${code}.`);
  });
}
const stopServer = (): void => {
  child?.kill('SIGTERM');
};
process.on('exit', stopServer);

const health = async (): Promise<Health> => (await (await fetch(`${url}/health`)).json()) as Health;
for (let i = 0; ; i++) {
  try {
    await health();
    break;
  } catch {
    if (i > 100) throw new Error(`No server answered at ${url}`);
    await sleep(200);
  }
}
console.info = () => {};
console.log(
  `Load test: ${rooms} rooms x ${perRoom} connected players${perRoom < 8 ? ` (+${8 - perRoom} server bots)` : ''} for ${seconds} s against ${url}\n`,
);

const clients: HeadlessPlayer[] = [];
for (let r = 0; r < rooms; r++) {
  const first = 1000 + r * 10;
  // a room with one person in it only starts as a practice room
  const code = await createRoomHttp(url, first, perRoom === 1);
  const mine: HeadlessPlayer[] = [];
  for (let i = 0; i < perRoom; i++) {
    const p = new HeadlessPlayer({
      url,
      code,
      devUser: first + i,
      net: { latencyMs: 60, jitterMs: 10, loss: 0 },
      difficulty: 'hard',
      seed: r * 100 + i,
    });
    await p.connect();
    await p.until(() => p.welcome !== null && p.lobby !== null, 5000, 'the lobby');
    mine.push(p);
  }
  mine[0]!.send(Msg.Settings, { scoreLimit: 75, timeLimitSec: 900, fillBots: perRoom < 8, botDifficulty: 'hard' });
  mine[0]!.send(Msg.Start);
  clients.push(...mine);
  // rooms are created a few seconds apart by the rate limit, like real ones would be
  if (r < rooms - 1) await sleep(3100);
}
await Promise.all(
  clients.map((p) => p.until(() => (p.session?.snapshots ?? 0) > 0, 20_000, 'the first snapshot')),
);
await sleep(4000);

const rows: (string | number)[][] = [
  ['t (s)', 'matches', 'players', 'tick avg ms', 'tick worst ms', 'cpu %', 'rss MB'],
];
let prev = await health();
let prevAt = performance.now();
let cpuSum = 0;
let avgSum = 0;
let worst = 0;
let samples = 0;
const t0 = performance.now();
while (performance.now() - t0 < seconds * 1000) {
  await sleep(5000);
  const h = await health();
  const now = performance.now();
  const cpu = ((h.cpuMs - prev.cpuMs) / (now - prevAt)) * 100;
  rows.push([
    Math.round((now - t0) / 1000),
    h.matchesRunning,
    h.players,
    h.tickAvgMs.toFixed(3),
    h.tickWorstMs.toFixed(2),
    cpu.toFixed(1),
    h.rssMb,
  ]);
  cpuSum += cpu;
  avgSum += h.tickAvgMs;
  worst = Math.max(worst, h.tickWorstMs);
  samples++;
  prev = h;
  prevAt = now;
}
console.log(table(rows));

const avgTick = avgSum / samples;
const down =
  clients.reduce((n, p) => n + (p.session?.bytesIn ?? 0), 0) /
  clients.length /
  ((performance.now() - t0) / 1000 + 4) /
  1000;
const dead = clients.filter((p) => p.leftCode !== null).length;
console.log('');
console.log(
  `Average tick, all rooms together: ${avgTick.toFixed(3)} ms (${((avgTick / TICK_MS) * 100).toFixed(1)}% of the ${TICK_MS.toFixed(1)} ms budget).`,
);
console.log(
  `Worst single tick: ${worst.toFixed(2)} ms. Server CPU: ${(cpuSum / samples).toFixed(1)}% of one core. Memory: ${prev.rssMb} MB.`,
);
console.log(
  `Average download per player: ${down.toFixed(2)} KB/s. Players disconnected during the test: ${dead}.`,
);

await Promise.all(clients.map((p) => p.leave()));
stopServer();
const ok = avgTick < TICK_MS * 0.5 && dead === 0;
console.log(
  ok
    ? '\nPASSED: the server has headroom at this load.'
    : '\nFAILED: ticks are using more than half the budget, or players were dropped.',
);
process.exit(ok ? 0 : 1);
