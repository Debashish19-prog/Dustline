import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema>;

/**
 * Schema changes, oldest first. The database's `user_version` records how many have been applied, so
 * adding a step here upgrades an existing file on the next start. Never edit a step that has shipped.
 */
const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE players (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    username TEXT,
    xp INTEGER NOT NULL DEFAULT 0,
    matches INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    draws INTEGER NOT NULL DEFAULT 0,
    kills INTEGER NOT NULL DEFAULT 0,
    deaths INTEGER NOT NULL DEFAULT 0,
    assists INTEGER NOT NULL DEFAULT 0,
    headshots INTEGER NOT NULL DEFAULT 0,
    score INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  );
  CREATE INDEX players_xp_idx ON players (xp DESC);
  CREATE TABLE matches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL,
    map TEXT NOT NULL,
    chat_id INTEGER,
    ended_at INTEGER NOT NULL,
    duration_sec INTEGER NOT NULL,
    score_blue INTEGER NOT NULL,
    score_red INTEGER NOT NULL,
    winner INTEGER,
    mvp_name TEXT
  );
  CREATE INDEX matches_chat_idx ON matches (chat_id);
  CREATE INDEX matches_ended_idx ON matches (ended_at);
  CREATE TABLE match_players (
    match_id INTEGER NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
    slot INTEGER NOT NULL,
    player_id TEXT,
    name TEXT NOT NULL,
    team INTEGER NOT NULL,
    kills INTEGER NOT NULL,
    deaths INTEGER NOT NULL,
    assists INTEGER NOT NULL,
    score INTEGER NOT NULL,
    headshots INTEGER NOT NULL,
    is_bot INTEGER NOT NULL,
    xp_gained INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (match_id, slot)
  );
  CREATE INDEX match_players_player_idx ON match_players (player_id);
  `,
];

export interface OpenDb {
  db: Db;
  close(): void;
}

/** Opens (and if needed creates or upgrades) the database. `:memory:` gives a throwaway one for tests. */
export function openDatabase(path: string): OpenDb {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('foreign_keys = ON');
  const version = sqlite.pragma('user_version', { simple: true }) as number;
  for (let v = version; v < MIGRATIONS.length; v++) {
    sqlite.transaction(() => {
      sqlite.exec(MIGRATIONS[v]!);
      sqlite.pragma(`user_version = ${v + 1}`);
    })();
  }
  return { db: drizzle(sqlite, { schema }), close: () => sqlite.close() };
}

export { schema };
