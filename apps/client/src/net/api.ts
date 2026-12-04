/** The game server's small HTTP API. */
import { urlParams } from '../platform/device';
import { tg } from '../platform/telegram';

/** Where the game server lives. In development Vite forwards /gs to it, so one tunnel covers both. */
export const SERVER_URL: string =
  (import.meta.env.VITE_SERVER_URL as string | undefined) ??
  (import.meta.env.DEV ? `${location.origin}/gs` : location.origin);

export interface ServerConfig {
  protocol: number;
  bot: string;
  app: string;
  devAuth: boolean;
}

export interface Profile {
  id: string;
  name: string;
  xp: number;
  level: number;
  progress: number;
  matches: number;
  wins: number;
  losses: number;
  draws: number;
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
  score: number;
}

export interface LeaderRow {
  rank: number;
  id: string;
  name: string;
  level: number;
  xp: number;
  matches: number;
  wins: number;
  kills: number;
  deaths: number;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Mock user number from ?dev=1&user=<n>, or null. Only honoured by a server with test sign-in on. */
export function devUser(): number | null {
  if (!urlParams.has('dev')) return null;
  const n = Number(urlParams.get('user') ?? '0');
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

/** True when there is some way to sign in: Telegram's launch data, or a mock user. */
export function canSignIn(): boolean {
  return tg.initData !== '' || devUser() !== null;
}

function authHeader(): Record<string, string> {
  if (tg.initData) return { Authorization: `tma ${tg.initData}` };
  const dev = devUser();
  return dev !== null ? { Authorization: `dev ${dev}` } : {};
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${SERVER_URL}${path}`, {
      ...init,
      headers: { ...authHeader(), ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the game server. Check your connection and try again.');
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const text =
      typeof body === 'object' && body !== null && typeof (body as { error?: unknown }).error === 'string'
        ? (body as { error: string }).error
        : `The server answered with an error (${res.status}).`;
    throw new ApiError(res.status, text);
  }
  return body as T;
}

export const api = {
  config: () => call<ServerConfig>('/api/config'),
  me: () => call<{ profile: Profile; rank: number | null }>('/api/me'),
  leaderboard: () => call<{ rows: LeaderRow[]; me: number | null }>('/api/leaderboard'),
  createRoom: (practice: boolean) =>
    call<{ code: string; link: string }>('/api/rooms', { method: 'POST', body: JSON.stringify({ practice }) }),
};
