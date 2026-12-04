import { describe, expect, it } from 'vitest';
import { MATCH, SCORE, levelFromXp, XP } from '../config/game';
import { Rng } from '../math/rng';
import {
  applyXp,
  assistsFor,
  checkMatchEnd,
  killPoints,
  outcomeFor,
  pickMvp,
  xpForMatch,
} from '../match/rules';
import {
  Team,
  balanceTeams,
  canJoinTeam,
  shuffleTeams,
  smallerTeam,
  teamCounts,
  type TeamMember,
} from '../match/teams';

const member = (id: number, team: Team, level = 1, isBot = false): TeamMember => ({ id, team, level, isBot });

describe('win and draw rules', () => {
  it('ends when a team reaches the score limit', () => {
    expect(checkMatchEnd(40, 33, 40, 1000)).toEqual({ over: true, winner: Team.Blue });
    expect(checkMatchEnd(12, 40, 40, 1000)).toEqual({ over: true, winner: Team.Red });
    expect(checkMatchEnd(39, 39, 40, 1000)).toEqual({ over: false, winner: null });
  });
  it('gives the win to the team ahead when time runs out', () => {
    expect(checkMatchEnd(21, 20, 40, 0)).toEqual({ over: true, winner: Team.Blue });
    expect(checkMatchEnd(5, 30, 40, 0)).toEqual({ over: true, winner: Team.Red });
  });
  it('is a draw when scores are level at time-out', () => {
    expect(checkMatchEnd(17, 17, 40, 0)).toEqual({ over: true, winner: null });
    expect(checkMatchEnd(0, 0, 40, 0)).toEqual({ over: true, winner: null });
  });
  it('uses the spec defaults', () => {
    expect(MATCH.scoreLimit).toBe(40);
    expect(MATCH.timeLimitSec).toBe(480);
    expect(MATCH.teamSize).toBe(4);
  });
});

describe('scoring', () => {
  it('awards 100 per kill and +25 for a headshot', () => {
    expect(killPoints(false)).toBe(100);
    expect(killPoints(true)).toBe(125);
    expect(SCORE.assist).toBe(50);
  });
  it('gives assists to others who dealt 30 or more', () => {
    const dmg = [45, 29, 30, 0, 100, 0, 0, 0];
    // killer is slot 4, victim slot 7
    expect(assistsFor(dmg, 4, 7)).toEqual([0, 2]);
    expect(assistsFor([0, 0, 0, 0, 100, 0, 0, 0], 4, 7)).toEqual([]);
  });
  it('never gives the victim an assist on their own death', () => {
    expect(assistsFor([0, 0, 0, 80, 100, 0, 0, 0], 4, 3)).toEqual([]);
  });
  it('picks the MVP by score, then kills, then fewer deaths', () => {
    expect(
      pickMvp([
        { id: 0, score: 900, kills: 9, deaths: 2 },
        { id: 1, score: 1200, kills: 8, deaths: 9 },
      ]),
    ).toBe(1);
    expect(
      pickMvp([
        { id: 0, score: 900, kills: 7, deaths: 2 },
        { id: 1, score: 900, kills: 8, deaths: 9 },
      ]),
    ).toBe(1);
    expect(
      pickMvp([
        { id: 3, score: 900, kills: 8, deaths: 2 },
        { id: 1, score: 900, kills: 8, deaths: 9 },
      ]),
    ).toBe(3);
    expect(pickMvp([])).toBe(-1);
  });
  it('turns score and result into XP and levels', () => {
    expect(xpForMatch(1000, 'win')).toBe(1000 + XP.winBonus);
    expect(xpForMatch(0, 'loss')).toBe(XP.lossBonus);
    expect(outcomeFor(Team.Red, Team.Red)).toBe('win');
    expect(outcomeFor(Team.Blue, Team.Red)).toBe('loss');
    expect(outcomeFor(Team.Blue, null)).toBe('draw');
    expect(levelFromXp(0).level).toBe(1);
    expect(levelFromXp(XP.base).level).toBe(2);
    expect(levelFromXp(XP.base - 1).level).toBe(1);
    const r = applyXp(XP.base - 10, 20);
    expect(r.levelBefore).toBe(1);
    expect(r.levelAfter).toBe(2);
    expect(r.progress).toBeGreaterThan(0);
  });
});

describe('team balancing', () => {
  it('places a newcomer on the smaller team', () => {
    expect(smallerTeam([])).toBe(Team.Blue);
    expect(smallerTeam([member(0, Team.Blue)])).toBe(Team.Red);
    expect(smallerTeam([member(0, Team.Blue), member(1, Team.Red), member(2, Team.Red)])).toBe(Team.Blue);
  });
  it('caps a team at four', () => {
    const full = [0, 1, 2, 3].map((i) => member(i, Team.Blue));
    expect(canJoinTeam(full, Team.Blue)).toBe(false);
    expect(canJoinTeam(full, Team.Red)).toBe(true);
  });
  it('shuffles into teams whose sizes differ by at most one', () => {
    for (let seed = 1; seed < 40; seed++) {
      for (const n of [2, 3, 5, 8]) {
        const ms = Array.from({ length: n }, (_, i) => member(i, Team.Blue));
        const out = shuffleTeams(ms, new Rng(seed));
        const counts = teamCounts(ms.map((m) => ({ team: out.get(m.id)! })));
        expect(Math.abs(counts[0] - counts[1])).toBeLessThanOrEqual(1);
        expect(counts[0] + counts[1]).toBe(n);
        expect(Math.max(...counts)).toBeLessThanOrEqual(MATCH.teamSize);
      }
    }
  });
  it('actually reshuffles', () => {
    const ms = Array.from({ length: 8 }, (_, i) => member(i, Team.Blue));
    const seen = new Set<string>();
    for (let seed = 1; seed < 30; seed++) {
      const out = shuffleTeams(ms, new Rng(seed));
      seen.add(ms.map((m) => out.get(m.id)).join(''));
    }
    expect(seen.size).toBeGreaterThan(5);
  });
  it('balances by level with even sizes', () => {
    const levels = [30, 22, 15, 12, 9, 7, 4, 1];
    const ms = levels.map((lv, i) => member(i, Team.Blue, lv));
    const out = balanceTeams(ms);
    const sum = [0, 0];
    const count = [0, 0];
    for (const m of ms) {
      sum[out.get(m.id)!]! += m.level;
      count[out.get(m.id)!]!++;
    }
    expect(count).toEqual([4, 4]);
    expect(Math.abs(sum[0]! - sum[1]!)).toBeLessThanOrEqual(6);
  });
  it('keeps odd lobbies within one player and spreads humans before bots', () => {
    const ms = [
      member(0, Team.Blue, 20),
      member(1, Team.Blue, 18),
      member(2, Team.Blue, 10, true),
      member(3, Team.Blue, 10, true),
      member(4, Team.Blue, 3),
    ];
    const out = balanceTeams(ms);
    const counts = teamCounts(ms.map((m) => ({ team: out.get(m.id)! })));
    expect(Math.abs(counts[0] - counts[1])).toBe(1);
    expect(out.get(0)).not.toBe(out.get(1));
  });
});
