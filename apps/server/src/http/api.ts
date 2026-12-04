/** The small HTTP API beside the game sockets, plus the built client when it is present. */
import { PROTOCOL_VERSION } from '@dustline/shared';
import express, { type Application, type NextFunction, type Request, type Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { extname, join, posix } from 'node:path';
import { authFailureText, authenticate, type Identity } from '../auth/identity';
import type { Env } from '../env';
import { GameService, ServiceError } from '../services/game';
import type { Store } from '../services/store';

/** `Authorization: tma <initData>` from Telegram, or `dev <n>` on a development server. */
function identify(env: Env, req: Request): Identity | null {
  const header = req.get('authorization') ?? '';
  const space = header.indexOf(' ');
  if (space < 0) return null;
  const scheme = header.slice(0, space).toLowerCase();
  const value = header.slice(space + 1).trim();
  const id =
    scheme === 'tma'
      ? authenticate(env, value, undefined)
      : scheme === 'dev'
        ? authenticate(env, undefined, Number(value))
        : 'missing';
  return typeof id === 'string' ? null : id;
}

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Preferred first. */
const ENCODINGS: readonly [token: string, ext: string][] = [
  ['br', '.br'],
  ['gzip', '.gz'],
];
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

/** URL paths of the compressed copies that `tools/compress-dist.ts` left in the built client. */
function precompressedFiles(dist: string): Set<string> {
  const out = new Set<string>();
  try {
    for (const entry of readdirSync(dist, { recursive: true, encoding: 'utf8' })) {
      if (entry.endsWith('.br') || entry.endsWith('.gz')) out.add(`/${entry.split('\\').join('/')}`);
    }
  } catch {
    // no readable build: nothing to add
  }
  return out;
}

type Handler = (req: Request, res: Response) => unknown;

/** Wraps a handler so a thrown error becomes a JSON reply instead of an unhandled rejection. */
function route(fn: Handler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve()
      .then(() => fn(req, res))
      .catch((e: unknown) => {
        if (e instanceof ServiceError) res.status(e.status).json({ error: e.message });
        else next(e);
      });
  };
}

export function mountApi(app: Application, env: Env, game: GameService, store: Store): void {
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  const json = express.json({ limit: '4kb' });

  app.get('/health', (_req, res) => {
    res.json(game.health());
  });

  /** What the client needs before it can sign in. Nothing here is secret. */
  app.get('/api/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      protocol: PROTOCOL_VERSION,
      bot: game.botUsername,
      app: env.miniAppShortName,
      devAuth: env.devAuth,
    });
  });

  const signedIn = (fn: (req: Request, res: Response, me: Identity) => unknown) =>
    route((req, res) => {
      const me = identify(env, req);
      if (!me) {
        res.status(401).json({ error: authFailureText('bad-signature') });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      return fn(req, res, me);
    });

  app.get(
    '/api/me',
    signedIn((_req, res, me) => {
      const profile = store.touchPlayer(me.id, me.name, me.username);
      res.json({ profile, rank: profile.matches > 0 ? store.rank(me.id) : null });
    }),
  );

  app.get(
    '/api/leaderboard',
    signedIn((_req, res, me) => {
      const board = game.leaderboard(null, 20);
      res.json({ rows: board.rows, me: store.rank(me.id) });
    }),
  );

  /** Opens a room from inside the game: Practice, or Play with friends without going through /play. */
  app.post(
    '/api/rooms',
    json,
    signedIn(async (req, res, me) => {
      const body: unknown = req.body;
      const practice =
        typeof body === 'object' && body !== null && (body as { practice?: unknown }).practice === true;
      const code = await game.createRoom(me.id, { practice, hostUserId: me.id });
      res.json({ code, link: game.link(code) });
    }),
  );

  // --- for the bot process, when it runs separately ---------------------------------------------------
  if (env.internalSecret) {
    const internal = (fn: Handler) =>
      route((req, res) => {
        if (!sameSecret(req.get('x-internal-secret') ?? '', env.internalSecret)) {
          res.status(403).json({ error: 'forbidden' });
          return;
        }
        return fn(req, res);
      });

    app.post(
      '/internal/rooms',
      json,
      internal(async (req, res) => {
        const b = req.body as { chatId?: unknown; hostUserId?: unknown };
        if (typeof b?.chatId !== 'number' || typeof b.hostUserId !== 'string') {
          res.status(400).json({ error: 'chatId and hostUserId are required' });
          return;
        }
        res.json(await game.openRoomForChat(b.chatId, b.hostUserId));
      }),
    );
    app.get(
      '/internal/stats/:userId',
      internal((req, res) => {
        res.json(game.stats(String(req.params.userId)));
      }),
    );
    app.get(
      '/internal/leaderboard',
      internal((req, res) => {
        const chat = Number(req.query.chatId);
        res.json(
          game.leaderboard(Number.isSafeInteger(chat) && req.query.chatId !== undefined ? chat : null),
        );
      }),
    );
  }

  // --- the game itself ----------------------------------------------------------------------------------
  if (env.clientDist) {
    const dist = env.clientDist;
    const packed = precompressedFiles(dist);
    if (packed.size > 0) {
      // the build leaves a .br and a .gz beside each script and style sheet: send those when the browser takes them
      app.use((req, _res, next) => {
        if (req.method === 'GET' || req.method === 'HEAD') {
          const accept = String(req.headers['accept-encoding'] ?? '');
          const path = posix.normalize(req.path);
          for (const [token, ext] of ENCODINGS) {
            if (accept.includes(token) && packed.has(path + ext)) {
              const q = req.url.indexOf('?');
              req.url = path + ext + (q < 0 ? '' : req.url.slice(q));
              break;
            }
          }
        }
        next();
      });
    }
    app.use(
      express.static(dist, {
        index: false,
        setHeaders(res, path) {
          const packedAs = path.endsWith('.br') ? 'br' : path.endsWith('.gz') ? 'gzip' : '';
          if (packedAs) {
            res.setHeader('Content-Encoding', packedAs);
            res.setHeader('Content-Type', CONTENT_TYPES[extname(path.slice(0, path.lastIndexOf('.')))] ?? 'application/octet-stream');
          }
          res.setHeader('Vary', 'Accept-Encoding');
          // Vite puts a content hash in every file under assets/, so those can be cached for good
          if (path.includes(`${join('/', 'assets')}/`))
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          else res.setHeader('Cache-Control', 'no-cache');
        },
      }),
    );
    app.get('/', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(join(dist, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[http]', err);
    if (!res.headersSent) res.status(500).json({ error: 'Something went wrong on the server.' });
  });
}
