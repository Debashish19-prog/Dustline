/**
 * Telegram Mini App sign-in.
 *
 * The client sends the raw `Telegram.WebApp.initData` string. It is a query string signed by Telegram with
 * a key derived from our bot token, so only data that really came from Telegram for our bot verifies.
 * `initDataUnsafe` is never used: it is the same data, already parsed, with no way to check it.
 *
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface TelegramUser {
  /** Telegram user id as a string (ids no longer fit 32 bits). */
  id: string;
  firstName: string;
  lastName?: string;
  username?: string;
  languageCode?: string;
}

export type InitDataResult =
  | {
      ok: true;
      user: TelegramUser;
      authDate: number;
      startParam?: string;
      chatType?: string;
      chatInstance?: string;
    }
  | { ok: false; reason: 'missing' | 'malformed' | 'bad-signature' | 'expired' | 'no-user' };

export const INIT_DATA_MAX_AGE_SEC = 24 * 60 * 60;
/** Tolerance for a server clock that runs a little behind Telegram's. */
const FUTURE_SKEW_SEC = 5 * 60;
const MAX_LENGTH = 8192;

export function validateInitData(
  initData: string | undefined | null,
  botToken: string,
  nowSec: number = Date.now() / 1000,
  maxAgeSec: number = INIT_DATA_MAX_AGE_SEC,
): InitDataResult {
  if (!initData || !botToken) return { ok: false, reason: 'missing' };
  if (initData.length > MAX_LENGTH) return { ok: false, reason: 'malformed' };

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(initData);
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) return { ok: false, reason: 'malformed' };

  // every field except the hash itself, sorted by key, one "key=value" per line
  const lines: string[] = [];
  for (const [k, v] of params) {
    if (k !== 'hash') lines.push(`${k}=${v}`);
  }
  lines.sort();
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(lines.join('\n')).digest();
  const given = Buffer.from(hash, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return { ok: false, reason: 'bad-signature' };

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || authDate <= 0) return { ok: false, reason: 'malformed' };
  if (nowSec - authDate > maxAgeSec || authDate - nowSec > FUTURE_SKEW_SEC)
    return { ok: false, reason: 'expired' };

  const rawUser = params.get('user');
  if (!rawUser) return { ok: false, reason: 'no-user' };
  let u: unknown;
  try {
    u = JSON.parse(rawUser);
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (typeof u !== 'object' || u === null) return { ok: false, reason: 'no-user' };
  const o = u as Record<string, unknown>;
  if ((typeof o.id !== 'number' && typeof o.id !== 'string') || o.is_bot === true)
    return { ok: false, reason: 'no-user' };
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
  return {
    ok: true,
    user: {
      id: String(o.id),
      firstName: str(o.first_name) ?? 'Player',
      lastName: str(o.last_name),
      username: str(o.username),
      languageCode: str(o.language_code),
    },
    authDate,
    startParam: str(params.get('start_param')),
    chatType: str(params.get('chat_type')),
    chatInstance: str(params.get('chat_instance')),
  };
}

/** Builds a correctly signed initData string. Used by the tests and the netcode harness, never by the game. */
export function signInitData(fields: Record<string, string>, botToken: string): string {
  const lines = Object.entries(fields)
    .map(([k, v]) => `${k}=${v}`)
    .sort();
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = createHmac('sha256', secret).update(lines.join('\n')).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}

/** A display name that is safe to show and to put on the wire. */
export function displayName(user: TelegramUser): string {
  return cleanName(user.firstName) || cleanName(user.username ?? '') || 'Player';
}

/** Control characters and the invisible direction-override marks, which can scramble a scoreboard. */
function isHidden(cp: number): boolean {
  return (
    cp < 0x20 ||
    (cp >= 0x7f && cp <= 0x9f) ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2066 && cp <= 0x2069)
  );
}

export function cleanName(raw: string): string {
  let s = '';
  for (const ch of raw) {
    const cp = ch.codePointAt(0)!;
    // line breaks and tabs become a space before whitespace is collapsed; everything else hidden is dropped
    if (cp === 0x09 || cp === 0x0a || cp === 0x0d) s += ' ';
    else if (!isHidden(cp)) s += ch;
  }
  s = s.replace(/\s+/g, ' ').trim();
  return [...s].slice(0, 16).join('');
}
