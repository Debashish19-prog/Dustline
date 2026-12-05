/**
 * The Telegram side, without Telegram: the bot's commands are fed updates the way Telegram would send
 * them and every call it makes to the Bot API is recorded; the notifier gets a recording stand-in for the
 * API; the results card is drawn for real and checked to be a picture.
 */
import { MAP_IDS, Team, type RoomSettings, type ScoreRow } from '@dustline/shared';
import type { Api } from 'grammy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameBackend } from '../bot/backend';
import { BOT_COMMANDS, createBot } from '../bot/bot';
import { ServiceError } from '../services/game';
import type { MatchSummary, RoomSummary, RosterEntry } from '../services/notifier';
import type { LeaderRow, PlayerProfile } from '../services/store';
import { renderResultCard } from '../telegram/card';
import { TelegramNotifier } from '../telegram/notifier';

const BOT = 'dustline_test_bot';
const APP = 'play';
const GROUP = { id: -100123, type: 'supergroup' as const, title: 'Friday squad' };
const ASHA = { id: 55, is_bot: false, first_name: 'Asha' };
const DM = { id: ASHA.id, type: 'private' as const, first_name: 'Asha' };

interface Button {
  text: string;
  url?: string;
  web_app?: unknown;
}
interface Sent {
  method: string;
  payload: Record<string, unknown>;
}
const buttons = (payload: Record<string, unknown>): Button[] =>
  ((payload.reply_markup as { inline_keyboard?: Button[][] } | undefined)?.inline_keyboard ?? []).flat();

const profile: PlayerProfile = {
  id: '55',
  name: 'Asha',
  username: null,
  xp: 4200,
  level: 5,
  progress: 0.4,
  matches: 12,
  wins: 7,
  losses: 4,
  draws: 1,
  kills: 140,
  deaths: 100,
  assists: 30,
  headshots: 22,
  score: 16000,
} as PlayerProfile;
const leader: LeaderRow = { rank: 1, id: '55', name: 'Asha', level: 5, xp: 4200, matches: 12, wins: 7, kills: 140, deaths: 100 };

function fakeBackend(): GameBackend & { opened: [number, string][]; boards: (number | null)[]; failWith: Error | null } {
  const b = {
    opened: [] as [number, string][],
    boards: [] as (number | null)[],
    failWith: null as Error | null,
    openRoom(chatId: number, hostUserId: string) {
      if (b.failWith) return Promise.reject(b.failWith);
      b.opened.push([chatId, hostUserId]);
      return Promise.resolve({ code: 'ABCD', link: `https://t.me/${BOT}/${APP}?startapp=ABCD`, reused: false });
    },
    stats() {
      return Promise.resolve({ profile, rank: 3 });
    },
    leaderboard(chatId: number | null) {
      b.boards.push(chatId);
      return Promise.resolve({ scope: chatId === null ? ('global' as const) : ('chat' as const), rows: [leader] });
    },
  };
  return b;
}

/** A bot that believes it is signed in, with every API call it makes recorded instead of sent. */
function testBot(backend: GameBackend): { say: (text: string, chat?: object, from?: object) => Promise<void>; sent: Sent[] } {
  const bot = createBot('123456:TEST-TOKEN', backend, APP);
  bot.botInfo = {
    id: 1,
    is_bot: true,
    first_name: 'Dustline',
    username: BOT,
    can_join_groups: true,
    can_read_all_group_messages: false,
    supports_inline_queries: false,
  } as typeof bot.botInfo;
  const sent: Sent[] = [];
  bot.api.config.use((_prev, method, payload) => {
    sent.push({ method, payload: payload as Record<string, unknown> });
    return Promise.resolve({ ok: true, result: { message_id: 900 + sent.length, date: 0, chat: GROUP } } as never);
  });
  let id = 1;
  const say = (text: string, chat: object = GROUP, from: object = ASHA): Promise<void> =>
    bot.handleUpdate({
      update_id: id++,
      message: {
        message_id: id,
        date: Math.floor(Date.now() / 1000),
        chat,
        from,
        text,
        entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0]!.length }],
      },
    } as never);
  return { say, sent };
}

