import { SCORE, XP, levelFromXp } from '../config/game';
import { Team } from './teams';

export interface MatchResult {
  over: boolean;
  /** Winning team; null with over = true means a draw. */
  winner: Team | null;
}

/**
 * Team Deathmatch end condition: first to the score limit wins; when the clock runs out the team ahead
 * wins and level scores are a draw.
 */
export function checkMatchEnd(
  scoreBlue: number,
  scoreRed: number,
  scoreLimit: number,
  ticksLeft: number,
): MatchResult {
  if (scoreBlue >= scoreLimit || scoreRed >= scoreLimit) {
    if (scoreBlue === scoreRed) return { over: true, winner: null };
    return { over: true, winner: scoreBlue > scoreRed ? Team.Blue : Team.Red };
  }
  if (ticksLeft <= 0) {
    if (scoreBlue === scoreRed) return { over: true, winner: null };
    return { over: true, winner: scoreBlue > scoreRed ? Team.Blue : Team.Red };
  }
  return { over: false, winner: null };
}

/** Points for a kill. */
export function killPoints(headshot: boolean): number {
  return SCORE.kill + (headshot ? SCORE.headshotBonus : 0);
}

/**
 * Who earns an assist: everyone other than the killer (and the victim) who dealt at least the assist
 * threshold to the victim during this life. `damage[i]` is the damage dealt by player slot i.
 */
export function assistsFor(damage: ArrayLike<number>, killer: number, victim: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < damage.length; i++) {
    if (i === killer || i === victim) continue;
    if (damage[i]! >= SCORE.assistMinDamage) out.push(i);
  }
  return out;
}

export interface MvpCandidate {
  id: number;
  score: number;
  kills: number;
  deaths: number;
}

/** Highest score wins; ties go to more kills, then fewer deaths, then the lower slot. */
export function pickMvp(rows: readonly MvpCandidate[]): number {
  let best: MvpCandidate | null = null;
  for (const r of rows) {
    if (
      !best ||
      r.score > best.score ||
      (r.score === best.score &&
        (r.kills > best.kills ||
          (r.kills === best.kills &&
            (r.deaths < best.deaths || (r.deaths === best.deaths && r.id < best.id)))))
    )
      best = r;
  }
  return best ? best.id : -1;
}

export type Outcome = 'win' | 'loss' | 'draw';

export function outcomeFor(team: Team, winner: Team | null): Outcome {
  if (winner === null) return 'draw';
  return winner === team ? 'win' : 'loss';
}

/** XP earned from one match: the match score plus a result bonus. */
export function xpForMatch(score: number, outcome: Outcome): number {
  const bonus = outcome === 'win' ? XP.winBonus : outcome === 'draw' ? XP.drawBonus : XP.lossBonus;
  return Math.max(0, Math.round(score)) + bonus;
}

export function applyXp(
  xpBefore: number,
  gained: number,
): { xp: number; levelBefore: number; levelAfter: number; progress: number } {
  const before = levelFromXp(xpBefore);
  const xp = xpBefore + gained;
  const after = levelFromXp(xp);
  return {
    xp,
    levelBefore: before.level,
    levelAfter: after.level,
    progress: after.need > 0 ? after.into / after.need : 0,
  };
}
