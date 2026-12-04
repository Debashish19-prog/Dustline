/**
 * The whole server, end to end: real sockets, real rooms, headless players running the client netcode.
 * One server for the file; each test opens its own room.
 */
import { matchMaker } from '@colyseus/core';
import { Client } from '@colyseus/sdk';
import { MatchPhase, Msg, PROTOCOL_VERSION, Team, WeaponId, type LobbyState } from '@dustline/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startServer, type RunningServer } from '../app';
import { loadEnv } from '../env';
import { Close, JoinError, type MatchRoom } from '../rooms/MatchRoom';
import type { MatchSummary, Notifier, RoomSummary } from '../services/notifier';
import { HeadlessPlayer, createRoomHttp } from '../testing/headless';

let srv: RunningServer;
let url: string;
const posted: { rooms: RoomSummary[]; matches: MatchSummary[]; closed: string[] } = {
  rooms: [],
  matches: [],
  closed: [],
};
const notifier: Notifier = {
  roomChanged: (r) => void posted.rooms.push(r),
  matchEnded: (m) => void posted.matches.push(m),
  roomClosed: (c) => void posted.closed.push(c),
};
const players: HeadlessPlayer[] = [];

beforeAll(async () => {
  const env = loadEnv({ NODE_ENV: 'development', DEV_AUTH: 'true', PORT: '0', DATABASE_PATH: ':memory:' });
  srv = await startServer(env, { log: false, notifier });
  url = `http://127.0.0.1:${srv.port}`;
});

afterEach(async () => {
  await Promise.all(players.splice(0).map((p) => p.leave()));
});

afterAll(async () => {
  await srv.stop();
});

async function join(
  code: string,
  devUser: number,
  extra: Partial<ConstructorParameters<typeof HeadlessPlayer>[0]> = {},
): Promise<HeadlessPlayer> {
  const p = new HeadlessPlayer({ url, code, devUser, ...extra });
  players.push(p);
  await p.connect();
  await p.until(() => p.welcome !== null && p.lobby !== null, 3000, 'welcome and lobby');
  return p;
}