describe('bot commands', () => {
  it('offers the four commands the brief asks for', () => {
    expect(BOT_COMMANDS.map((c) => c.command)).toEqual(['play', 'stats', 'leaderboard', 'help']);
  });

  it('/play opens a room for the chat with the sender as host, and leaves the lobby message to the server', async () => {
    const backend = fakeBackend();
    const { say, sent } = testBot(backend);
    await say('/play');
    expect(backend.opened).toEqual([[GROUP.id, '55']]);
    expect(sent).toEqual([]);
  });

  it('/play addressed to the bot by name works, as it is sent in groups with several bots', async () => {
    const backend = fakeBackend();
    const { say } = testBot(backend);
    await say(`/play@${BOT}`);
    expect(backend.opened).toHaveLength(1);
  });

  it('ignores a second /play in the same chat within the cooldown', async () => {
    const backend = fakeBackend();
    const { say } = testBot(backend);
    await say('/play');
    await say('/play');
    expect(backend.opened).toHaveLength(1);
  });

  it('tells the chat why when a room cannot be opened', async () => {
    const backend = fakeBackend();
    backend.failWith = new ServiceError(429, 'The server is full. Try again in a few minutes.');
    const { say, sent } = testBot(backend);
    await say('/play');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.method).toBe('sendMessage');
    expect(sent[0]!.payload.text).toBe('The server is full. Try again in a few minutes.');
  });

  it('does not leak an unexpected error into the chat', async () => {
    const backend = fakeBackend();
    backend.failWith = new Error('ECONNREFUSED 10.0.0.5:2567');
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { say, sent } = testBot(backend);
    await say('/play');
    quiet.mockRestore();
    expect(String(sent[0]!.payload.text)).not.toContain('ECONNREFUSED');
    expect(String(sent[0]!.payload.text)).toMatch(/try again/i);
  });

  it('/start answers with a button that is the direct Mini App link', async () => {
    const { say, sent } = testBot(fakeBackend());
    await say('/start', DM);
    const b = buttons(sent[0]!.payload);
    expect(b).toHaveLength(1);
    expect(b[0]!.url).toBe(`https://t.me/${BOT}/${APP}`);
    expect(b[0]!.web_app).toBeUndefined();
  });

  it('/stats answers with the sender\'s numbers', async () => {
    const { say, sent } = testBot(fakeBackend());
    await say('/stats');
    const text = String(sent[0]!.payload.text);
    expect(text).toContain('Asha');
    expect(text).toContain('140');
  });

  it('/leaderboard ranks the group in a group and everyone in a private chat', async () => {
    const backend = fakeBackend();
    const { say, sent } = testBot(backend);
    await say('/leaderboard');
    await say('/leaderboard', DM);
    expect(backend.boards).toEqual([GROUP.id, null]);
    expect(sent).toHaveLength(2);
    expect(String(sent[0]!.payload.text)).toContain('Asha');
  });

  it('/help answers in the chat it was asked in', async () => {
    const { say, sent } = testBot(fakeBackend());
    await say('/help');
    expect(sent[0]!.method).toBe('sendMessage');
    expect(sent[0]!.payload.chat_id).toBe(GROUP.id);
    expect(String(sent[0]!.payload.text)).toContain('/play');
  });
});

// --- what the game server posts -------------------------------------------------------------------------

const settings: RoomSettings = {
  map: MAP_IDS[0]!,
  scoreLimit: 40,
  timeLimitSec: 600,
  botDifficulty: 'normal',
  friendlyFire: false,
  fillBots: true,
};
const person = (name: string, team: Team, host = false): RosterEntry => ({ name, team, isBot: false, ready: false, host });
const room = (roster: RosterEntry[], over: Partial<RoomSummary> = {}): RoomSummary => ({
  code: 'ABCD',
  chatId: GROUP.id,
  phase: 'lobby',
  settings,
  hostName: 'Asha',
  roster,
  scoreBlue: 0,
  scoreRed: 0,
  ...over,
});

