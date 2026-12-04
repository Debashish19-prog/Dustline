/**
 * One room: a lobby, then matches, for up to eight players.
 *
 * Colyseus gives us the room code matchmaking, the sockets and reconnection. Game state does not use its
 * schema sync: the lobby goes out as small JSON messages, and the match as our own binary snapshots.
 */
import { Room, ServerError, type Client, type Deferred } from '@colyseus/core';
import {
  BOT_NAMES,
  ByteReader,
  ByteWriter,
  DEFAULT_MAP,
  DEFAULT_PRIMARY,
  MAP_IDS,
  MATCH,
  MAX_PLAYERS,
  MatchPhase,
  Msg,
  NET,
  PROTOCOL_VERSION,
  Rng,
  TICKS_PER_SNAPSHOT,
  TICK_MS,
  Team,
  balanceTeams,
  canJoinTeam,
  decodeInputMessage,
  encodeSnapshot,
  getMap,
  isPrimary,
  makeInputMessage,
  makeSnapshotHeader,
  pickMvp,
  sharedPhysicsWorld,
  shuffleTeams,
  smallerTeam,
  type BotDifficulty,
  type CreateOptions,
  type JoinOptions,
  type LobbyPlayer,
  type LobbyState,
  type MatchEndMsg,
  type MatchStartMsg,
  type NoticeKind,
  type NoticeMsg,
  type PingMsg,
  type RoomPhase,
  type RoomSettings,
  type ScoresMsg,
  type TeamMember,
  type WeaponId,
  type WelcomeMsg,
} from '@dustline/shared';
import { botLoadout, getNavGraph } from '@dustline/shared/bots';
import { authFailureText, authenticate, type Identity } from '../auth/identity';
import type { Env } from '../env';
import { MatchSim } from '../game/MatchSim';
import type { MatchSummary, Notifier, RoomSummary } from '../services/notifier';
import { matchSeed, parseCode, type RegisteredRoom, type RoomRegistry } from '../services/registry';
import type { Store } from '../services/store';

export interface RoomDeps {
  env: Env;
  store: Store;
  notifier: Notifier;
  registry: RoomRegistry;
  /** Proves a create request came from this server and not from a client. */
  createKey: string;
}

export type ServerCreateOptions = CreateOptions & { key: string };

/** Custom close codes, so the client can tell why it was disconnected. */
export const Close = {
  Kicked: 4100,
  Replaced: 4101,
  RoomClosed: 4102,
} as const;

/** Error codes sent when a join is refused. */
export const JoinError = {
  Auth: 4401,
  Outdated: 4426,
  Full: 4409,
  Banned: 4403,
} as const;

const AVATAR_COLORS = [
  '#ffd23f',
  '#7cb8ff',
  '#ff8fc7',
  '#ffa36b',
  '#6be0a8',
  '#c7a2ff',
  '#8fe3ff',
  '#f3d9a4',
];
const BOT_COLOR = '#8a96a3';
const BOT_LEVEL: Record<BotDifficulty, number> = { easy: 4, normal: 9, hard: 15 };
const DIFFICULTIES: readonly BotDifficulty[] = ['easy', 'normal', 'hard'];

/** Longest we wait for clients to load the map before the countdown starts regardless. */
const ENTER_WAIT_MS = 10_000;
/** A room nobody has joined yet (its Join button is sitting in a chat). */
const UNUSED_ROOM_TTL_MS = 30 * 60_000;
/** A room everyone has left: kept a while so the link in the chat still works for a rematch. */
const EMPTY_ROOM_TTL_MS = 10 * 60_000;
const EMPTY_PRACTICE_TTL_MS = 5_000;
const HOUSEKEEPING_MS = 250;
const SCORES_EVERY_MS = 1000;