const room = (code: string): MatchRoom => matchMaker.getLocalRoomById(code) as MatchRoom;
const lobbyOf = (p: HeadlessPlayer): LobbyState => p.lobby!;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('joining', () => {
  it('refuses anyone who is not signed in, and out-of-date clients', async () => {
    const code = await createRoomHttp(url, 1);
    const client = new Client(url);
    await expect(client.joinById(code, { v: PROTOCOL_VERSION })).rejects.toMatchObject({
      code: JoinError.Auth,
    });
    await expect(
      client.joinById(code, { v: PROTOCOL_VERSION, initData: 'user=%7B%7D&hash=abc' }),
    ).rejects.toMatchObject({ code: JoinError.Auth });
    await expect(client.joinById(code, { v: PROTOCOL_VERSION - 1, devUser: 1 })).rejects.toMatchObject({
      code: JoinError.Outdated,
    });
    await expect(client.joinById('ZZZZ', { v: PROTOCOL_VERSION, devUser: 1 })).rejects.toBeTruthy();
  });

  it('does not let clients create rooms themselves', async () => {
    const client = new Client(url);
    await expect(client.create('match', { v: PROTOCOL_VERSION, devUser: 1 })).rejects.toBeTruthy();
    await expect(client.joinOrCreate('match', { v: PROTOCOL_VERSION, devUser: 1 })).rejects.toBeTruthy();
    const res = await fetch(`${url}/api/rooms`, { method: 'POST' });
    expect(res.status).toBe(401);
  });

  it('seats players on alternating teams and makes the first one host', async () => {
    const code = await createRoomHttp(url, 10);
    const a = await join(code, 10);
    const b = await join(code, 11);
    const c = await join(code, 12);
    await a.until(() => lobbyOf(a).players.length === 3, 2000, 'three players in the lobby');
    const l = lobbyOf(a);
    expect(l.code).toBe(code);
    expect(l.phase).toBe('lobby');
    expect(l.hostId).toBe(a.slot);
    expect(l.players.map((p) => p.team)).toEqual([Team.Blue, Team.Red, Team.Blue]);
    expect(new Set([a.slot, b.slot, c.slot]).size).toBe(3);
    expect(l.players.find((p) => p.id === a.slot)!.ready).toBe(true); // the host counts as ready
    expect(l.players.find((p) => p.id === b.slot)!.ready).toBe(false);
  });

  it('lets players switch team, ready up and pick a weapon, and only the host change the room', async () => {
    const code = await createRoomHttp(url, 20);
    const a = await join(code, 20);
    const b = await join(code, 21);
    b.send(Msg.Team, { team: Team.Blue });
    b.send(Msg.Ready, { ready: true });
    b.send(Msg.Loadout, { primary: WeaponId.Longbow });
    await a.until(
      () => {
        const p = lobbyOf(a).players.find((x) => x.id === b.slot);
        return !!p && p.team === Team.Blue && p.ready && p.primary === WeaponId.Longbow;
      },
      2000,
      'team, ready and loadout to apply',
    );

    // junk and out-of-range values change nothing
    b.send(Msg.Loadout, { primary: WeaponId.Knife });
    b.send(Msg.Loadout, { primary: 'x' });
    b.send(Msg.Team, { team: 7 });
    b.send(Msg.Settings, { scoreLimit: 20 });
    b.send(Msg.AddBot, {});
    b.send(Msg.Start);
    await b.until(() => b.notices.some((n) => /host/i.test(n.text)), 2000, 'a host-only notice');
    await sleep(100);
    expect(lobbyOf(a).settings.scoreLimit).toBe(40);
    expect(lobbyOf(a).players).toHaveLength(2);
    expect(lobbyOf(a).phase).toBe('lobby');
    expect(lobbyOf(a).players.find((x) => x.id === b.slot)!.primary).toBe(WeaponId.Longbow);

    a.send(Msg.Settings, {
      scoreLimit: 20,
      timeLimitSec: 300,
      botDifficulty: 'hard',
      friendlyFire: true,
      map: 'nowhere',
      junk: 1,
    });
    a.send(Msg.AddBot, { team: Team.Red });
    a.send(Msg.AddBot, {});
    await a.until(() => lobbyOf(a).players.length === 4, 2000, 'two bots');
    const l = lobbyOf(a);
    expect(l.settings).toMatchObject({
      scoreLimit: 20,
      timeLimitSec: 300,
      botDifficulty: 'hard',
      friendlyFire: true,
      map: 'dust-yard',
    });
    const bots = l.players.filter((p) => p.isBot);
    expect(bots).toHaveLength(2);
    expect(bots.every((p) => p.ready && p.botDifficulty === 'hard')).toBe(true);
    // two humans on Blue, so both bots end up on Red
    expect(bots.map((p) => p.team)).toEqual([Team.Red, Team.Red]);

    a.send(Msg.Balance);
    await a.until(
      () => {
        const t = lobbyOf(a).players.map((p) => p.team);
        return t.filter((x) => x === Team.Blue).length === 2;
      },
      2000,
      'balanced teams',
    );
    a.send(Msg.Kick, { id: bots[0]!.id });
    await a.until(() => lobbyOf(a).players.length === 3, 2000, 'the bot to be removed');
  });

  it('refuses to start a friends match alone, but practice starts with one', async () => {
    const code = await createRoomHttp(url, 30);
    const a = await join(code, 30);
    a.send(Msg.Start);
    await a.until(
      () => a.notices.some((n) => /at least 2 players/.test(n.text)),
      2000,
      'the not-enough-players notice',
    );
    expect(lobbyOf(a).phase).toBe('lobby');

    const practice = await createRoomHttp(url, 31, true);
    const p = await join(practice, 31);
    expect(lobbyOf(p).practice).toBe(true);
    p.send(Msg.Start);
    await p.until(() => p.matchStart !== null, 3000, 'the practice match to start');
    expect(p.matchStart!.players).toHaveLength(8);
    expect(p.matchStart!.players.filter((x) => x.isBot)).toHaveLength(7);
    await p.until(() => (p.session?.snapshots ?? 0) > 30 && p.session!.alive, 5000, 'snapshots and a spawn');
    expect(p.session!.header.phase).toBe(MatchPhase.Countdown);
  });
});

