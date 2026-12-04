/** Everything the server reads from the environment, parsed once. */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Env {
  nodeEnv: 'development' | 'production' | 'test';
  port: number;
  /** Empty when no bot is configured. */
  botToken: string;
  /** Public https address the Mini App is served from, without a trailing slash. */
  publicUrl: string;
  /** Short name of the Mini App registered with BotFather (the last part of t.me/<bot>/<app>). */
  miniAppShortName: string;
  databasePath: string;
  /** Mock sign-in with ?dev=1&user=<n>. Only ever true in development. */
  devAuth: boolean;
  /** Shared secret between the bot process and the game server. Empty disables the internal API. */
  internalSecret: string;
  /** Where the bot process reaches the game server. */
  gameServerUrl: string;
  /** Run the Telegram bot inside the game server process. */
  botInProcess: boolean;
  /** Built client to serve, if present. */
  clientDist: string | null;
}

const here = dirname(fileURLToPath(import.meta.url));

function findClientDist(): string | null {
  for (const rel of ['../../client/dist', '../../../apps/client/dist', '../client']) {
    const p = resolve(here, rel);
    if (existsSync(resolve(p, 'index.html'))) return p;
  }
  return null;
}

export function loadEnv(src: NodeJS.ProcessEnv = process.env): Env {
  // anything that is not explicitly development or test is treated as production: the safe side
  const nodeEnv =
    src.NODE_ENV === 'development' ? 'development' : src.NODE_ENV === 'test' ? 'test' : 'production';
  const port = Number(src.PORT ?? 2567);
  return {
    nodeEnv,
    // 0 asks the system for any free port, which the tests use
    port: Number.isInteger(port) && port >= 0 ? port : 2567,
    botToken: (src.BOT_TOKEN ?? '').trim(),
    publicUrl: (src.PUBLIC_URL ?? '').trim().replace(/\/+$/, ''),
    miniAppShortName: (src.MINI_APP_SHORT_NAME ?? 'play').trim(),
    databasePath: (src.DATABASE_PATH ?? './data/dustline.sqlite').trim(),
    // both switches are needed, so a stray DEV_AUTH=true can never open a production server
    devAuth: src.NODE_ENV === 'development' && src.DEV_AUTH === 'true',
    internalSecret: (src.INTERNAL_API_SECRET ?? '').trim(),
    gameServerUrl: (src.GAME_SERVER_URL ?? `http://127.0.0.1:${port}`).trim().replace(/\/+$/, ''),
    botInProcess: src.BOT_IN_PROCESS !== 'false',
    clientDist: findClientDist(),
  };
}

/** Problems that should stop the server from starting. */
export function envProblems(env: Env): string[] {
  const out: string[] = [];
  if (!env.botToken && !env.devAuth) {
    out.push(
      'BOT_TOKEN is not set, so nobody could sign in. Set BOT_TOKEN, or for local testing set NODE_ENV=development and DEV_AUTH=true.',
    );
  }
  if (env.nodeEnv === 'production' && env.botToken && !env.publicUrl) {
    out.push('PUBLIC_URL is not set. It must be the https address the Mini App is served from.');
  }
  return out;
}
