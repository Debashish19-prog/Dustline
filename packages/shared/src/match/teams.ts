import { MATCH } from '../config/game';
import type { Rng } from '../math/rng';

export enum Team {
  Blue = 0,
  Red = 1,
}

export const TEAM_NAMES = ['Blue', 'Red'] as const;
export const otherTeam = (t: Team): Team => (t === Team.Blue ? Team.Red : Team.Blue);

export interface TeamMember {
  id: number;
  team: Team;
  level: number;
  isBot: boolean;
}

export function teamCounts(members: readonly Pick<TeamMember, 'team'>[]): [number, number] {
  let blue = 0;
  let red = 0;
  for (const m of members) {
    if (m.team === Team.Blue) blue++;
    else red++;
  }
  return [blue, red];
}

export function canJoinTeam(members: readonly Pick<TeamMember, 'team'>[], team: Team): boolean {
  return teamCounts(members)[team] < MATCH.teamSize;
}

/** The team a newcomer should be placed on: the smaller one, and Blue when they are level. */
export function smallerTeam(members: readonly Pick<TeamMember, 'team'>[]): Team {
  const [blue, red] = teamCounts(members);
  return red < blue ? Team.Red : Team.Blue;
}

/** Random teams, as even in size as possible. Returns id → team. */
export function shuffleTeams(members: readonly TeamMember[], rng: Rng): Map<number, Team> {
  const ids = rng.shuffle(members.map((m) => m.id));
  const out = new Map<number, Team>();
  const first = rng.next() < 0.5 ? Team.Blue : Team.Red;
  ids.forEach((id, i) => out.set(id, i % 2 === 0 ? first : otherTeam(first)));
  return out;
}

/**
 * Teams balanced by level: strongest first, each player going to whichever side is weaker so far.
 * Sizes never differ by more than one. Bots count at half their stated level so humans are spread first.
 */
export function balanceTeams(members: readonly TeamMember[]): Map<number, Team> {
  const sorted = [...members].sort((a, b) => weight(b) - weight(a) || a.id - b.id);
  const out = new Map<number, Team>();
  const total = [0, 0];
  const count = [0, 0];
  const cap = Math.ceil(members.length / 2);
  for (const m of sorted) {
    let team: Team;
    if (count[Team.Blue]! >= cap) team = Team.Red;
    else if (count[Team.Red]! >= cap) team = Team.Blue;
    else if (total[Team.Blue]! !== total[Team.Red]!)
      team = total[Team.Blue]! < total[Team.Red]! ? Team.Blue : Team.Red;
    else team = count[Team.Blue]! <= count[Team.Red]! ? Team.Blue : Team.Red;
    out.set(m.id, team);
    total[team]! += weight(m);
    count[team]!++;
  }
  return out;
}

function weight(m: TeamMember): number {
  return m.isBot ? m.level * 0.5 : m.level;
}
