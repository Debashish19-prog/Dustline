/** How the bot reaches the game: directly when both run in one process, over HTTP when they do not. */
import type { GameService, OpenRoomResult } from '../services/game';
import type { LeaderRow, PlayerProfile } from '../services/store';

export interface GameBackend {
  openRoom(chatId: number, hostUserId: string): Promise<OpenRoomResult>;
  stats(userId: string): Promise<{ profile: PlayerProfile | null; rank: number | null }>;
  leaderboard(chatId: number | null): Promise<{ scope: 'chat' | 'global'; rows: LeaderRow[] }>;
}

export class LocalBackend implements GameBackend {
  constructor(private readonly game: GameService) {}

  openRoom(chatId: number, hostUserId: string): Promise<OpenRoomResult> {
    return this.game.openRoomForChat(chatId, hostUserId);
  }

  stats(userId: string): Promise<{ profile: PlayerProfile | null; rank: number | null }> {
    return Promise.resolve(this.game.stats(userId));
  }

  leaderboard(chatId: number | null): Promise<{ scope: 'chat' | 'global'; rows: LeaderRow[] }> {
    return Promise.resolve(this.game.leaderboard(chatId));
  }
}

export class BackendError extends Error {}

export class HttpBackend implements GameBackend {
  constructor(
    private readonly baseUrl: string,
    private readonly secret: string,
  ) {}

  private async call<T>(path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'x-internal-secret': this.secret,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new BackendError(data.error ?? `The game server answered ${res.status}.`);
    return data as T;
  }

  openRoom(chatId: number, hostUserId: string): Promise<OpenRoomResult> {
    return this.call('/internal/rooms', { chatId, hostUserId });
  }

  stats(userId: string): Promise<{ profile: PlayerProfile | null; rank: number | null }> {
    return this.call(`/internal/stats/${encodeURIComponent(userId)}`);
  }

  leaderboard(chatId: number | null): Promise<{ scope: 'chat' | 'global'; rows: LeaderRow[] }> {
    return this.call(`/internal/leaderboard${chatId === null ? '' : `?chatId=${chatId}`}`);
  }
}
