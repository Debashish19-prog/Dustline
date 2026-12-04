/** Runs the bot as its own process, talking to the game server over its internal API. */
import { envProblems, loadEnv } from '../env';
import { HttpBackend } from './backend';
import { createBot, startBot } from './bot';

const env = loadEnv();
if (!env.botToken) {
  console.error('BOT_TOKEN is not set. Get one from @BotFather and put it in .env.');
  process.exit(1);
}
if (!env.internalSecret) {
  console.error('INTERNAL_API_SECRET is not set. The bot process and the game server must share one.');
  process.exit(1);
}
for (const p of envProblems(env)) console.warn(`[bot] ${p}`);

const bot = createBot(
  env.botToken,
  new HttpBackend(env.gameServerUrl, env.internalSecret),
  env.miniAppShortName,
);
const stop = (): void => {
  void bot.stop().finally(() => process.exit(0));
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
await startBot(bot);