interface Seat {
  slot: number;
  isBot: boolean;
  /** Player id for humans, '' for bots. */
  userId: string;
  name: string;
  level: number;
  team: Team;
  ready: boolean;
  primary: WeaponId;
  color: string;
  // --- humans only ---
  sessionId: string;
  client: Client | null;
  connected: boolean;
  /** The client has loaded the map for the current match and is receiving snapshots. */
  entered: boolean;
  kicked: boolean;
  reconnection: Deferred<Client> | null;
  ping: number;
  pingSentAt: number;
  pingToken: number;
  highPingSince: number;
  highPingWarned: boolean;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

export function defaultSettings(): RoomSettings {
  return {
    map: DEFAULT_MAP,
    scoreLimit: MATCH.scoreLimit,
    timeLimitSec: MATCH.timeLimitSec,
    botDifficulty: 'normal',
    friendlyFire: false,
    fillBots: true,
  };
}

/** Applies whatever valid fields `patch` has on top of `base`. Anything unknown or out of range is ignored. */
export function mergeSettings(base: RoomSettings, patch: unknown): RoomSettings {
  const out = { ...base };
  if (!isRecord(patch)) return out;
  if (typeof patch.map === 'string' && MAP_IDS.includes(patch.map)) out.map = patch.map;
  if (
    typeof patch.scoreLimit === 'number' &&
    (MATCH.scoreLimitOptions as readonly number[]).includes(patch.scoreLimit)
  )
    out.scoreLimit = patch.scoreLimit;
  if (
    typeof patch.timeLimitSec === 'number' &&
    (MATCH.timeLimitOptions as readonly number[]).includes(patch.timeLimitSec)
  )
    out.timeLimitSec = patch.timeLimitSec;
  if (
    typeof patch.botDifficulty === 'string' &&
    (DIFFICULTIES as readonly string[]).includes(patch.botDifficulty)
  )
    out.botDifficulty = patch.botDifficulty as BotDifficulty;
  if (typeof patch.friendlyFire === 'boolean') out.friendlyFire = patch.friendlyFire;
  if (typeof patch.fillBots === 'boolean') out.fillBots = patch.fillBots;
  return out;
}

export class MatchRoom extends Room implements RegisteredRoom {
  /** Set once at boot, before any room exists. */
  static deps: RoomDeps;

  // Above the player cap on purpose: a seat held for a dropped connection must not lock out the same
  // person coming back through a fresh join. The eight-player cap is enforced in onJoin.
  override maxClients = MAX_PLAYERS + 4;
  override autoDispose = false;
  override maxMessagesPerSecond = NET.maxMessagesPerSecond;

  code = '';
  practice = false;
  private chatId: number | null = null;
  private hostUserId: string | null = null;
  private settings = defaultSettings();
  private phase: RoomPhase = 'lobby';
  private readonly seats: (Seat | null)[] = new Array<Seat | null>(MAX_PLAYERS).fill(null);
  private readonly bySession = new Map<string, Seat>();
  private readonly banned = new Set<string>();
  private hostSlot = -1;
  private readonly rng = new Rng(matchSeed());

  private sim: MatchSim | null = null;
  private running = false;
  private waitingSince = 0;
  private pendingEnd = false;
  private endedAt = 0;
  private lastTime = 0;
  private acc = 0;
  private lastHousekeeping = 0;
  private lastScores = 0;
  private lastPing = 0;
  private scoresDirty = false;
  private everJoined = false;
  private emptySince = 0;
  private closing = false;
  private pingCounter = 1;
  // cost of a tick, for /health and the load test: a running average, and the worst of the last 5–10 s
  private costAvg = 0;
  private costWorst = 0;
  private costWorstPrev = 0;
  private costWindowStart = 0;

  private readonly writer = new ByteWriter(4096);
  private readonly reader = new ByteReader();
  private readonly inputMsg = makeInputMessage();
  private readonly header = makeSnapshotHeader();

  // --- RegisteredRoom ---------------------------------------------------------------------------------

  humanCount(): number {
    let n = 0;
    for (const s of this.seats) if (s && !s.isBot) n++;
    return n;
  }

  totalCount(): number {
    let n = 0;
    for (const s of this.seats) if (s) n++;
    return n;
  }

  phaseName(): string {
    return this.phase;
  }

  tickCost(): { avg: number; worst: number } {
    if (!this.running) return { avg: 0, worst: 0 };
    return { avg: this.costAvg, worst: Math.max(this.costWorst, this.costWorstPrev) };
  }

  // --- lifecycle --------------------------------------------------------------------------------------

  override onCreate(options: ServerCreateOptions): void {
    const deps = MatchRoom.deps;
    // clients can only join rooms; creating one goes through the API, which signs the request with this key
    if (!options || options.key !== deps.createKey)
      throw new ServerError(403, 'Rooms are created through the API');
    const code = parseCode(options.code);
    if (!code) throw new ServerError(400, 'Bad room code');
    this.roomId = code;
    this.code = code;
    this.practice = options.practice === true;
    this.chatId =
      typeof options.chatId === 'number' && Number.isSafeInteger(options.chatId) ? options.chatId : null;
    this.hostUserId = typeof options.hostUserId === 'string' ? options.hostUserId : null;
    this.settings = mergeSettings(defaultSettings(), options.settings);
    if (this.practice) this.settings.fillBots = true;
    this.emptySince = Date.now();

    this.setPatchRate(null);
    this.setTimestep(() => this.loop(), 8);
    this.registerHandlers();
    deps.registry.add(this);
  }

