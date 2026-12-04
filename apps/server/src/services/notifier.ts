/** What the rooms tell Telegram about. The real implementation lives in telegram/; tests use the null one. */
import type { BotDifficulty, RoomPhase, RoomSettings, ScoreRow, Team } from '@dustline/shared';

export interface RosterEntry {
  name: string;
  team: Team;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  ready: boolean;
  host: boolean;
}

export interface RoomSummary {
  code: string;
  /** Telegram chat the room was opened from, or null. */
  chatId: number | null;
  phase: RoomPhase;
  settings: RoomSettings;
  hostName: string | null;
  roster: RosterEntry[];
  scoreBlue: number;
  scoreRed: number;
}

export interface MatchSummary {
  code: string;
  chatId: number | null;
  map: string;
  winner: Team | null;
  scoreBlue: number;
  scoreRed: number;
  durationSec: number;
  rows: ScoreRow[];
  /** Slot of the most valuable player, or -1. */
  mvp: number;
}

export interface Notifier {
  /** The roster, settings or phase of a room changed. Called often; implementations must throttle. */
  roomChanged(room: RoomSummary): void;
  matchEnded(match: MatchSummary): void;
  roomClosed(code: string): void;
}

export const nullNotifier: Notifier = {
  roomChanged() {},
  matchEnded() {},
  roomClosed() {},
};
