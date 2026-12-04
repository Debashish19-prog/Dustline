/** Builds and starts the whole game server. Kept apart from index.ts so tests and tools can boot one. */
import { Server, matchMaker } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { ROOM_NAME, initPhysics } from '@dustline/shared';
import { initNav } from '@dustline/shared/bots';
import { Api, type Bot } from 'grammy';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { LocalBackend } from './bot/backend';
import { createBot, startBot } from './bot/bot';
import { openDatabase } from './db';
import type { Env } from './env';
import { mountApi } from './http/api';
import { MatchRoom } from './rooms/MatchRoom';
import { GameService } from './services/game';
import { nullNotifier, type Notifier } from './services/notifier';
import { RoomRegistry } from './services/registry';
import { Store } from './services/store';
import { TelegramNotifier } from './telegram/notifier';

export interface RunningServer {
  port: number;
  game: GameService;
  store: Store;
  registry: RoomRegistry;
  stop(): Promise<void>;
}

export interface StartOptions {
  /** Replaces the Telegram notifier. Used by tests to watch what would be posted. */
  notifier?: Notifier;
  /** Print the start-up lines. Default true. */
  log?: boolean;
}

export async function startServer(env: Env, options: StartOptions = {}): Promise<RunningServer> {
  const log = options.log ?? true;
  await Promise.all([initPhysics(), initNav()]);
  const database = openDatabase(env.databasePath);
  const store = new Store(database.db);
  const registry = new RoomRegistry();

  // outbound Telegram: the lobby message and the results card
  let telegram: TelegramNotifier | null = null;
  if (env.botToken && !options.notifier) {
    try {
      const api = new Api(env.botToken);
      const me = await api.getMe();
      if (!me.username) throw new Error('the bot has no username');
      telegram = new TelegramNotifier(api, me.username, env.miniAppShortName);
    } catch (e) {
      console.error(
        '[telegram] BOT_TOKEN was rejected or Telegram is unreachable. Chat messages are off until restart.',
        e,
      );
    }
  }

  const deps = {
    env,
    store,
    registry,
    notifier: options.notifier ?? telegram ?? nullNotifier,
    createKey: randomBytes(24).toString('hex'),
  };
  MatchRoom.deps = deps;
  const game = new GameService(deps, telegram);

  // clients may join a room by its code or come back to one; only this server creates rooms
  matchMaker.controller.exposedMethods = ['joinById', 'reconnect'];

  const transport = new WebSocketTransport({
    // a client that stops answering pings is treated as dropped after about six seconds
    pingInterval: 3000,
    pingMaxRetries: 2,
    maxPayload: 4096,
  });
  const server = new Server({
    transport,
    express: (app) => mountApi(app, env, game, store),
    greet: false,
    // the caller decides when the process ends
    gracefullyShutdown: false,
  });
  server.define(ROOM_NAME, MatchRoom);
  await server.listen(env.port);
  const address = transport.server?.address() as AddressInfo | null;
  const port = address?.port ?? env.port;

  if (log) {
    console.log(`[server] Dustline listening on :${port} (${env.nodeEnv})`);
    if (env.clientDist) console.log(`[server] serving the game from ${env.clientDist}`);
    else console.log('[server] no built client found: run "pnpm build", or use the Vite dev server');
    if (env.devAuth)
      console.warn('[server] DEV_AUTH is on: anyone can sign in as a test user with ?dev=1&user=<n>');
    if (!env.botToken)
      console.warn('[server] BOT_TOKEN is not set: Telegram sign-in and chat messages are off');
  }

  let bot: Bot | null = null;
  if (env.botToken && env.botInProcess && telegram) {
    bot = createBot(env.botToken, new LocalBackend(game), env.miniAppShortName);
    startBot(bot).catch((e: unknown) => console.error('[bot] could not start:', e));
  }

  let stopped = false;
  return {
    port,
    game,
    store,
    registry,
    async stop() {
      if (stopped) return;
      stopped = true;
      telegram?.dispose();
      await bot?.stop().catch(() => {});
      await server.gracefullyShutdown(false).catch(() => {});
      database.close();
    },
  };
}