describe('a match', () => {
  it('plays from /play to the results, with prediction holding and traffic inside the budget', async () => {
    posted.rooms.length = 0;
    posted.matches.length = 0;
    const opened = await srv.game.openRoomForChat(-100777, 'dev:41');
    const code = opened.code;
    // the first to arrive holds the host role until whoever ran /play joins
    const b = await join(code, 40, { difficulty: 'hard' });
    expect(lobbyOf(b).hostId).toBe(b.slot);
    const a = await join(code, 41, { difficulty: 'hard' });
    await b.until(() => lobbyOf(b).hostId === a.slot, 2000, 'the /play user to become host');
    expect(posted.rooms.at(-1)).toMatchObject({ code, chatId: -100777, phase: 'lobby' });
    expect(
      posted.rooms
        .at(-1)!
        .roster.map((r) => r.name)
        .sort(),
    ).toEqual([a.welcome!.name, b.welcome!.name].sort());

    // a short match so the test stays quick; the real options start at 20 kills
    (room(code) as unknown as { settings: { scoreLimit: number } }).settings.scoreLimit = 4;
    a.send(Msg.Settings, { botDifficulty: 'hard' });
    a.send(Msg.Start);
    await Promise.all([a, b].map((p) => p.until(() => p.matchStart !== null, 3000, 'match start')));
    expect(a.matchStart!.players).toHaveLength(8);
    expect(a.matchStart!.you).toBe(a.slot);

    const t0 = performance.now();
    await Promise.all([a, b].map((p) => p.until(() => p.matchEnd !== null, 100_000, 'the match to end')));
    const seconds = (performance.now() - t0) / 1000;

    const end = a.matchEnd!;
    expect(Math.max(end.scoreBlue, end.scoreRed)).toBe(4);
    expect(end.winner).toBe(end.scoreBlue > end.scoreRed ? Team.Blue : Team.Red);
    expect(end.rows).toHaveLength(8);
    expect(end.rows.reduce((n, r) => n + r.kills, 0)).toBe(end.scoreBlue + end.scoreRed);
    expect(end.rows.some((r) => r.id === end.mvp)).toBe(true);
    expect(end.xp).toBeDefined();
    expect(b.matchEnd!.xp).toBeDefined();
    expect(end.xp!.gained).toBeGreaterThan(0);

    for (const p of [a, b]) {
      const s = p.session!;
      expect(s.snapshots).toBeGreaterThan(seconds * 25);
      expect(s.malformed).toBe(0);
      expect(s.missingBaselines).toBe(0);
      expect(p.spawns).toBeGreaterThanOrEqual(1);
      // on a clean local link the prediction should essentially never be corrected
      const pr = s.predictor;
      expect(pr.reconciles).toBeGreaterThan(100);
      expect(pr.snaps).toBeLessThanOrEqual(p.spawns + 1);
      expect(pr.corrections).toBeLessThanOrEqual(p.spawns * 2 + 6);
      // bandwidth budget: under 15 KB/s down and 5 KB/s up
      expect(s.bytesIn / seconds).toBeLessThan(15_000);
      expect(s.bytesOut / seconds).toBeLessThan(5_000);
      expect(p.worstSnapshotGapMs).toBeLessThan(250);
    }
    // the players really played: they moved, shot and were scored the same by both sides
    expect(a.shots + b.shots).toBeGreaterThan(0);
    const rowA = end.rows.find((r) => r.id === a.slot)!;
    expect(rowA.kills).toBe(a.kills);
    expect(rowA.deaths).toBe(a.deaths);

    // recorded, and announced to the chat it was opened from
    expect(srv.store.matchCount()).toBe(1);
    expect(srv.store.profile('dev:41')).toMatchObject({ matches: 1, kills: rowA.kills, deaths: rowA.deaths });
    expect(posted.matches).toHaveLength(1);
    expect(posted.matches[0]).toMatchObject({
      code,
      chatId: -100777,
      scoreBlue: end.scoreBlue,
      scoreRed: end.scoreRed,
    });
    expect(srv.game.leaderboard(-100777).scope).toBe('chat');
    await a.until(() => lobbyOf(a).phase === 'ended', 2000, 'the ended phase');

    // rematch: same teams, straight back in
    b.send(Msg.Rematch);
    await a.until(() => lobbyOf(a).players.find((p) => p.id === b.slot)!.ready, 2000, 'the rematch vote');
    expect(lobbyOf(a).phase).toBe('ended');
    a.send(Msg.Rematch);
    await Promise.all(
      [a, b].map((p) =>
        p.until(() => p.matchesStarted === 2 && (p.session?.snapshots ?? 0) > 20, 5000, 'the rematch'),
      ),
    );
    expect(a.session!.header.tick).toBeLessThan(600);
  }, 120_000);

  it("holds a dropped player's place, lets them back in, and frees it when they leave", async () => {
    const code = await createRoomHttp(url, 50);
    const a = await join(code, 50);
    const b = await join(code, 51);
    a.send(Msg.Settings, { fillBots: false });
    a.send(Msg.Start);
    await Promise.all([a, b].map((p) => p.until(() => (p.session?.snapshots ?? 0) > 30, 6000, 'snapshots')));
    expect(a.matchStart!.players).toHaveLength(2);
    const before = b.session!;

    b.dropConnection();
    await a.until(
      () => lobbyOf(a).players.find((p) => p.id === b.slot)?.connected === false,
      4000,
      'the drop to be noticed',
    );
    expect(lobbyOf(a).players).toHaveLength(2); // the place is held
    await b.until(() => b.reconnects === 1 && b.matchesStarted === 2, 6000, 'the reconnect');
    await a.until(
      () => lobbyOf(a).players.find((p) => p.id === b.slot)?.connected === true,
      2000,
      'the return to be noticed',
    );
    await b.until(
      () => b.session !== before && (b.session?.snapshots ?? 0) > 30 && b.session!.alive,
      6000,
      'snapshots after reconnecting',
    );
    expect(b.slot).toBe(b.matchStart!.you);
    expect(b.session!.malformed).toBe(0);

    // leaving on purpose gives the place up at once and hands the host role on
    await a.leave();
    await b.until(
      () => lobbyOf(b).players.length === 1 && lobbyOf(b).hostId === b.slot,
      3000,
      'the host role to move',
    );
    expect(b.notices.some((n) => /host/i.test(n.text))).toBe(true);
  }, 40_000);

  it('gives a second connection for the same player the same seat', async () => {
    const code = await createRoomHttp(url, 60);
    const a = await join(code, 60);
    const b = await join(code, 61);
    const again = await join(code, 61);
    expect(again.slot).toBe(b.slot);
    await b.until(() => b.leftCode === Close.Replaced, 3000, 'the older connection to be closed');
    await a.until(() => lobbyOf(a).players.length === 2, 1000, 'two players still');
    expect(lobbyOf(a).players.find((p) => p.id === b.slot)!.connected).toBe(true);
  });

  it('lets the host kick a player, who then cannot come back', async () => {
    const code = await createRoomHttp(url, 70);
    const a = await join(code, 70);
    const b = await join(code, 71);
    b.send(Msg.Kick, { id: a.slot });
    await sleep(100);
    expect(a.leftCode).toBeNull();
    a.send(Msg.Kick, { id: b.slot });
    await b.until(() => b.leftCode === Close.Kicked, 3000, 'the kick');
    expect(b.notices.some((n) => n.kind === 'kicked')).toBe(true);
    await a.until(() => lobbyOf(a).players.length === 1, 2000, 'the seat to be freed');
    await expect(new Client(url).joinById(code, { v: PROTOCOL_VERSION, devUser: 71 })).rejects.toMatchObject({
      code: JoinError.Banned,
    });
  });

  it('takes a ninth human only by replacing a bot, and refuses a ninth when all eight are human', async () => {
    const code = await createRoomHttp(url, 80);
    const host = await join(code, 80);
    for (let i = 0; i < 6; i++) host.send(Msg.AddBot, {});
    const b = await join(code, 81);
    await host.until(() => lobbyOf(host).players.length === 8, 2000, 'a full room');
    // a human arriving at a full room takes a bot's place
    const c = await join(code, 82);
    await host.until(() => lobbyOf(host).players.filter((p) => !p.isBot).length === 3, 2000, 'three humans');
    expect(lobbyOf(host).players).toHaveLength(8);
    expect(c.slot).toBeGreaterThanOrEqual(0);
    for (let i = 3; i < 8; i++) await join(code, 80 + i);
    await host.until(() => lobbyOf(host).players.every((p) => !p.isBot), 3000, 'eight humans');
    await expect(new Client(url).joinById(code, { v: PROTOCOL_VERSION, devUser: 99 })).rejects.toMatchObject({
      code: JoinError.Full,
    });
    expect(b.leftCode).toBeNull();
    const [blue, red] = [Team.Blue, Team.Red].map(
      (t) => lobbyOf(host).players.filter((p) => p.team === t).length,
    );
    expect(blue).toBe(4);
    expect(red).toBe(4);
  });
});

