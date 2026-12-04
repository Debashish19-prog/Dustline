import { Team, levelFromXp, xpForMatch } from '@dustline/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../db';
import { Store, type MatchRecord } from '../services/store';

let store: Store;
beforeEach(() => {
  store = new Store(openDatabase(':memory:').db);
});

const record = (over: Partial<MatchRecord> = {}): MatchRecord => ({
  code: 'KX7Q',
  map: 'dust-yard',
  chatId: -1001,
  durationSec: 300,
  scoreBlue: 40,
  scoreRed: 31,
  winner: Team.Blue,
  mvpName: 'Ravi',
  players: [
    {
      slot: 0,
      playerId: '1',
      name: 'Ravi',
      team: Team.Blue,
      kills: 18,
      deaths: 9,
      assists: 4,
      score: 2050,
      headshots: 2,
      isBot: false,
    },
    {
      slot: 1,
      playerId: '2',
      name: 'Kabir',
      team: Team.Red,
      kills: 12,
      deaths: 11,
      assists: 2,
      score: 1300,
      headshots: 0,
      isBot: false,
    },
    {
      slot: 2,
      playerId: null,
      name: 'Bot Vex',
      team: Team.Red,
      kills: 7,
      deaths: 14,
      assists: 0,
      score: 700,
      headshots: 0,
      isBot: true,
    },
  ],
  ...over,
});

describe('Store', () => {
  it('creates a player once and keeps the name current', () => {
    const a = store.touchPlayer('1', 'Ravi', 'ravi_k');
    expect(a).toMatchObject({ id: '1', name: 'Ravi', xp: 0, level: 1, matches: 0 });
    const b = store.touchPlayer('1', 'Ravi K');
    expect(b.name).toBe('Ravi K');
    expect(b.username).toBeNull();
    expect(store.profile('nobody')).toBeNull();
  });

  it('records a match, pays XP and updates totals', () => {
    store.touchPlayer('1', 'Ravi');
    store.touchPlayer('2', 'Kabir');
    const xp = store.recordMatch(record());
    expect([...xp.keys()].sort()).toEqual([0, 1]); // bots earn nothing
    const win = xpForMatch(2050, 'win');
    const loss = xpForMatch(1300, 'loss');
    expect(xp.get(0)!.gained).toBe(win);
    expect(xp.get(1)!.gained).toBe(loss);
    expect(win).toBeGreaterThan(loss);

    const ravi = store.profile('1')!;
    expect(ravi).toMatchObject({
      xp: win,
      matches: 1,
      wins: 1,
      losses: 0,
      kills: 18,
      deaths: 9,
      assists: 4,
      headshots: 2,
      score: 2050,
    });
    expect(ravi.level).toBe(levelFromXp(win).level);
    expect(xp.get(0)!.levelAfter).toBe(ravi.level);
    const kabir = store.profile('2')!;
    expect(kabir).toMatchObject({ matches: 1, wins: 0, losses: 1, kills: 12 });
    expect(store.matchCount()).toBe(1);
  });

  it('counts a draw as a draw for both sides', () => {
    store.touchPlayer('1', 'Ravi');
    store.touchPlayer('2', 'Kabir');
    store.recordMatch(record({ winner: null, scoreBlue: 20, scoreRed: 20 }));
    expect(store.profile('1')).toMatchObject({ draws: 1, wins: 0, losses: 0 });
    expect(store.profile('2')).toMatchObject({ draws: 1, wins: 0, losses: 0 });
  });

  it('ranks the leaderboard by XP, per chat and overall', () => {
    store.touchPlayer('1', 'Ravi');
    store.touchPlayer('2', 'Kabir');
    store.touchPlayer('3', 'Zoya');
    store.recordMatch(record());
    store.recordMatch(record());
    // a match in another chat where Kabir does far better
    store.recordMatch(
      record({
        chatId: -2002,
        winner: Team.Red,
        players: [
          {
            slot: 0,
            playerId: '3',
            name: 'Zoya',
            team: Team.Blue,
            kills: 3,
            deaths: 9,
            assists: 0,
            score: 300,
            headshots: 0,
            isBot: false,
          },
          {
            slot: 1,
            playerId: '2',
            name: 'Kabir',
            team: Team.Red,
            kills: 40,
            deaths: 2,
            assists: 0,
            score: 9000,
            headshots: 9,
            isBot: false,
          },
        ],
      }),
    );

    const first = store.leaderboard(10, -1001);
    expect(first.scope).toBe('chat');
    expect(first.rows.map((r) => r.name)).toEqual(['Ravi', 'Kabir']);
    expect(first.rows[0]).toMatchObject({ rank: 1, matches: 2, wins: 2, kills: 36, deaths: 18 });

    const second = store.leaderboard(10, -2002);
    expect(second.rows.map((r) => r.name)).toEqual(['Kabir', 'Zoya']);

    const all = store.leaderboard(10);
    expect(all.scope).toBe('global');
    expect(all.rows.map((r) => r.name)).toEqual(['Kabir', 'Ravi', 'Zoya']);
    expect(store.rank('2')).toBe(1);
    expect(store.rank('1')).toBe(2);
    expect(store.rank('nobody')).toBeNull();

    // a chat that has never hosted a match sees the overall table
    expect(store.leaderboard(10, -9).scope).toBe('global');
    expect(store.leaderboard(1).rows).toHaveLength(1);
  });
});