  override onAuth(_client: Client, options: JoinOptions): Identity {
    const deps = MatchRoom.deps;
    if (!isRecord(options) || options.v !== PROTOCOL_VERSION) {
      throw new ServerError(
        JoinError.Outdated,
        'This copy of the game is out of date. Close it and open it again.',
      );
    }
    const id = authenticate(
      deps.env,
      typeof options.initData === 'string' ? options.initData : undefined,
      typeof options.devUser === 'number' ? options.devUser : undefined,
    );
    if (typeof id === 'string') throw new ServerError(JoinError.Auth, authFailureText(id));
    if (this.banned.has(id.id))
      throw new ServerError(JoinError.Banned, 'The host removed you from this room.');
    return id;
  }

  override onJoin(client: Client, _options: JoinOptions, auth: Identity): void {
    const deps = MatchRoom.deps;
    const profile = deps.store.touchPlayer(auth.id, auth.name, auth.username);

    let seat = this.seats.find((s) => s !== null && !s.isBot && s.userId === auth.id) ?? null;
    if (seat) {
      // the same person again: a second device, or a reload that lost its reconnection token
      const old = seat.client;
      this.bySession.delete(seat.sessionId);
      if (old && seat.connected) {
        this.notice(old, 'error', 'You joined this room from somewhere else.');
        old.leave(Close.Replaced);
      }
      const pending = seat.reconnection;
      seat.reconnection = null;
      seat.sessionId = client.sessionId;
      pending?.reject(false);
    } else {
      const slot = this.freeSlotFor();
      if (slot < 0) throw new ServerError(JoinError.Full, 'This room is full.');
      const bot = this.seats[slot];
      const team = bot ? bot.team : this.teamForNewcomer();
      if (bot) this.removeSeat(bot);
      seat = {
        slot,
        isBot: false,
        userId: auth.id,
        name: profile.name,
        level: profile.level,
        team,
        ready: false,
        primary: DEFAULT_PRIMARY,
        color: AVATAR_COLORS[slot % AVATAR_COLORS.length]!,
        sessionId: client.sessionId,
        client: null,
        connected: false,
        entered: false,
        kicked: false,
        reconnection: null,
        ping: 0,
        pingSentAt: 0,
        pingToken: 0,
        highPingSince: 0,
        highPingWarned: false,
      };
      this.seats[slot] = seat;
      if (this.sim) this.addSeatToSim(seat);
    }
    seat.name = profile.name;
    seat.level = profile.level;
    this.bySession.set(client.sessionId, seat);
    this.attach(seat, client);
    this.everJoined = true;

    // whoever ran /play is the host as soon as they arrive; until then the first one in holds the role
    if (this.hostUserId !== null && auth.id === this.hostUserId) this.hostSlot = seat.slot;
    else if (this.hostSlot < 0 || !this.isLiveHuman(this.seats[this.hostSlot] ?? null))
      this.hostSlot = seat.slot;

    const welcome: WelcomeMsg = {
      you: seat.slot,
      code: this.code,
      name: seat.name,
      level: profile.level,
      progress: profile.progress,
      reconnectSec: NET.reconnectSec,
    };
    client.send(Msg.Welcome, welcome);
    this.broadcastLobby();
    if (this.sim && (this.phase === 'countdown' || this.phase === 'playing')) this.sendMatchStart(seat);
  }

  /** The connection dropped without the player choosing to leave: hold their place. */
  override onDrop(client: Client): void {
    const seat = this.bySession.get(client.sessionId);
    if (!seat || seat.client !== client) return;
    seat.client = null;
    seat.connected = false;
    seat.entered = false;
    if (seat.kicked || this.closing) {
      this.removeHuman(seat);
      return;
    }
    this.sim?.setInWorld(seat.slot, false);
    // The outcome arrives through onReconnect or onLeave. When the place cannot be held (the client
    // dropped before it had finished joining, or the room is closing) Colyseus hands back an already
    // rejected promise instead of a Deferred, and calls onLeave straight away.
    const pending = this.allowReconnection(client, NET.reconnectSec) as Deferred<Client> | Promise<Client>;
    pending.catch(() => {});
    seat.reconnection =
      typeof (pending as Deferred<Client>).reject === 'function' ? (pending as Deferred<Client>) : null;
    this.scoresDirty = true;
    this.broadcastLobby();
  }

  override onReconnect(client: Client): void {
    const seat = this.bySession.get(client.sessionId);
    if (!seat) {
      client.leave(Close.RoomClosed);
      return;
    }
    seat.reconnection = null;
    this.attach(seat, client);
    const profile = MatchRoom.deps.store.profile(seat.userId);
    const welcome: WelcomeMsg = {
      you: seat.slot,
      code: this.code,
      name: seat.name,
      level: profile?.level ?? seat.level,
      progress: profile?.progress ?? 0,
      reconnectSec: NET.reconnectSec,
    };
    client.send(Msg.Welcome, welcome);
    this.broadcastLobby();
    if (this.sim && (this.phase === 'countdown' || this.phase === 'playing')) this.sendMatchStart(seat);
  }

