/**
 * Netcode harness: plays a match with headless clients over a simulated bad connection and checks that
 * prediction, lag compensation and the bandwidth budget hold up.
 *
 *   pnpm harness                          four clients, 100 ms ping, 20 ms jitter, 2% loss, 45 s
 *   pnpm harness --latency 200 --loss 0.05 --players 8 --seconds 90
 *   pnpm harness --url http://127.0.0.1:2567     against a server that is already running (needs DEV_AUTH)
 *
 * Exits with a non-zero code when a check fails, so it can run in CI.
 */
import { startServer, type RunningServer } from '@dustline/server/app';
import { loadEnv } from '@dustline/server/env';
import { HeadlessPlayer, createRoomHttp } from '@dustline/server/testing';
import { Msg, TICK_RATE } from '@dustline/shared';
import { num, parseArgs, sleep, table } from './lib/args';

const args = parseArgs(process.argv.slice(2));
const players = Math.max(1, Math.min(8, num(args, 'players', 4)));
const latencyMs = num(args, 'latency', 100);
const jitterMs = num(args, 'jitter', 20);
const loss = num(args, 'loss', 0.02);
const seconds = num(args, 'seconds', 45);
const firstUser = num(args, 'first-user', 500);

let server: RunningServer | null = null;
let url = args.get('url') ?? '';
if (!url) {
  // the info lines from the Colyseus client are noise here
  console.info = () => {};
  server = await startServer(
    loadEnv({ NODE_ENV: 'development', DEV_AUTH: 'true', PORT: '0', DATABASE_PATH: ':memory:' }),
    { log: false },
  );
  url = `http://127.0.0.1:${server.port}`;
}

console.log(
  `Netcode harness: ${players} clients, ${latencyMs} ms ping, ±${jitterMs} ms jitter, ${(loss * 100).toFixed(1)}% loss, ${seconds} s\n`,
);

const code = await createRoomHttp(url, firstUser, players === 1);
const clients: HeadlessPlayer[] = [];
for (let i = 0; i < players; i++) {
  const p = new HeadlessPlayer({
    url,
    code,
    devUser: firstUser + i,
    net: { latencyMs, jitterMs, loss },
    difficulty: 'hard',
    seed: 40 + i,
  });
  await p.connect();
  await p.until(() => p.welcome !== null && p.lobby !== null, 5000, 'the lobby');
  clients.push(p);
}
const host = clients[0]!;
host.send(Msg.Settings, { scoreLimit: 75, timeLimitSec: 900, botDifficulty: 'hard', fillBots: true });
host.send(Msg.Start);
await Promise.all(
  clients.map((p) => p.until(() => (p.session?.snapshots ?? 0) > 0, 15_000, 'the first snapshot')),
);

// let the countdown pass, then measure a steady stretch of play
await sleep(3500);
const base = clients.map((p) => ({
  bytesIn: p.session!.bytesIn,
  bytesOut: p.session!.bytesOut,
  snapshots: p.session!.snapshots,
  reconciles: p.session!.predictor.reconciles,
  corrections: p.session!.predictor.corrections,
  sumErr: p.session!.predictor.sumErr,
  snaps: p.session!.predictor.snaps,
  spawns: p.spawns,
}));
const t0 = performance.now();
let worstTick = 0;
while (
  performance.now() - t0 < seconds * 1000 &&
  clients.every((p) => p.matchEnd === null && p.leftCode === null)
) {
  await sleep(500);
  if (server) worstTick = Math.max(worstTick, server.game.health().tickWorstMs);
}
const elapsed = (performance.now() - t0) / 1000;

const rows: (string | number)[][] = [
  [
    'client',
    'ping',
    'snap/s',
    'down KB/s',
    'up KB/s',
    'reconciles',
    'corrected',
    'avg err cm',
    'max err cm',
    'snaps',
    'respawns',
    'shots',
    'hits',
    'K',
    'D',
  ],
];
const failures: string[] = [];
let totalHits = 0;
let totalShots = 0;
clients.forEach((p, i) => {
  const s = p.session!;
  const b = base[i]!;
  const pr = s.predictor;
  const down = (s.bytesIn - b.bytesIn) / elapsed / 1000;
  const up = (s.bytesOut - b.bytesOut) / elapsed / 1000;
  const reconciles = pr.reconciles - b.reconciles;
  const corrections = pr.corrections - b.corrections;
  const respawns = p.spawns - b.spawns;
  const snaps = pr.snaps - b.snaps;
  const avgErr = corrections > 0 ? ((pr.sumErr - b.sumErr) / corrections) * 100 : 0;
  const snapRate = (s.snapshots - b.snapshots) / elapsed;
  totalHits += p.hitsDealt;
  totalShots += p.shots;
  rows.push([
    p.welcome!.name,
    Math.round(p.ping),
    snapRate.toFixed(1),
    down.toFixed(2),
    up.toFixed(2),
    reconciles,
    `${corrections} (${reconciles ? ((corrections / reconciles) * 100).toFixed(2) : '0'}%)`,
    avgErr.toFixed(1),
    (pr.maxErr * 100).toFixed(0),
    snaps,
    respawns,
    p.shots,
    p.hitsDealt,
    p.kills,
    p.deaths,
  ]);
  const who = p.welcome!.name;
  if (down >= 15) failures.push(`${who}: ${down.toFixed(2)} KB/s down is over the 15 KB/s budget`);
  if (up >= 5) failures.push(`${who}: ${up.toFixed(2)} KB/s up is over the 5 KB/s budget`);
  if (s.malformed > 0) failures.push(`${who}: ${s.malformed} snapshots could not be decoded`);
  if (s.missingBaselines > 0)
    failures.push(`${who}: ${s.missingBaselines} snapshots referred to a baseline the client no longer had`);
  if (snapRate < TICK_RATE / 2 - 3)
    failures.push(`${who}: only ${snapRate.toFixed(1)} snapshots a second arrived`);
  // a correction is only expected around respawns; anything else means client and server disagree
  if (corrections > respawns * 3 + reconciles * 0.01 + 3)
    failures.push(`${who}: prediction was corrected ${corrections} times in ${reconciles} snapshots`);
  if (snaps > respawns + 1)
    failures.push(`${who}: the view snapped ${snaps} times with only ${respawns} respawns`);
  if (p.leftCode !== null) failures.push(`${who}: disconnected with code ${p.leftCode}`);
});
console.log(table(rows));
console.log('');
console.log(
  `Measured over ${elapsed.toFixed(1)} s. Hit rate across clients: ${totalShots ? ((totalHits / totalShots) * 100).toFixed(1) : '0'}% (${totalHits}/${totalShots}).`,
);
if (server)
  console.log(
    `Server: worst tick ${worstTick.toFixed(2)} ms of the ${(1000 / TICK_RATE).toFixed(1)} ms budget.`,
  );
if (totalShots > 20 && totalHits === 0)
  failures.push('no shot from any client registered as a hit: lag compensation is not lining up');
if (server && worstTick > 1000 / TICK_RATE)
  failures.push(`a server tick took ${worstTick.toFixed(1)} ms, more than one tick`);

await Promise.all(clients.map((p) => p.leave()));
await server?.stop();

if (failures.length > 0) {
  console.log('\nFAILED');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
console.log('\nPASSED: prediction, snapshots and bandwidth are all inside their limits.');
process.exit(0);
