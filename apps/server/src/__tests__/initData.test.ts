import { describe, expect, it } from 'vitest';
import { authenticate } from '../auth/identity';
import { cleanName, signInitData, validateInitData } from '../auth/initData';
import { loadEnv } from '../env';

const TOKEN = '123456:TEST-TOKEN-not-a-real-one';
const NOW = 1_800_000_000;
const user = JSON.stringify({ id: 4242424242, first_name: 'Ravi', username: 'ravi_k', language_code: 'en' });
const fields = (over: Record<string, string> = {}): Record<string, string> => ({
  query_id: 'AAH',
  user,
  auth_date: String(NOW - 60),
  start_param: 'KX7Q',
  chat_type: 'group',
  ...over,
});

describe('Telegram initData', () => {
  it('accepts data signed with our bot token', () => {
    const r = validateInitData(signInitData(fields(), TOKEN), TOKEN, NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.user).toEqual({
      id: '4242424242',
      firstName: 'Ravi',
      lastName: undefined,
      username: 'ravi_k',
      languageCode: 'en',
    });
    expect(r.startParam).toBe('KX7Q');
  });

  it('rejects data signed with another token', () => {
    expect(validateInitData(signInitData(fields(), 'other:token'), TOKEN, NOW)).toEqual({
      ok: false,
      reason: 'bad-signature',
    });
  });

  it('rejects any tampering', () => {
    const good = signInitData(fields(), TOKEN);
    const p = new URLSearchParams(good);
    p.set('user', JSON.stringify({ id: 1, first_name: 'Admin' }));
    expect(validateInitData(p.toString(), TOKEN, NOW)).toEqual({ ok: false, reason: 'bad-signature' });
    const q = new URLSearchParams(good);
    q.append('extra', '1');
    expect(validateInitData(q.toString(), TOKEN, NOW)).toEqual({ ok: false, reason: 'bad-signature' });
    const r = new URLSearchParams(good);
    r.set('auth_date', String(NOW));
    expect(validateInitData(r.toString(), TOKEN, NOW)).toEqual({ ok: false, reason: 'bad-signature' });
  });

  it('rejects data older than 24 hours, and data from the future', () => {
    const old = signInitData(fields({ auth_date: String(NOW - 24 * 3600 - 1) }), TOKEN);
    expect(validateInitData(old, TOKEN, NOW)).toEqual({ ok: false, reason: 'expired' });
    const edge = signInitData(fields({ auth_date: String(NOW - 24 * 3600 + 5) }), TOKEN);
    expect(validateInitData(edge, TOKEN, NOW).ok).toBe(true);
    const future = signInitData(fields({ auth_date: String(NOW + 3600) }), TOKEN);
    expect(validateInitData(future, TOKEN, NOW)).toEqual({ ok: false, reason: 'expired' });
  });

  it('rejects missing, malformed and userless data', () => {
    expect(validateInitData('', TOKEN, NOW)).toEqual({ ok: false, reason: 'missing' });
    expect(validateInitData(undefined, TOKEN, NOW)).toEqual({ ok: false, reason: 'missing' });
    expect(validateInitData('user=%7B%7D&auth_date=1', TOKEN, NOW)).toEqual({
      ok: false,
      reason: 'malformed',
    });
    expect(validateInitData('hash=zz', TOKEN, NOW)).toEqual({ ok: false, reason: 'malformed' });
    const noUser = signInitData({ auth_date: String(NOW) }, TOKEN);
    expect(validateInitData(noUser, TOKEN, NOW)).toEqual({ ok: false, reason: 'no-user' });
    expect(validateInitData(signInitData(fields(), TOKEN), '', NOW)).toEqual({
      ok: false,
      reason: 'missing',
    });
    expect(validateInitData('a'.repeat(9000), TOKEN, NOW)).toEqual({ ok: false, reason: 'malformed' });
  });

  it('cleans display names', () => {
    const rtlOverride = String.fromCodePoint(0x202e);
    const zeroWidth = String.fromCodePoint(0x200b);
    expect(cleanName(`  Ravi${rtlOverride}  Kumar${String.fromCodePoint(10)}`)).toBe('Ravi Kumar');
    expect(cleanName('x'.repeat(40))).toHaveLength(16);
    expect(cleanName(zeroWidth)).toBe('');
    expect(cleanName(`a${String.fromCodePoint(9)}b`)).toBe('a b');
  });
});

describe('sign-in', () => {
  const base = { BOT_TOKEN: TOKEN, PUBLIC_URL: 'https://example.test' };

  it('allows mock users only in development with DEV_AUTH=true', () => {
    const dev = loadEnv({ ...base, NODE_ENV: 'development', DEV_AUTH: 'true' });
    expect(dev.devAuth).toBe(true);
    expect(authenticate(dev, undefined, 3)).toMatchObject({ id: 'dev:3', dev: true });

    for (const e of [
      { ...base, NODE_ENV: 'production', DEV_AUTH: 'true' },
      { ...base, NODE_ENV: 'development' },
      { ...base, NODE_ENV: 'development', DEV_AUTH: '1' },
      { ...base, NODE_ENV: 'staging', DEV_AUTH: 'true' },
      { ...base, DEV_AUTH: 'true' },
      { ...base, NODE_ENV: 'test', DEV_AUTH: 'true' },
    ]) {
      const env = loadEnv(e);
      expect(env.devAuth).toBe(false);
      expect(authenticate(env, undefined, 3)).toBe('dev-disabled');
    }
  });

  it('needs something to sign in with', () => {
    const env = loadEnv({ ...base, NODE_ENV: 'production' });
    expect(authenticate(env, undefined, undefined)).toBe('missing');
    expect(authenticate(env, 'garbage', undefined)).toBe('malformed');
  });

  it('signs in a Telegram user', () => {
    const env = loadEnv({ ...base, NODE_ENV: 'production' });
    const initData = signInitData(fields({ auth_date: String(Math.floor(Date.now() / 1000)) }), TOKEN);
    expect(authenticate(env, initData, undefined)).toEqual({
      id: '4242424242',
      name: 'Ravi',
      username: 'ravi_k',
      dev: false,
    });
  });
});