  /** The player left on purpose, or did not come back in time. */
  override onLeave(client: Client): void {
    const seat = this.bySession.get(client.sessionId);
    // a seat that has since been taken over by a newer connection is not ours to remove
    if (!seat || seat.sessionId !== client.sessionId || (seat.client !== null && seat.client !== client))
      return;
    this.removeHuman(seat);
  }

  /**
   * Any error thrown inside a room handler, timer or the game loop lands here instead of taking the whole
   * process, and every other room with it, down. The room carries on; the error is logged for us to fix.
   */
  override onUncaughtException(error: Error, methodName: string): void {
    const cause = error.cause instanceof Error ? error.cause : error;
    // a refused join is an answer to the client, not a fault
    if (cause instanceof ServerError) return;
    // log the cause alone: the wrapper also carries the client's join options, which hold their sign-in data
    console.error(`[room ${this.code}] error in ${methodName}: ${cause.stack ?? cause.message}`);
  }

  override onDispose(): void {
    const deps = MatchRoom.deps;
    deps.registry.remove(this.code);
    deps.notifier.roomClosed(this.code);
    this.sim = null;
  }

  // --- seats ------------------------------------------------------------------------------------------

  private attach(seat: Seat, client: Client): void {
    seat.client = client;
    seat.connected = true;
    seat.entered = false;
    seat.kicked = false;
    seat.pingSentAt = 0;
    seat.highPingSince = 0;
    seat.highPingWarned = false;
    this.emptySince = 0;
    this.sim?.resetClient(seat.slot);
  }

  private isLiveHuman(seat: Seat | null): boolean {
    return seat !== null && !seat.isBot && seat.connected;
  }

  private members(): TeamMember[] {
    const out: TeamMember[] = [];
    for (const s of this.seats) if (s) out.push({ id: s.slot, team: s.team, level: s.level, isBot: s.isBot });
    return out;
  }

  private teamForNewcomer(): Team {
    return smallerTeam(this.members());
  }

  /** An empty slot, or failing that a bot's slot for a human to take over. -1 when eight humans are in. */
  private freeSlotFor(): number {
    for (let i = 0; i < MAX_PLAYERS; i++) if (!this.seats[i]) return i;
    // prefer replacing a bot on the side with fewer humans
    const humans = [0, 0];
    for (const s of this.seats) if (s && !s.isBot) humans[s.team]!++;
    let best = -1;
    for (const s of this.seats) {
      if (!s || !s.isBot) continue;
      if (best < 0 || humans[s.team]! < humans[this.seats[best]!.team]!) best = s.slot;
    }
    return best;
  }

  private removeSeat(seat: Seat): void {
    this.seats[seat.slot] = null;
    if (!seat.isBot) this.bySession.delete(seat.sessionId);
    this.sim?.removePlayer(seat.slot);
  }

  private removeHuman(seat: Seat): void {
    const pending = seat.reconnection;
    seat.reconnection = null;
    this.removeSeat(seat);
    pending?.reject(false);
    // mid-match, a bot takes the empty place so the teams stay even
    if (
      this.sim &&
      (this.phase === 'countdown' || this.phase === 'playing') &&
      (this.settings.fillBots || this.practice)
    ) {
      this.addBot(seat.team, seat.slot);
    }
    if (this.hostSlot === seat.slot) this.pickNewHost();
    if (this.humanCount() === 0) this.emptySince = Date.now();
    this.scoresDirty = true;
    this.broadcastLobby();
  }

  private pickNewHost(): void {
    this.hostSlot = -1;
    for (const s of this.seats) {
      if (this.isLiveHuman(s)) {
        this.hostSlot = s!.slot;
        this.notice(s!.client!, 'info', 'You are now the host.');
        return;
      }
    }
    for (const s of this.seats) {
      if (s && !s.isBot) {
        this.hostSlot = s.slot;
        return;
      }
    }
  }

  private addBot(team: Team, slot = -1): Seat | null {
    if (slot < 0) {
      for (let i = 0; i < MAX_PLAYERS; i++) {
        if (!this.seats[i]) {
          slot = i;
          break;
        }
      }
    }
    if (slot < 0 || this.seats[slot]) return null;
    const used = new Set<string>();
    for (const s of this.seats) if (s) used.add(s.name);
    const free = BOT_NAMES.filter((n) => !used.has(n));
    const name = free.length > 0 ? free[this.rng.int(free.length)]! : `Bot ${slot + 1}`;
    const seat: Seat = {
      slot,
      isBot: true,
      userId: '',
      name,
      level: BOT_LEVEL[this.settings.botDifficulty],
      team,
      ready: true,
      primary: botLoadout(this.rng.int(1 << 20)),
      color: BOT_COLOR,
      sessionId: '',
      client: null,
      connected: true,
      entered: true,
      kicked: false,
      reconnection: null,
      ping: 0,
      pingSentAt: 0,
      pingToken: 0,
      highPingSince: 0,
      highPingWarned: false,
    };
    this.seats[slot] = seat;
    if (this.sim) this.addSeatToSim(seat);
    return seat;
  }

