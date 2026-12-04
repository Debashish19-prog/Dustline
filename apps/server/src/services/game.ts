/** The operations the HTTP API and the bot both need: opening rooms, stats, the leaderboard. */
import { matchMaker } from '@colyseus/core';
import { ROOM_NAME, type CreateOptions } from '@dustline/shared';
import type { MatchRoom, RoomDeps, ServerCreateOptions } from '../rooms/MatchRoom';
import type { TelegramNotifier } from '../telegram/notifier';
import type { LeaderRow, PlayerProfile } from './store';

/** Enough for a group of friends and their friends on one small server, and a ceiling on abuse. */
const MAX_ROOMS = 40;
const CREATE_COOLDOWN_MS = 3000;

export class ServiceError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface OpenRoomResult {
  code: string;
  link: string | null;
  /** True when the chat already had a room and its lobby message was simply posted again. */
  reused: boolean;
}

export class GameService {
  private readonly chatRooms = new Map<number, string>();
  private readonly lastCreate = new Map<string, number>();

  constructor(
    private readonly deps: RoomDeps,
    private readonly telegram: TelegramNotifier | null,
  ) {}

  get botUsername(): string | null {
    return this.telegram?.botUsername ?? null;
  }

  link(code?: string): string | null {
    return this.telegram ? this.telegram.link(code) : null;
  }

  /** Creates a room. `who` is whoever asked, for rate limiting. */
  async createRoom(who: string, options: CreateOptions): Promise<string> {
    const { registry, createKey } = this.deps;
    const now = Date.now();
    const last = this.lastCreate.get(who) ?? 0;
    if (now - last < CREATE_COOLDOWN_MS)
      throw new ServiceError(429, 'You are opening rooms too quickly. Wait a few seconds.');
    if (registry.size >= MAX_ROOMS)
      throw new ServiceError(503, 'The server is full right now. Try again in a few minutes.');
    this.lastCreate.set(who, now);
    if (this.lastCreate.size > 5000) this.lastCreate.clear();

    const code = registry.newCode();
    const create: ServerCreateOptions = { ...options, code, key: createKey };
    await matchMaker.createRoom(ROOM_NAME, create);
    return code;
  }

  /** `/play`: one room per chat. Asking again while it is still open just posts its lobby message again. */
  async openRoomForChat(chatId: number, hostUserId: string): Promise<OpenRoomResult> {
    const existing = this.chatRooms.get(chatId);
    const live = existing ? (matchMaker.getLocalRoomById(existing) as MatchRoom | undefined) : undefined;
    if (existing && live && this.deps.registry.has(existing)) {
      await this.telegram?.openLobby(live.summary());
      return { code: existing, link: this.link(existing), reused: true };
    }
    const code = await this.createRoom(`chat:${chatId}`, { chatId, hostUserId });
    this.chatRooms.set(chatId, code);
    const room = matchMaker.getLocalRoomById(code) as MatchRoom | undefined;
    if (room) await this.telegram?.openLobby(room.summary());
    return { code, link: this.link(code), reused: false };
  }

  stats(userId: string): { profile: PlayerProfile | null; rank: number | null } {
    return { profile: this.deps.store.profile(userId), rank: this.deps.store.rank(userId) };
  }

  leaderboard(chatId: number | null, limit = 10): { scope: 'chat' | 'global'; rows: LeaderRow[] } {
    return this.deps.store.leaderboard(limit, chatId);
  }

  health(): Health {
    const rooms = this.deps.registry.all();
    let players = 0;
    let avg = 0;
    let worst = 0;
    let running = 0;
    for (const r of rooms) {
      players += r.humanCount();
      const c = r.tickCost();
      if (c.avg > 0) {
        avg += c.avg;
        running++;
      }
      worst = Math.max(worst, c.worst);
    }
    const cpu = process.cpuUsage();
    return {
      ok: true,
      rooms: rooms.length,
      matchesRunning: running,
      players,
      matches: this.deps.store.matchCount(),
      // summed over the rooms in a match: all of them share one thread and one 16.7 ms tick
      tickAvgMs: Math.round(avg * 1000) / 1000,
      tickWorstMs: Math.round(worst * 100) / 100,
      cpuMs: Math.round((cpu.user + cpu.system) / 1000),
      rssMb: Math.round(process.memoryUsage.rss() / 1048576),
      uptimeSec: Math.round(process.uptime()),
    };
  }
}

export interface Health {
  ok: true;
  rooms: number;
  matchesRunning: number;
  players: number;
  matches: number;
  tickAvgMs: number;
  tickWorstMs: number;
  /** CPU time this process has used so far, user plus system. */
  cpuMs: number;
  rssMb: number;
  uptimeSec: number;
}
