/** Players, match history, stats and the leaderboard. All of it is small, synchronous SQLite work. */
import { applyXp, levelFromXp, outcomeFor, xpForMatch, type Team, type XpChange } from '@dustline/shared';
import { desc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { matchPlayers, matches, players } from '../db/schema';

export interface PlayerProfile {
  id: string;
  name: string;
  username: string | null;
  xp: number;
  level: number;
  /** Progress through the current level, 0–1. */
  progress: number;
  matches: number;
  wins: number;
  losses: number;
  draws: number;
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
  score: number;
}

export interface LeaderRow {
  rank: number;
  id: string;
  name: string;
  level: number;
  xp: number;
  matches: number;
  wins: number;
  kills: number;
  deaths: number;
}

export interface MatchRecordPlayer {
  slot: number;
  /** Null for bots. */
  playerId: string | null;
  name: string;
  team: Team;
  kills: number;
  deaths: number;
  assists: number;
  score: number;
  headshots: number;
  isBot: boolean;
}

export interface MatchRecord {
  code: string;
  map: string;
  chatId: number | null;
  durationSec: number;
  scoreBlue: number;
  scoreRed: number;
  winner: Team | null;
  mvpName: string | null;
  players: MatchRecordPlayer[];
}

type PlayerRow = typeof players.$inferSelect;

function toProfile(r: PlayerRow): PlayerProfile {
  const lv = applyXp(r.xp, 0);
  return {
    id: r.id,
    name: r.name,
    username: r.username,
    xp: r.xp,
    level: lv.levelAfter,
    progress: lv.progress,
    matches: r.matches,
    wins: r.wins,
    losses: r.losses,
    draws: r.draws,
    kills: r.kills,
    deaths: r.deaths,
    assists: r.assists,
    headshots: r.headshots,
    score: r.score,
  };
}

export class Store {
  constructor(private readonly db: Db) {}

  /** Creates the player on first sight and keeps their name current. */
  touchPlayer(id: string, name: string, username?: string): PlayerProfile {
    const now = Date.now();
    this.db
      .insert(players)
      .values({ id, name, username: username ?? null, createdAt: now, lastSeenAt: now })
      .onConflictDoUpdate({ target: players.id, set: { name, username: username ?? null, lastSeenAt: now } })
      .run();
    return this.profile(id)!;
  }

  profile(id: string): PlayerProfile | null {
    const r = this.db.select().from(players).where(eq(players.id, id)).get();
    return r ? toProfile(r) : null;
  }

  /** Global rank by XP, 1-based. Null for someone who has never played. */
  rank(id: string): number | null {
    const me = this.db.select({ xp: players.xp }).from(players).where(eq(players.id, id)).get();
    if (!me) return null;
    const above = this.db
      .select({ n: sql<number>`count(*)` })
      .from(players)
      .where(sql`${players.xp} > ${me.xp}`)
      .get();
    return (above?.n ?? 0) + 1;
  }

  /**
   * Saves a finished match and pays out XP. Returns each human's XP change, keyed by slot.
   * One transaction, so a crash never leaves a match half recorded.
   */
  recordMatch(rec: MatchRecord): Map<number, XpChange> {
    const out = new Map<number, XpChange>();
    const now = Date.now();
    this.db.transaction((tx) => {
      const m = tx
        .insert(matches)
        .values({
          code: rec.code,
          map: rec.map,
          chatId: rec.chatId,
          endedAt: now,
          durationSec: rec.durationSec,
          scoreBlue: rec.scoreBlue,
          scoreRed: rec.scoreRed,
          winner: rec.winner,
          mvpName: rec.mvpName,
        })
        .returning({ id: matches.id })
        .get();
      for (const p of rec.players) {
        let gained = 0;
        if (p.playerId && !p.isBot) {
          const outcome = outcomeFor(p.team, rec.winner);
          gained = xpForMatch(p.score, outcome);
          const row = tx.select({ xp: players.xp }).from(players).where(eq(players.id, p.playerId)).get();
          const res = applyXp(row?.xp ?? 0, gained);
          tx.update(players)
            .set({
              xp: res.xp,
              matches: sql`${players.matches} + 1`,
              wins: sql`${players.wins} + ${outcome === 'win' ? 1 : 0}`,
              losses: sql`${players.losses} + ${outcome === 'loss' ? 1 : 0}`,
              draws: sql`${players.draws} + ${outcome === 'draw' ? 1 : 0}`,
              kills: sql`${players.kills} + ${p.kills}`,
              deaths: sql`${players.deaths} + ${p.deaths}`,
              assists: sql`${players.assists} + ${p.assists}`,
              headshots: sql`${players.headshots} + ${p.headshots}`,
              score: sql`${players.score} + ${p.score}`,
              lastSeenAt: now,
            })
            .where(eq(players.id, p.playerId))
            .run();
          out.set(p.slot, {
            gained,
            levelBefore: res.levelBefore,
            levelAfter: res.levelAfter,
            progress: res.progress,
          });
        }
        tx.insert(matchPlayers)
          .values({
            matchId: m.id,
            slot: p.slot,
            playerId: p.isBot ? null : p.playerId,
            name: p.name,
            team: p.team,
            kills: p.kills,
            deaths: p.deaths,
            assists: p.assists,
            score: p.score,
            headshots: p.headshots,
            isBot: p.isBot,
            xpGained: gained,
          })
          .run();
      }
    });
    return out;
  }

  /**
   * Top players by XP. With a chat id, only XP earned in matches opened from that chat counts, so a group
   * sees its own table; a chat with no matches yet falls back to the overall one.
   */
  leaderboard(limit = 10, chatId?: number | null): { scope: 'chat' | 'global'; rows: LeaderRow[] } {
    if (chatId !== undefined && chatId !== null) {
      const xpSum = sql<number>`sum(${matchPlayers.xpGained})`;
      const rows = this.db
        .select({
          id: players.id,
          name: players.name,
          totalXp: players.xp,
          xp: xpSum,
          matches: sql<number>`count(*)`,
          wins: sql<number>`sum(case when ${matches.winner} = ${matchPlayers.team} then 1 else 0 end)`,
          kills: sql<number>`sum(${matchPlayers.kills})`,
          deaths: sql<number>`sum(${matchPlayers.deaths})`,
        })
        .from(matchPlayers)
        .innerJoin(matches, eq(matches.id, matchPlayers.matchId))
        .innerJoin(players, eq(players.id, matchPlayers.playerId))
        .where(eq(matches.chatId, chatId))
        .groupBy(players.id)
        .orderBy(desc(xpSum), desc(sql`sum(${matchPlayers.kills})`))
        .limit(limit)
        .all();
      if (rows.length > 0) {
        return {
          scope: 'chat',
          rows: rows.map((r, i) => ({
            rank: i + 1,
            id: r.id,
            name: r.name,
            level: levelFromXp(r.totalXp).level,
            xp: r.xp,
            matches: r.matches,
            wins: r.wins,
            kills: r.kills,
            deaths: r.deaths,
          })),
        };
      }
    }
    const rows = this.db
      .select()
      .from(players)
      .where(sql`${players.matches} > 0`)
      .orderBy(desc(players.xp), desc(players.kills))
      .limit(limit)
      .all();
    return {
      scope: 'global',
      rows: rows.map((r, i) => ({
        rank: i + 1,
        id: r.id,
        name: r.name,
        level: levelFromXp(r.xp).level,
        xp: r.xp,
        matches: r.matches,
        wins: r.wins,
        kills: r.kills,
        deaths: r.deaths,
      })),
    };
  }

  matchCount(): number {
    return (
      this.db
        .select({ n: sql<number>`count(*)` })
        .from(matches)
        .get()?.n ?? 0
    );
  }
}