describe('http', () => {
  it('reports health and public config', async () => {
    const health = (await (await fetch(`${url}/health`)).json()) as { ok: boolean; rooms: number };
    expect(health.ok).toBe(true);
    expect(health.rooms).toBeGreaterThan(0);
    const config = (await (await fetch(`${url}/api/config`)).json()) as Record<string, unknown>;
    expect(config).toEqual({ protocol: PROTOCOL_VERSION, bot: null, app: 'play', devAuth: true });
  });

  it('serves the signed-in player their profile and the leaderboard', async () => {
    const me = (await (await fetch(`${url}/api/me`, { headers: { authorization: 'dev 41' } })).json()) as {
      profile: { id: string; matches: number };
    };
    expect(me.profile.id).toBe('dev:41');
    expect(me.profile.matches).toBe(1);
    const board = (await (
      await fetch(`${url}/api/leaderboard`, { headers: { authorization: 'dev 41' } })
    ).json()) as { rows: unknown[]; me: number };
    expect(board.rows.length).toBe(2);
    expect((await fetch(`${url}/api/me`)).status).toBe(401);
    expect((await fetch(`${url}/api/me`, { headers: { authorization: 'tma user=1&hash=00' } })).status).toBe(
      401,
    );
    expect((await fetch(`${url}/internal/stats/1`)).status).toBe(404); // no secret configured: not mounted
  });

  it('rate-limits room creation per player', async () => {
    const first = await fetch(`${url}/api/rooms`, { method: 'POST', headers: { authorization: 'dev 90' } });
    expect(first.status).toBe(200);
    const second = await fetch(`${url}/api/rooms`, { method: 'POST', headers: { authorization: 'dev 90' } });
    expect(second.status).toBe(429);
  });
});
