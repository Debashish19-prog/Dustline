import type { Env } from '../env';
import { cleanName, displayName, validateInitData } from './initData';

/** Who a connection belongs to, after sign-in. */
export interface Identity {
  /** Stable player id: the Telegram user id, or `dev:<n>` for a mock user. */
  id: string;
  name: string;
  username?: string;
  dev: boolean;
}

export type AuthFailure = 'missing' | 'malformed' | 'bad-signature' | 'expired' | 'no-user' | 'dev-disabled';

const DEV_NAMES = [
  'Ravi',
  'Zoya',
  'Arjun',
  'Kabir',
  'Meera',
  'Dev',
  'Isha',
  'Noor',
  'Sam',
  'Tara',
  'Vik',
  'Lena',
];

/**
 * Turns what a client presented into an identity, or says why not.
 * Telegram initData always wins; a mock user is accepted only when dev sign-in is switched on.
 */
export function authenticate(
  env: Env,
  initData: string | undefined,
  devUser: number | undefined,
): Identity | AuthFailure {
  if (initData) {
    const r = validateInitData(initData, env.botToken);
    if (!r.ok) return r.reason;
    return { id: r.user.id, name: displayName(r.user), username: r.user.username, dev: false };
  }
  if (devUser !== undefined) {
    if (!env.devAuth) return 'dev-disabled';
    const n = Math.floor(Number(devUser));
    if (!Number.isFinite(n) || n < 0 || n > 9999) return 'malformed';
    const base = DEV_NAMES[n % DEV_NAMES.length]!;
    return { id: `dev:${n}`, name: cleanName(n < DEV_NAMES.length ? base : `${base}${n}`), dev: true };
  }
  return 'missing';
}

export function authFailureText(f: AuthFailure): string {
  switch (f) {
    case 'expired':
      return 'Your Telegram session is more than a day old. Close the game and open it again from Telegram.';
    case 'dev-disabled':
      return 'Test sign-in is switched off on this server.';
    case 'missing':
      return 'Open Dustline from Telegram to sign in.';
    default:
      return 'Telegram sign-in could not be verified. Close the game and open it again from Telegram.';
  }
}