  private addSeatToSim(seat: Seat): void {
    this.sim!.addPlayer({
      slot: seat.slot,
      name: seat.name,
      team: seat.team,
      isBot: seat.isBot,
      difficulty: seat.isBot ? this.settings.botDifficulty : undefined,
      primary: seat.primary,
      level: seat.level,
      // a human appears once their client has loaded the map and said so
      inWorld: seat.isBot,
    });
  }

  // --- messages ---------------------------------------------------------------------------------------

  private registerHandlers(): void {
    this.onMessageBytes(Msg.Input, (client: Client, data: Uint8Array) => {
      const seat = this.bySession.get(client.sessionId);
      const sim = this.sim;
      // inputs from before a client entered the current match belong to an earlier one
      if (!seat || !sim || !seat.entered || !this.running) return;
      if (!(data instanceof Uint8Array) || data.length > 128) return;
      this.reader.reset(data);
      if (!decodeInputMessage(this.reader, this.inputMsg)) return;
      sim.pushInput(seat.slot, this.inputMsg);
    });

    this.on(Msg.Enter, (seat) => {
      if (!this.sim || (this.phase !== 'countdown' && this.phase !== 'playing')) return;
      if (seat.entered) return;
      seat.entered = true;
      this.sim.resetClient(seat.slot);
      this.sim.setInWorld(seat.slot, true);
      this.scoresDirty = true;
    });

    this.on(Msg.Team, (seat, msg) => {
      if (this.phase !== 'lobby' || !isRecord(msg)) return;
      const team = msg.team === Team.Red ? Team.Red : msg.team === Team.Blue ? Team.Blue : null;
      if (team === null || team === seat.team) return;
      if (!canJoinTeam(this.members(), team)) {
        this.notice(seat.client, 'warn', 'That team is full.');
        return;
      }
      seat.team = team;
      this.broadcastLobby();
    });

    this.on(Msg.Ready, (seat, msg) => {
      if (this.phase !== 'lobby' && this.phase !== 'ended') return;
      seat.ready = isRecord(msg) ? msg.ready === true : !seat.ready;
      this.broadcastLobby();
    });

    this.on(Msg.Loadout, (seat, msg) => {
      if (!isRecord(msg) || typeof msg.primary !== 'number' || !isPrimary(msg.primary)) return;
      seat.primary = msg.primary as WeaponId;
      // mid-match this takes effect on the next respawn
      this.sim?.setLoadout(seat.slot, seat.primary);
      if (this.phase === 'lobby') this.broadcastLobby();
    });

    this.on(Msg.Settings, (seat, msg) => {
      if (!this.hostOnly(seat) || this.phase !== 'lobby') return;
      const before = this.settings.botDifficulty;
      this.settings = mergeSettings(this.settings, msg);
      if (this.practice) this.settings.fillBots = true;
      if (this.settings.botDifficulty !== before) {
        for (const s of this.seats) if (s?.isBot) s.level = BOT_LEVEL[this.settings.botDifficulty];
      }
      this.broadcastLobby();
    });

    this.on(Msg.AddBot, (seat, msg) => {
      if (!this.hostOnly(seat) || this.phase !== 'lobby') return;
      const members = this.members();
      if (members.length >= MAX_PLAYERS) {
        this.notice(seat.client, 'warn', 'The room is full.');
        return;
      }
      const wanted =
        isRecord(msg) && (msg.team === Team.Blue || msg.team === Team.Red) ? (msg.team as Team) : null;
      const team = wanted !== null && canJoinTeam(members, wanted) ? wanted : smallerTeam(members);
      this.addBot(team);
      this.broadcastLobby();
    });

    this.on(Msg.Kick, (seat, msg) => {
      if (!this.hostOnly(seat) || !isRecord(msg) || typeof msg.id !== 'number') return;
      const target = this.seats[msg.id] ?? null;
      if (!target || target === seat) return;
      if (target.isBot) {
        if (this.phase !== 'lobby') return;
        this.removeSeat(target);
        this.broadcastLobby();
        return;
      }
      this.banned.add(target.userId);
      target.kicked = true;
      if (target.client && target.connected) {
        this.notice(target.client, 'kicked', 'The host removed you from the room.');
        target.client.leave(Close.Kicked);
      } else {
        this.removeHuman(target);
      }
    });

    this.on(Msg.Shuffle, (seat) => {
      if (!this.hostOnly(seat) || this.phase !== 'lobby') return;
      this.applyTeams(shuffleTeams(this.members(), this.rng));
    });

    this.on(Msg.Balance, (seat) => {
      if (!this.hostOnly(seat) || this.phase !== 'lobby') return;
      this.applyTeams(balanceTeams(this.members()));
    });

    this.on(Msg.Start, (seat) => {
      if (!this.hostOnly(seat) || this.phase !== 'lobby') return;
      this.startMatch(seat);
    });

    this.on(Msg.Rematch, (seat) => {
      if (this.phase !== 'ended') return;
      if (seat.slot === this.hostSlot) {
        this.startMatch(seat);
      } else {
        // everyone else votes; the host sees the count and decides
        seat.ready = true;
        this.broadcastLobby();
      }
    });

    this.on(Msg.ToLobby, (seat) => {
      if (this.phase !== 'ended' || !this.hostOnly(seat)) return;
      this.returnToLobby();
    });

    this.on(Msg.Pong, (seat, msg) => {
      if (!isRecord(msg) || msg.t !== seat.pingToken || seat.pingSentAt === 0) return;
      const rtt = performance.now() - seat.pingSentAt;
      seat.pingSentAt = 0;
      seat.ping = seat.ping > 0 ? seat.ping * 0.7 + rtt * 0.3 : rtt;
      const p = this.sim?.players[seat.slot];
      if (p) p.ping = seat.ping;
    });
  }