function fakeApi() {
  const api = {
    sendMessage: vi.fn((..._a: unknown[]) => Promise.resolve({ message_id: 77 })),
    editMessageText: vi.fn((..._a: unknown[]) => Promise.resolve(true)),
    deleteMessage: vi.fn((..._a: unknown[]) => Promise.resolve(true)),
    sendPhoto: vi.fn((..._a: unknown[]) => Promise.resolve({ message_id: 78 })),
  };
  return api;
}
const urlButtons = (opts: unknown): Button[] => buttons(opts as Record<string, unknown>);

const row = (id: number, name: string, team: Team, kills: number, deaths: number, isBot = false): ScoreRow => ({
  id,
  name,
  team,
  kills,
  deaths,
  assists: 2,
  score: kills * 100,
  headshots: 1,
  ping: 40,
  isBot,
  level: 3,
  connected: true,
});
const summary = (over: Partial<MatchSummary> = {}): MatchSummary => ({
  code: 'ABCD',
  chatId: GROUP.id,
  map: MAP_IDS[0]!,
  winner: Team.Blue,
  scoreBlue: 40,
  scoreRed: 31,
  durationSec: 412,
  rows: [
    row(0, 'Asha', Team.Blue, 14, 6),
    row(1, 'Bao', Team.Blue, 11, 8),
    row(2, 'Wren', Team.Blue, 9, 9, true),
    row(3, 'Indigo', Team.Blue, 6, 8, true),
    row(4, 'Chidi', Team.Red, 12, 10),
    row(5, 'Дмитрий', Team.Red, 9, 10),
    row(6, 'Ember', Team.Red, 6, 10, true),
    row(7, 'Pike', Team.Red, 4, 10, true),
  ],
  mvp: 0,
  ...over,
});

describe('lobby message', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is posted with both rosters and a URL button carrying the room code', async () => {
    const api = fakeApi();
    const n = new TelegramNotifier(api as unknown as Api, BOT, APP);
    await n.openLobby(room([person('Asha', Team.Blue, true), person('Chidi', Team.Red)]));
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    const [chatId, text, opts] = api.sendMessage.mock.calls[0]!;
    expect(chatId).toBe(GROUP.id);
    expect(text).toContain('Blue 1/4');
    expect(text).toContain('Red 1/4');
    expect(text).toContain('Asha');
    // groups cannot use web_app buttons: it has to be a plain link to the Mini App
    const b = urlButtons(opts);
    expect(b).toHaveLength(1);
    expect(b[0]!.url).toBe(`https://t.me/${BOT}/${APP}?startapp=ABCD`);
    expect(b[0]!.web_app).toBeUndefined();
    n.dispose();
  });

  it('is not posted for a room that did not come from a chat', async () => {
    const api = fakeApi();
    const n = new TelegramNotifier(api as unknown as Api, BOT, APP);
    await n.openLobby(room([person('Asha', Team.Blue, true)], { chatId: null }));
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it('is edited once for a burst of changes, with the newest roster', async () => {
    const api = fakeApi();
    const n = new TelegramNotifier(api as unknown as Api, BOT, APP);
    const roster = [person('Asha', Team.Blue, true)];
    await n.openLobby(room(roster));
    for (const name of ['Bao', 'Chidi', 'Dara', 'Eli']) {
      roster.push(person(name, roster.length % 2 ? Team.Red : Team.Blue));
      n.roomChanged(room([...roster]));
    }
    expect(api.editMessageText).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2600);
    expect(api.editMessageText).toHaveBeenCalledTimes(1);
    const [chatId, messageId, text] = api.editMessageText.mock.calls[0]!;
    expect([chatId, messageId]).toEqual([GROUP.id, 77]);
    expect(text).toContain('Blue 3/4');
    expect(text).toContain('Red 2/4');
    expect(text).toContain('Eli');

    // and never more often than Telegram allows
    roster.push(person('Finn', Team.Red));
    n.roomChanged(room([...roster]));
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.editMessageText).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.editMessageText).toHaveBeenCalledTimes(2);
    n.dispose();
  });

  it('is left alone when nothing a reader can see has changed', async () => {
    const api = fakeApi();
    const n = new TelegramNotifier(api as unknown as Api, BOT, APP);
    const roster = [person('Asha', Team.Blue, true)];
    await n.openLobby(room(roster));
    n.roomChanged(room(roster));
    await vi.advanceTimersByTimeAsync(3000);
    expect(api.editMessageText).not.toHaveBeenCalled();
    n.dispose();
  });

  it('says so when the room closes', async () => {
    const api = fakeApi();
    const n = new TelegramNotifier(api as unknown as Api, BOT, APP);
    await n.openLobby(room([person('Asha', Team.Blue, true)]));
    n.roomClosed('ABCD');
    expect(api.editMessageText).toHaveBeenCalledTimes(1);
    expect(api.editMessageText.mock.calls[0]![2]).toContain('closed');
    // a closed room is forgotten: later changes edit nothing
    n.roomChanged(room([person('Asha', Team.Blue, true), person('Bao', Team.Red)]));
    await vi.advanceTimersByTimeAsync(3000);
    expect(api.editMessageText).toHaveBeenCalledTimes(1);
  });
});

