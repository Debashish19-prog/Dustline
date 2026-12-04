/** The Telegram bot: /play, /stats, /leaderboard and /help. It only receives; the game server posts. */
import { Bot, GrammyError, HttpError, InlineKeyboard, type Context } from 'grammy';
import { ServiceError } from '../services/game';
import { helpText, joinLink, leaderboardText, statsText, welcomeText } from '../telegram/text';
import { BackendError, type GameBackend } from './backend';

/** One /play per chat every few seconds is plenty, and keeps a held-down command from spamming the chat. */
const PLAY_COOLDOWN_MS = 5000;

export const BOT_COMMANDS = [
  { command: 'play', description: 'Open a 4v4 lobby in this chat' },
  { command: 'stats', description: 'Your level, wins and K/D' },
  { command: 'leaderboard', description: 'Top players in this chat' },
  { command: 'help', description: 'How to play' },
];

export function createBot(token: string, backend: GameBackend, appShortName: string): Bot {
  const bot = new Bot(token);
  const lastPlay = new Map<number, number>();
  const html = { parse_mode: 'HTML' as const, link_preview_options: { is_disabled: true } };
  const appLink = (ctx: Context, code?: string): string =>
    joinLink(ctx.me.username ?? '', appShortName, code);

  bot.command('start', async (ctx) => {
    await ctx.reply(welcomeText(), {
      ...html,
      reply_markup: new InlineKeyboard().url('Open Dustline', appLink(ctx)),
    });
  });

  bot.command('help', async (ctx) => {
    await ctx.reply(helpText(), html);
  });

  bot.command('play', async (ctx) => {
    if (!ctx.from || ctx.from.is_bot) return;
    const chatId = ctx.chat.id;
    const now = Date.now();
    if (now - (lastPlay.get(chatId) ?? 0) < PLAY_COOLDOWN_MS) return;
    lastPlay.set(chatId, now);
    if (lastPlay.size > 2000) lastPlay.clear();
    try {
      // the game server posts the lobby message itself and keeps it up to date
      await backend.openRoom(chatId, String(ctx.from.id));
    } catch (e) {
      const text =
        e instanceof ServiceError || e instanceof BackendError
          ? e.message
          : 'The game server is not answering right now. Try again in a minute.';
      if (!(e instanceof ServiceError) && !(e instanceof BackendError))
        console.error('[bot] /play failed:', e);
      await ctx.reply(text);
    }
  });

  bot.command('stats', async (ctx) => {
    if (!ctx.from) return;
    try {
      const { profile, rank } = await backend.stats(String(ctx.from.id));
      await ctx.reply(statsText(profile, rank), html);
    } catch (e) {
      console.error('[bot] /stats failed:', e);
      await ctx.reply('Stats are not available right now. Try again in a minute.');
    }
  });

  bot.command('leaderboard', async (ctx) => {
    try {
      const inGroup = ctx.chat.type !== 'private';
      const board = await backend.leaderboard(inGroup ? ctx.chat.id : null);
      await ctx.reply(leaderboardText(board.scope, board.rows), html);
    } catch (e) {
      console.error('[bot] /leaderboard failed:', e);
      await ctx.reply('The leaderboard is not available right now. Try again in a minute.');
    }
  });

  bot.catch((err) => {
    const e = err.error;
    if (e instanceof GrammyError) console.error(`[bot] Telegram refused a request: ${e.description}`);
    else if (e instanceof HttpError) console.error(`[bot] could not reach Telegram: ${e.message}`);
    else console.error('[bot] handler failed:', e);
  });

  return bot;
}

/** Starts long polling. Resolves once the bot is running; polling continues in the background. */
export async function startBot(bot: Bot): Promise<void> {
  await bot.init();
  await bot.api
    .setMyCommands(BOT_COMMANDS)
    .catch((e: unknown) => console.warn('[bot] could not set the command list:', e));
  void bot.start({
    drop_pending_updates: true,
    allowed_updates: ['message'],
    onStart: (me) => console.log(`[bot] @${me.username} is listening`),
  });
}