  /** Registers a JSON message handler that only runs for a seated human. */
  private on(type: string, handler: (seat: Seat, msg: unknown) => void): void {
    this.onMessage(type, (client: Client, msg: unknown) => {
      const seat = this.bySession.get(client.sessionId);
      if (seat && seat.client === client) handler(seat, msg);
    });
  }

  private hostOnly(seat: Seat): boolean {
    if (seat.slot === this.hostSlot) return true;
    this.notice(seat.client, 'warn', 'Only the host can do that.');
    return false;
  }

  private notice(client: Client | null, kind: NoticeKind, text: string): void {
    if (!client) return;
    const msg: NoticeMsg = { kind, text };
    client.send(Msg.Notice, msg);
  }

  private applyTeams(teams: Map<number, Team>): void {
    for (const s of this.seats) {
      if (!s) continue;
      const t = teams.get(s.slot);
      if (t !== undefined) s.team = t;
    }
    this.broadcastLobby();
  }

  // --- lobby state ------------------------------------------------------------------------------------

  private lobbyPlayers(): LobbyPlayer[] {
    const out: LobbyPlayer[] = [];
    for (const s of this.seats) {
      if (!s) continue;
      out.push({
        id: s.slot,
        name: s.name,
        level: s.level,
        team: s.team,
        // the host has nobody to signal to: starting the match is their "ready"
        ready: s.isBot || s.ready || s.slot === this.hostSlot,
        isBot: s.isBot,
        botDifficulty: s.isBot ? this.settings.botDifficulty : undefined,
        connected: s.connected,
        primary: s.primary,
        color: s.color,
      });
    }
    return out;
  }

  private lobbyState(): LobbyState {
    return {
      code: this.code,
      phase: this.phase,
      hostId: this.hostSlot,
      practice: this.practice,
      settings: this.settings,
      players: this.lobbyPlayers(),
    };
  }

  summary(): RoomSummary {
    const host = this.hostSlot >= 0 ? this.seats[this.hostSlot] : null;
    return {
      code: this.code,
      chatId: this.chatId,
      phase: this.phase,
      settings: { ...this.settings },
      hostName: host ? host.name : null,
      roster: this.lobbyPlayers().map((p) => ({
        name: p.name,
        team: p.team,
        isBot: p.isBot,
        botDifficulty: p.botDifficulty,
        ready: p.ready,
        host: p.id === this.hostSlot,
      })),
      scoreBlue: this.sim?.scoreBlue ?? 0,
      scoreRed: this.sim?.scoreRed ?? 0,
    };
  }

  private broadcastLobby(): void {
    if (this.closing) return;
    this.broadcast(Msg.Lobby, this.lobbyState());
    if (this.chatId !== null) MatchRoom.deps.notifier.roomChanged(this.summary());
  }

  // --- match ------------------------------------------------------------------------------------------

