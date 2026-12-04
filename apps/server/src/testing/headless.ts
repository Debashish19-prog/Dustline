/**
 * A game client with no screen: it joins a room over a real socket, runs the same netcode as the browser
 * client, and is steered by the bot brain. Used by the integration tests, the netcode harness and the
 * load test. Latency, jitter and loss can be simulated on both directions.
 */
import { Client, type Room } from '@colyseus/sdk';
import {
  BODY,
  DecodeResult,
  EntFlag,
  Ev,
  MAX_PLAYERS,
  Msg,
  NetSession,
  PROTOCOL_VERSION,
  TICK_MS,
  Team,
  dequantizeYaw,
  getMap,
  initPhysics,
  makeInput,
  makeRemoteSample,
  sharedPhysicsWorld,
  type BotDifficulty,
  type JoinOptions,
  type LobbyState,
  type MatchEndMsg,
  type MatchStartMsg,
  type NoticeMsg,
  type PingMsg,
  type ScoresMsg,
  type WelcomeMsg,
} from '@dustline/shared';
import { BotBrain, getNavGraph, initNav, makeBotSeen, type BotSense } from '@dustline/shared/bots';

export interface NetConditions {
  /** Round-trip latency in ms. Half is applied in each direction. */
  latencyMs: number;
  /** Random extra delay per message, up to this many ms, in each direction. */
  jitterMs: number;
  /** Chance (0–1) that a message is "lost". On a TCP socket that means it arrives a retransmit later,
   *  holding up everything behind it. */
  loss: number;
}

export const PERFECT_NET: NetConditions = { latencyMs: 0, jitterMs: 0, loss: 0 };
const RETRANSMIT_MS = 200;

export interface HeadlessOptions {
  /** Base address of the game server, e.g. http://127.0.0.1:2567 */
  url: string;
  code: string;
  devUser?: number;
  initData?: string;
  net?: NetConditions;
  difficulty?: BotDifficulty;
  /** Stand still instead of playing. */
  idle?: boolean;
  seed?: number;
}

interface Queued {
  at: number;
  data: Uint8Array;
}

export class HeadlessPlayer {
  room: Room | null = null;
  welcome: WelcomeMsg | null = null;
  lobby: LobbyState | null = null;
  matchStart: MatchStartMsg | null = null;
  matchEnd: MatchEndMsg | null = null;
  scores: ScoresMsg | null = null;
  readonly notices: NoticeMsg[] = [];
  session: NetSession | null = null;
  /** Close code, once the room has been left for good. */
  leftCode: number | null = null;
  drops = 0;
  reconnects = 0;
  ping = 0;

  // what happened to this player, counted from the events it was sent
  shots = 0;
  hitsDealt = 0;
  hitsTaken = 0;
  kills = 0;
  deaths = 0;
  spawns = 0;
  matchesStarted = 0;
  /** Largest gap between two snapshots, in ms, after the first second. */
  worstSnapshotGapMs = 0;

  private brain: BotBrain | null = null;
  private sense: BotSense | null = null;
  private readonly cmd = makeInput();
  private readonly sample = makeRemoteSample();
  private readonly inbound: Queued[] = [];
  private readonly outbound: Queued[] = [];
  private inboundLast = 0;
  private outboundLast = 0;
  private timer: NodeJS.Timeout | null = null;
  private last = 0;
  private acc = 0;
  private lastSnapshotAt = 0;
  private firstSnapshotAt = 0;
  private readonly net: NetConditions;
  private rngState: number;

  constructor(readonly options: HeadlessOptions) {
    this.net = options.net ?? PERFECT_NET;
    this.rngState = (options.seed ?? (options.devUser ?? 0) * 7919 + 17) | 0 || 1;
  }

  get slot(): number {
    return this.welcome ? this.welcome.you : -1;
  }

  private rand(): number {
    // xorshift: the simulated network must not disturb anything else that uses Math.random
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x | 0 || 1;
    return ((x >>> 0) % 100000) / 100000;
  }

  /** When a message sent now should be delivered, keeping the order a TCP stream guarantees. */
  private deliverAt(now: number, last: number): number {
    let delay = this.net.latencyMs / 2 + this.rand() * this.net.jitterMs;
    if (this.net.loss > 0 && this.rand() < this.net.loss) delay += RETRANSMIT_MS;
    return Math.max(last, now + delay);
  }

