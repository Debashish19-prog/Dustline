/** Every message the bot writes, as pure functions so they can be tested without Telegram. */
import { MAP_NAMES, MATCH, Team, type ScoreRow } from '@dustline/shared';
import type { MatchSummary, RoomSummary, RosterEntry } from '../services/notifier';
import type { LeaderRow, PlayerProfile } from '../services/store';

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The direct Mini App link. Works as a URL button in groups, where web_app buttons do not. */
export function joinLink(botUsername: string, appShortName: string, code?: string): string {
  const base = `https://t.me/${botUsername}/${appShortName}`;
  return code ? `${base}?startapp=${code}` : base;
}

function rosterLine(list: RosterEntry[]): string {
  if (list.length === 0) return '<i>empty</i>';
  return list
    .map((p) => {
      if (p.isBot) return `🤖 ${escapeHtml(p.name)}`;
      return `${escapeHtml(p.name)}${p.host ? ' 👑' : ''}`;
    })
    .join(', ');
}

export function lobbyText(room: RoomSummary): string {
  const blue = room.roster.filter((p) => p.team === Team.Blue);
  const red = room.roster.filter((p) => p.team === Team.Red);
  const map = MAP_NAMES[room.settings.map] ?? room.settings.map;
  const status =
    room.phase === 'lobby'
      ? 'Waiting in the lobby. Tap <b>Join match</b> and pick a team.'
      : room.phase === 'ended'
        ? `Match over: Blue ${room.scoreBlue} : ${room.scoreRed} Red. Tap <b>Join match</b> for the rematch.`
        : 'Match in progress. Tap <b>Join match</b> to jump in.';
  return [
    `<b>DUSTLINE</b>  ·  Room <code>${room.code}</code>`,
    `${escapeHtml(map)}  ·  Team Deathmatch  ·  ${room.settings.scoreLimit} kills or ${clock(room.settings.timeLimitSec)}`,
    '',
    `🔵 <b>Blue ${blue.length}/${MATCH.teamSize}</b>`,
    rosterLine(blue),
    `🔴 <b>Red ${red.length}/${MATCH.teamSize}</b>`,
    rosterLine(red),
    '',
    status,
  ].join('\n');
}

export function closedLobbyText(code: string): string {
  return `<b>DUSTLINE</b>  ·  Room <code>${code}</code>\n\nThis lobby has closed. Send /play to open a new one.`;
}

export function resultCaption(m: MatchSummary): string {
  const mvp = m.rows.find((r) => r.id === m.mvp);
  const head = m.winner === null ? 'Draw' : m.winner === Team.Blue ? '🔵 Blue wins' : '🔴 Red wins';
  const lines = [
    `<b>${head}</b>  ·  ${m.scoreBlue} : ${m.scoreRed}  ·  ${escapeHtml(MAP_NAMES[m.map] ?? m.map)}  ·  ${clock(m.durationSec)}`,
  ];
  if (mvp) lines.push(`MVP: <b>${escapeHtml(mvp.name)}</b> (${mvp.kills}/${mvp.deaths})`);
  return lines.join('\n');
}

/** The same result as text, for when the image cannot be made or sent. */
export function resultText(m: MatchSummary): string {
  const side = (team: Team): string =>
    m.rows
      .filter((r) => r.team === team)
      .sort(byScore)
      .map((r) => `${r.isBot ? '🤖 ' : ''}${escapeHtml(r.name)}  ${r.kills}/${r.deaths}`)
      .join('\n') || '<i>nobody</i>';
  return [resultCaption(m), '', '🔵 <b>Blue</b>', side(Team.Blue), '', '🔴 <b>Red</b>', side(Team.Red)].join(
    '\n',
  );
}

export const byScore = (a: ScoreRow, b: ScoreRow): number =>
  b.score - a.score || b.kills - a.kills || a.deaths - b.deaths || a.id - b.id;

export function statsText(p: PlayerProfile | null, rank: number | null): string {
  if (!p || p.matches === 0) {
    return 'No matches yet. Send /play in a group to start one, or open the game and try Practice.';
  }
  const kd = p.deaths > 0 ? (p.kills / p.deaths).toFixed(2) : p.kills.toFixed(2);
  const winRate = Math.round((p.wins / p.matches) * 100);
  return [
    `<b>${escapeHtml(p.name)}</b>  ·  Level ${p.level}${rank ? `  ·  Rank #${rank}` : ''}`,
    '',
    `Matches: <b>${p.matches}</b>  (${p.wins} won, ${p.losses} lost, ${p.draws} drawn, ${winRate}% wins)`,
    `Kills: <b>${p.kills}</b>   Deaths: <b>${p.deaths}</b>   Assists: <b>${p.assists}</b>`,
    `K/D: <b>${kd}</b>   Headshots: <b>${p.headshots}</b>`,
    `XP: <b>${p.xp}</b>  (${Math.round(p.progress * 100)}% to level ${p.level + 1})`,
  ].join('\n');
}

export function leaderboardText(scope: 'chat' | 'global', rows: LeaderRow[]): string {
  if (rows.length === 0) return 'Nobody has finished a match yet. Send /play to start one.';
  const medals = ['🥇', '🥈', '🥉'];
  const title = scope === 'chat' ? '<b>Leaderboard</b>  ·  this chat' : '<b>Leaderboard</b>  ·  all players';
  const lines = rows.map((r) => {
    const kd = r.deaths > 0 ? (r.kills / r.deaths).toFixed(2) : r.kills.toFixed(2);
    const place = medals[r.rank - 1] ?? `${r.rank}.`;
    return `${place} <b>${escapeHtml(r.name)}</b>  Lv ${r.level}  ·  ${r.xp} XP  ·  ${r.wins}W/${r.matches}  ·  K/D ${kd}`;
  });
  return [title, '', ...lines].join('\n');
}

export function helpText(): string {
  return [
    '<b>DUSTLINE</b> is a 4v4 team deathmatch you play right here in Telegram.',
    '',
    '/play  open a lobby in this chat. Everyone taps <b>Join match</b>, picks Blue or Red, and the host starts.',
    '/stats  your level, wins and K/D.',
    '/leaderboard  the top players in this chat.',
    '/help  this message.',
    '',
    'First team to the kill limit wins, or the team ahead when time runs out. Bots fill any empty places.',
    'Hold the phone sideways. On a computer: WASD to move, mouse to aim, R to reload, G for a grenade.',
  ].join('\n');
}

export function welcomeText(): string {
  return [
    '<b>Welcome to DUSTLINE.</b>',
    '',
    'Add me to a group and send /play to open a lobby for your friends, or tap the button below to practise against bots.',
  ].join('\n');
}