  private startMatch(by: Seat): void {
    const humans = this.seats.filter((s) => this.isLiveHuman(s)).length;
    const need = this.practice ? 1 : MATCH.minHumansToStart;
    if (humans < need) {
      this.notice(
        by.client,
        'warn',
        `A match with friends needs at least ${need} players. Use Practice to play alone.`,
      );
      return;
    }
    // people who dropped in the lobby and have not come back are left out
    for (const s of this.seats) if (s && !s.isBot && !s.connected) this.removeHuman(s);

    if (this.settings.fillBots || this.practice) {
      for (;;) {
        const members = this.members();
        if (members.length >= MAX_PLAYERS) break;
        const team = smallerTeam(members);
        if (!canJoinTeam(members, team) || !this.addBot(team)) break;
      }
    }
    const [blue, red] = [0, 1].map((t) => this.seats.filter((s) => s && s.team === t).length);
    if (blue === 0 || red === 0) {
      this.notice(
        by.client,
        'warn',
        'Both teams need at least one player. Switch someone over or add a bot.',
      );
      this.broadcastLobby();
      return;
    }

    const map = getMap(this.settings.map);
    const sim = new MatchSim(
      map,
      sharedPhysicsWorld(map),
      getNavGraph(map),
      { ...this.settings },
      matchSeed(),
    );
    this.sim = sim;
    for (const s of this.seats) {
      if (!s) continue;
      s.ready = false;
      s.entered = s.isBot;
      this.addSeatToSim(s);
    }
    sim.onKill = () => (this.scoresDirty = true);
    sim.onEnd = () => (this.pendingEnd = true);

    this.phase = 'countdown';
    this.running = false;
    this.pendingEnd = false;
    this.waitingSince = performance.now();
    this.acc = 0;
    this.broadcastLobby();
    for (const s of this.seats) if (this.isLiveHuman(s)) this.sendMatchStart(s!);
  }

  private sendMatchStart(seat: Seat): void {
    const sim = this.sim;
    if (!sim || !seat.client) return;
    seat.entered = false;
    const msg: MatchStartMsg = {
      map: this.settings.map,
      you: seat.slot,
      tick: sim.tick,
      settings: this.settings,
      players: this.lobbyPlayers(),
    };
    seat.client.send(Msg.MatchStart, msg);
    this.sendScores(seat.client);
  }

  private returnToLobby(): void {
    this.sim = null;
    this.running = false;
    this.pendingEnd = false;
    this.phase = 'lobby';
    for (const s of this.seats) {
      if (!s) continue;
      s.ready = s.isBot;
      s.entered = s.isBot;
    }
    this.broadcastLobby();
  }

  private finishMatch(): void {
    const sim = this.sim;
    if (!sim) return;
    const deps = MatchRoom.deps;
    this.running = false;
    this.pendingEnd = false;
    this.phase = 'ended';
    this.endedAt = performance.now();

    const rows = sim.scoreRows();
    const mvp = pickMvp(rows);
    const mvpRow = rows.find((r) => r.id === mvp);
    const humans = rows.filter((r) => !r.isBot).length;
    // practice against bots is for warming up: it earns no XP and stays off the leaderboard
    const counts = !this.practice && humans >= MATCH.minHumansToStart;
    const xp = counts
      ? deps.store.recordMatch({
          code: this.code,
          map: this.settings.map,
          chatId: this.chatId,
          durationSec: sim.elapsedSec(),
          scoreBlue: sim.scoreBlue,
          scoreRed: sim.scoreRed,
          winner: sim.winner,
          mvpName: mvpRow ? mvpRow.name : null,
          players: rows.map((r) => {
            const seat = this.seats[r.id];
            return {
              slot: r.id,
              playerId: seat && !seat.isBot ? seat.userId : null,
              name: r.name,
              team: r.team,
              kills: r.kills,
              deaths: r.deaths,
              assists: r.assists,
              score: r.score,
              headshots: r.headshots,
              isBot: r.isBot,
            };
          }),
        })
      : null;

    for (const s of this.seats) {
      if (!s) continue;
      s.ready = s.isBot;
      if (s.isBot) continue;
      const change = xp?.get(s.slot);
      if (change) s.level = change.levelAfter;
      if (!s.client || !s.connected) continue;
      const msg: MatchEndMsg = {
        winner: sim.winner,
        scoreBlue: sim.scoreBlue,
        scoreRed: sim.scoreRed,
        durationSec: sim.elapsedSec(),
        rows,
        mvp,
        xp: change,
        returnInSec: MATCH.endScreenSec,
      };
      s.client.send(Msg.MatchEnd, msg);
    }
    this.broadcastLobby();

    if (counts && this.chatId !== null) {
      const summary: MatchSummary = {
        code: this.code,
        chatId: this.chatId,
        map: this.settings.map,
        winner: sim.winner,
        scoreBlue: sim.scoreBlue,
        scoreRed: sim.scoreRed,
        durationSec: sim.elapsedSec(),
        rows,
        mvp,
      };
      deps.notifier.matchEnded(summary);
    }
  }

  private sendScores(only?: Client): void {
    const sim = this.sim;
    if (!sim) return;
    const msg: ScoresMsg = { blue: sim.scoreBlue, red: sim.scoreRed, rows: sim.scoreRows() };
    if (only) only.send(Msg.Scores, msg);
    else this.broadcast(Msg.Scores, msg);
  }

