import type { BotDifficulty } from '../config/bots';
import type { WeaponId } from '../config/weapons';
import type { Team } from '../match/teams';

/** Name of the Colyseus room type. */
export const ROOM_NAME = 'match';

/** Binary messages use small numbers; the low-traffic JSON ones use readable names. */
export const Msg = {
  /** client → server, bytes: InputMessage */
  Input: 1,
  /** server → client, bytes: snapshot */
  Snapshot: 2,

  // client → server
  Team: 'team',
  Ready: 'ready',
  Loadout: 'loadout',
  Settings: 'settings',
  Start: 'start',
  AddBot: 'addBot',
  Kick: 'kick',
  Shuffle: 'shuffle',
  Balance: 'balance',
  Rematch: 'rematch',
  ToLobby: 'toLobby',
  Pong: 'pong',
  /** Client finished loading the map and wants to enter the match. */
  Enter: 'enter',

  // server → client
  /** First message after joining or reconnecting: who you are in this room. */
  Welcome: 'welcome',
  Lobby: 'lobby',
  MatchStart: 'matchStart',
  Scores: 'scores',
  MatchEnd: 'matchEnd',
  Ping: 'ping',
  Notice: 'notice',
} as const;

export type RoomPhase = 'lobby' | 'countdown' | 'playing' | 'ended';

export interface RoomSettings {
  map: string;
  scoreLimit: number;
  timeLimitSec: number;
  botDifficulty: BotDifficulty;
  friendlyFire: boolean;
  /** Fill empty slots with bots when the match starts. */
  fillBots: boolean;
}

export interface LobbyPlayer {
  /** Slot in the room, 0–7. Also the player id used in snapshots. */
  id: number;
  name: string;
  level: number;
  team: Team;
  ready: boolean;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  connected: boolean;
  primary: WeaponId;
  /** Avatar tint, a CSS colour. */
  color: string;
}

export interface LobbyState {
  /** Room code, also the Telegram start parameter. */
  code: string;
  phase: RoomPhase;
  /** Slot of the host. */
  hostId: number;
  /** A solo practice room: one human is enough to start. */
  practice: boolean;
  settings: RoomSettings;
  players: LobbyPlayer[];
  /** Server time (ms since epoch) when the countdown ends, during the countdown. */
  countdownEndsAt?: number;
}

export interface WelcomeMsg {
  /** Your slot in the room. */
  you: number;
  code: string;
  name: string;
  level: number;
  /** Progress through the current level, 0–1. */
  progress: number;
  /** How long the server holds your place after a dropped connection. */
  reconnectSec: number;
}

export interface ScoresMsg {
  blue: number;
  red: number;
  rows: ScoreRow[];
}

export interface PingMsg {
  /** Opaque server timestamp to echo back in the pong. */
  t: number;
  /** Your smoothed round-trip time in ms, as measured so far. */
  ping: number;
}

/** Sent when a match starts, and to anyone who joins or reconnects while one is running. */
export interface MatchStartMsg {
  map: string;
  /** The receiving player's slot. */
  you: number;
  /** Server tick at the moment this was sent. */
  tick: number;
  settings: RoomSettings;
  players: LobbyPlayer[];
}

export interface ScoreRow {
  id: number;
  name: string;
  team: Team;
  kills: number;
  deaths: number;
  assists: number;
  score: number;
  headshots: number;
  ping: number;
  isBot: boolean;
  level: number;
  connected: boolean;
}

export interface XpChange {
  gained: number;
  levelBefore: number;
  levelAfter: number;
  /** Progress into the new level, 0–1. */
  progress: number;
}

export interface MatchEndMsg {
  /** Winning team, or null for a draw. */
  winner: Team | null;
  scoreBlue: number;
  scoreRed: number;
  durationSec: number;
  rows: ScoreRow[];
  /** Slot of the most valuable player. */
  mvp: number;
  /** XP for the receiving player. Absent for dev users without a profile. */
  xp?: XpChange;
  /** Seconds until the room returns to the lobby by itself. */
  returnInSec: number;
}

export type NoticeKind = 'info' | 'warn' | 'error' | 'kicked' | 'highPing';

export interface NoticeMsg {
  kind: NoticeKind;
  text: string;
}

/** Options a client passes when joining a room. */
export interface JoinOptions {
  /** Raw Telegram.WebApp.initData. */
  initData?: string;
  /** Dev-only mock user number (?dev=1&user=<n>). */
  devUser?: number;
  /** Protocol version, so an old cached client is told to reload instead of desyncing. */
  v: number;
}

export interface CreateOptions {
  code?: string;
  practice?: boolean;
  /** Telegram chat that /play was run in, if any. */
  chatId?: number;
  /** Telegram user id of whoever ran /play; they become host when they join. */
  hostUserId?: string;
  settings?: Partial<RoomSettings>;
}

/** Bump whenever the binary format or the simulation changes in a way old clients cannot follow. */
export const PROTOCOL_VERSION = 1;