describe('results', () => {
  it('the card is a PNG picture of a sensible size', () => {
    const png = renderResultCard(summary());
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    expect(width).toBeGreaterThanOrEqual(800);
    expect(height).toBeGreaterThanOrEqual(400);
    // Telegram refuses photos above 10 MB and shrinks very large ones
    expect(png.length).toBeLessThan(2_000_000);
    expect(width + height).toBeLessThanOrEqual(10_000);
  });

  it('the card is drawn for a draw, for odd names and for a short roster too', () => {
    const odd = summary({
      winner: null,
      scoreBlue: 22,
      scoreRed: 22,
      mvp: -1,
      rows: [row(0, '<b>&amp;</b>', Team.Blue, 1, 0), row(4, 'مريم', Team.Red, 0, 1), row(5, 'W'.repeat(16), Team.Red, 0, 0)],
    });
    expect(renderResultCard(odd).length).toBeGreaterThan(1000);
  });

  it('is posted to the chat as a photo with the winner in the caption and a Rematch link', async () => {
    const api = fakeApi();
    const n = new TelegramNotifier(api as unknown as Api, BOT, APP);
    n.matchEnded(summary());
    await vi.waitFor(() => expect(api.sendPhoto).toHaveBeenCalledTimes(1));
    const [chatId, , opts] = api.sendPhoto.mock.calls[0]!;
    expect(chatId).toBe(GROUP.id);
    expect(String((opts as { caption: string }).caption)).toContain('Blue wins');
    const b = urlButtons(opts);
    expect(b[0]!.text).toBe('Rematch');
    expect(b[0]!.url).toBe(`https://t.me/${BOT}/${APP}?startapp=ABCD`);
  });

  it('falls back to a text message when the photo cannot be sent', async () => {
    const api = fakeApi();
    api.sendPhoto.mockRejectedValueOnce(new Error('photo too large'));
    const logged: string[] = [];
    const n = new TelegramNotifier(api as unknown as Api, BOT, APP, (m) => logged.push(m));
    n.matchEnded(summary());
    await vi.waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(String(api.sendMessage.mock.calls[0]![1])).toContain('Asha');
    expect(logged).toHaveLength(1);
  });

  it('posts nothing for a match that did not come from a chat', async () => {
    const api = fakeApi();
    const n = new TelegramNotifier(api as unknown as Api, BOT, APP);
    n.matchEnded(summary({ chatId: null }));
    await new Promise((r) => setTimeout(r, 20));
    expect(api.sendPhoto).not.toHaveBeenCalled();
    expect(api.sendMessage).not.toHaveBeenCalled();
  });
});