  async connect(): Promise<void> {
    // the physics and navigation libraries load once per process; a second call is free
    await Promise.all([initPhysics(), initNav()]);
    const client = new Client(this.options.url);
    const join: JoinOptions = {
      v: PROTOCOL_VERSION,
      devUser: this.options.devUser,
      initData: this.options.initData,
    };
    const room = await client.joinById(this.options.code, join);
    this.room = room;
    // come back quickly after a drop: the tests cut connections on purpose
    room.reconnection.minUptime = 0;
    room.reconnection.minDelay = 50;
    room.reconnection.delay = 50;
    room.reconnection.maxDelay = 500;

    room.onMessage(Msg.Welcome, (m: WelcomeMsg) => (this.welcome = m));
    room.onMessage(Msg.Lobby, (m: LobbyState) => (this.lobby = m));
    room.onMessage(Msg.Scores, (m: ScoresMsg) => (this.scores = m));
    room.onMessage(Msg.Notice, (m: NoticeMsg) => this.notices.push(m));
    room.onMessage(Msg.MatchEnd, (m: MatchEndMsg) => (this.matchEnd = m));
    room.onMessage(Msg.Ping, (m: PingMsg) => {
      this.ping = m.ping;
      // the pong goes through the same simulated delay as everything else, so the server measures it
      const wait = this.net.latencyMs + this.rand() * this.net.jitterMs * 2;
      if (wait <= 0) room.send(Msg.Pong, { t: m.t });
      else setTimeout(() => this.room?.send(Msg.Pong, { t: m.t }), wait);
    });
    room.onMessage(Msg.MatchStart, (m: MatchStartMsg) => this.onMatchStart(m));
    room.onMessage(Msg.Snapshot, (bytes: Uint8Array) => {
      const now = performance.now();
      // the payload is a view into the socket's buffer: keep our own copy for the delayed delivery
      this.inboundLast = this.deliverAt(now, this.inboundLast);
      this.inbound.push({ at: this.inboundLast, data: bytes.slice() });
    });
    room.onDrop(() => {
      this.drops++;
    });
    room.onReconnect(() => {
      this.reconnects++;
    });
    room.onLeave((code: number) => {
      this.leftCode = code;
      this.stop();
    });
    room.onError(() => {});
    this.start();
  }

  private onMatchStart(m: MatchStartMsg): void {
    this.matchStart = m;
    this.matchEnd = null;
    this.matchesStarted++;
    const map = getMap(m.map);
    const world = sharedPhysicsWorld(map);
    this.session = new NetSession(map, world, m.you);
    this.inbound.length = 0;
    this.outbound.length = 0;
    this.firstSnapshotAt = 0;
    this.lastSnapshotAt = 0;
    if (!this.options.idle) {
      this.brain = new BotBrain(
        world,
        getNavGraph(map),
        map,
        this.options.difficulty ?? 'normal',
        (this.options.seed ?? 1) + m.you * 101,
      );
      const team = m.players.find((p) => p.id === m.you)?.team ?? Team.Blue;
      this.sense = {
        tick: 0,
        slot: m.you,
        team,
        alive: false,
        health: 0,
        state: this.session.predictor.state,
        others: Array.from({ length: MAX_PLAYERS }, makeBotSeen),
      };
    }
    // a real client loads the map here; we have nothing to load
    this.room?.send(Msg.Enter);
  }

  send(type: string, payload?: unknown): void {
    this.room?.send(type, payload);
  }

