import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** One row per person who has ever joined a room. Totals are kept here so the leaderboard is one query. */
export const players = sqliteTable('players', {
  /** Telegram user id, or `dev:<n>` for a mock user on a development server. */
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  username: text('username'),
  xp: integer('xp').notNull().default(0),
  matches: integer('matches').notNull().default(0),
  wins: integer('wins').notNull().default(0),
  losses: integer('losses').notNull().default(0),
  draws: integer('draws').notNull().default(0),
  kills: integer('kills').notNull().default(0),
  deaths: integer('deaths').notNull().default(0),
  assists: integer('assists').notNull().default(0),
  headshots: integer('headshots').notNull().default(0),
  score: integer('score').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  lastSeenAt: integer('last_seen_at').notNull(),
});

export const matches = sqliteTable(
  'matches',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    code: text('code').notNull(),
    map: text('map').notNull(),
    /** Telegram chat the room was opened from with /play, if any. */
    chatId: integer('chat_id'),
    endedAt: integer('ended_at').notNull(),
    durationSec: integer('duration_sec').notNull(),
    scoreBlue: integer('score_blue').notNull(),
    scoreRed: integer('score_red').notNull(),
    /** 0 blue, 1 red, null for a draw. */
    winner: integer('winner'),
    mvpName: text('mvp_name'),
  },
  (t) => [index('matches_chat_idx').on(t.chatId), index('matches_ended_idx').on(t.endedAt)],
);

export const matchPlayers = sqliteTable(
  'match_players',
  {
    matchId: integer('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    slot: integer('slot').notNull(),
    /** Null for bots. */
    playerId: text('player_id'),
    name: text('name').notNull(),
    team: integer('team').notNull(),
    kills: integer('kills').notNull(),
    deaths: integer('deaths').notNull(),
    assists: integer('assists').notNull(),
    score: integer('score').notNull(),
    headshots: integer('headshots').notNull(),
    isBot: integer('is_bot', { mode: 'boolean' }).notNull(),
    xpGained: integer('xp_gained').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.matchId, t.slot] }), index('match_players_player_idx').on(t.playerId)],
);