  private sendSnapshots(): void {
    const sim = this.sim!;
    const frame = sim.buildFrame();
    const bounds = sim.map.bounds;
    const w = this.writer;
    const h = this.header;
    for (const s of this.seats) {
      if (!s || s.isBot || !s.entered || !s.client || !s.connected) continue;
      const p = sim.players[s.slot];
      if (!p) continue;
      sim.fillHeader(h, s.slot);
      const baseline = p.ackTick > 0 ? sim.frames.get(p.ackTick) : null;
      w.reset();
      encodeSnapshot(w, h, p.alive ? p.state : null, frame, baseline, s.slot, sim.events, bounds);
      s.client.sendBytes(Msg.Snapshot, w.bytes());
    }
    sim.events.clear();
  }

  // --- the loop ---------------------------------------------------------------------------------------

  private loop(): void {
    const now = performance.now();
    const sim = this.sim;
    if (sim && this.running) {
      this.acc += now - this.lastTime;
      this.lastTime = now;
      // after a long stall, catch up a little and drop the rest instead of spiralling
      if (this.acc > TICK_MS * 6) this.acc = TICK_MS * 5;
      while (this.acc >= TICK_MS && this.running) {
        this.acc -= TICK_MS;
        const t0 = performance.now();
        sim.step();
        if (this.phase === 'countdown' && sim.phase !== MatchPhase.Countdown) {
          this.phase = 'playing';
          this.broadcastLobby();
        }
        const ending = this.pendingEnd;
        // when the match ends, one last snapshot so every client sees the final kill and score
        if (ending || sim.tick % TICKS_PER_SNAPSHOT === 0) this.sendSnapshots();
        const cost = performance.now() - t0;
        this.costAvg += (cost - this.costAvg) * 0.02;
        if (cost > this.costWorst) this.costWorst = cost;
        if (ending) this.finishMatch();
      }
      if (now - this.costWindowStart >= 5000) {
        this.costWindowStart = now;
        this.costWorstPrev = this.costWorst;
        this.costWorst = 0;
      }
    } else {
      this.lastTime = now;
    }
    if (now - this.lastHousekeeping >= HOUSEKEEPING_MS) {
      this.lastHousekeeping = now;
      this.housekeeping(now);
    }
  }

  private housekeeping(now: number): void {
    if (this.closing) return;
    const sim = this.sim;

    // start the countdown once everyone has the map loaded, or after a fair wait
    if (sim && this.phase === 'countdown' && !this.running) {
      let waiting = 0;
      for (const s of this.seats) if (this.isLiveHuman(s) && !s!.entered) waiting++;
      if (waiting === 0 || now - this.waitingSince >= ENTER_WAIT_MS) {
        this.running = true;
        this.lastTime = now;
        this.acc = 0;
      }
    }

    if (sim && (this.phase === 'countdown' || this.phase === 'playing')) {
      if (this.scoresDirty || now - this.lastScores >= SCORES_EVERY_MS) {
        this.scoresDirty = false;
        this.lastScores = now;
        this.sendScores();
      }
      // nobody left to play for, and nobody on their way back
      let present = 0;
      for (const s of this.seats) if (s && !s.isBot) present++;
      if (present === 0) this.returnToLobby();
    }

    if (this.phase === 'ended' && now - this.endedAt >= MATCH.endScreenSec * 1000) this.returnToLobby();

    if (now - this.lastPing >= NET.pingIntervalMs) {
      this.lastPing = now;
      for (const s of this.seats) {
        if (!s || s.isBot || !s.client || !s.connected) continue;
        s.pingToken = this.pingCounter++;
        s.pingSentAt = now;
        const msg: PingMsg = { t: s.pingToken, ping: Math.round(s.ping) };
        s.client.send(Msg.Ping, msg);
        if (s.ping > NET.highPingMs) {
          if (s.highPingSince === 0) s.highPingSince = now;
          else if (!s.highPingWarned && now - s.highPingSince >= NET.highPingSec * 1000) {
            s.highPingWarned = true;
            this.notice(s.client, 'highPing', 'Your connection is slow. Shots may feel delayed.');
          }
        } else {
          s.highPingSince = 0;
          s.highPingWarned = false;
        }
      }
    }

    // close rooms nobody is using
    if (this.humanCount() === 0) {
      const idle = Date.now() - this.emptySince;
      const ttl = this.practice
        ? EMPTY_PRACTICE_TTL_MS
        : this.everJoined
          ? EMPTY_ROOM_TTL_MS
          : UNUSED_ROOM_TTL_MS;
      if (this.emptySince > 0 && idle >= ttl) this.close();
    }
  }

  /** Shuts the room, telling anyone still connected why. */
  close(): void {
    if (this.closing) return;
    this.closing = true;
    this.running = false;
    void this.disconnect(Close.RoomClosed);
  }
}