  private start(): void {
    if (this.timer) return;
    this.last = performance.now();
    this.acc = 0;
    this.timer = setInterval(() => this.pump(), 4);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private pump(): void {
    const now = performance.now();
    const s = this.session;

    while (this.inbound.length > 0 && this.inbound[0]!.at <= now) {
      const q = this.inbound.shift()!;
      if (!s) continue;
      if (s.receive(q.data, now) === DecodeResult.Ok) {
        if (this.firstSnapshotAt === 0) this.firstSnapshotAt = now;
        else if (now - this.firstSnapshotAt > 1000 && now - this.lastSnapshotAt > this.worstSnapshotGapMs) {
          this.worstSnapshotGapMs = now - this.lastSnapshotAt;
        }
        this.lastSnapshotAt = now;
      }
      this.readEvents(s);
    }

    while (this.outbound.length > 0 && this.outbound[0]!.at <= now) {
      const q = this.outbound.shift()!;
      if (this.room?.connection.isOpen) this.room.sendBytes(Msg.Input, q.data);
    }

    this.acc += now - this.last;
    this.last = now;
    if (this.acc > 250) this.acc = 250;
    while (this.acc >= TICK_MS) {
      this.acc -= TICK_MS;
      if (s && s.ready && !this.matchEnd) this.tick(s, now);
    }
  }

  private readEvents(s: NetSession): void {
    const me = s.slot;
    for (let i = 0; i < s.events.count; i++) {
      const e = s.events.items[i]!;
      if (e.type === Ev.Hit) {
        if (e.a === me) this.hitsDealt++;
        if (e.b === me) this.hitsTaken++;
      } else if (e.type === Ev.Kill) {
        if (e.a === me) this.kills++;
        if (e.b === me) this.deaths++;
      } else if (e.type === Ev.Spawn && e.a === me) {
        this.spawns++;
        this.brain?.face(dequantizeYaw(e.c));
      }
    }
    s.events.clear();
    s.spawned = false;
    s.died = false;
  }

  private tick(s: NetSession, now: number): void {
    const cmd = this.cmd;
    const brain = this.brain;
    const sense = this.sense;
    if (brain && sense) {
      sense.tick = s.predictor.seq + 1;
      sense.alive = s.alive;
      sense.health = s.header.ownHealth;
      for (let i = 0; i < MAX_PLAYERS; i++) {
        const seen = sense.others[i]!;
        if (i === s.slot || !s.sampleRemote(i, now, this.sample)) {
          seen.present = false;
          continue;
        }
        const f = this.sample.flags;
        seen.present = true;
        seen.alive = (f & EntFlag.Alive) !== 0;
        seen.team = f & EntFlag.Red ? Team.Red : Team.Blue;
        seen.x = this.sample.x;
        seen.y = this.sample.y;
        seen.z = this.sample.z;
        seen.height = f & EntFlag.Crouched ? BODY.crouchHeight : BODY.standHeight;
      }
      brain.think(sense, cmd);
    } else {
      cmd.moveX = 0;
      cmd.moveZ = 0;
      cmd.buttons = 0;
    }
    const res = s.step(cmd, now);
    if (res?.fired) this.shots++;
    const out = s.takeOutgoing(now);
    if (out) {
      this.outboundLast = this.deliverAt(now, this.outboundLast);
      this.outbound.push({ at: this.outboundLast, data: out.slice() });
    }
  }

  /** Cuts the socket the way a lost network would. The SDK then reconnects by itself. */
  dropConnection(): void {
    const transport = this.room?.connection.transport as unknown as
      { ws?: { terminate?: () => void; close: () => void } } | undefined;
    const ws = transport?.ws;
    if (!ws) return;
    if (typeof ws.terminate === 'function') ws.terminate();
    else ws.close();
  }

  /** Leaves on purpose. */
  async leave(): Promise<void> {
    this.stop();
    const room = this.room;
    if (room && this.leftCode === null) await room.leave(true).catch(() => {});
  }

  /** Resolves when `pred` is true, or throws after `timeoutMs`. */
  async until(pred: () => boolean, timeoutMs = 5000, what = 'condition'): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (!pred()) {
      if (Date.now() > end) throw new Error(`Timed out after ${timeoutMs} ms waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  }
}

/** Opens a room through the HTTP API as a dev user. */
export async function createRoomHttp(url: string, devUser: number, practice = false): Promise<string> {
  const res = await fetch(`${url}/api/rooms`, {
    method: 'POST',
    headers: { authorization: `dev ${devUser}`, 'content-type': 'application/json' },
    body: JSON.stringify({ practice }),
  });
  const body = (await res.json()) as { code?: string; error?: string };
  if (!res.ok || !body.code) throw new Error(`Could not create a room: ${body.error ?? res.status}`);
  return body.code;
}
