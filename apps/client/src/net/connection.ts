/** One joined room: the socket, the typed messages on it, and what happens when the connection drops. */
import { Client, type Room } from '@colyseus/sdk';
import {
  Msg,
  PROTOCOL_VERSION,
  type JoinOptions,
  type LobbyState,
  type MatchEndMsg,
  type MatchStartMsg,
  type NoticeMsg,
  type PingMsg,
  type ScoresMsg,
  type WelcomeMsg,
} from '@dustline/shared';
import { tg } from '../platform/telegram';
import { SERVER_URL, devUser } from './api';

/** Close codes the server uses on purpose. */
export const CloseCode = { Kicked: 4100, Replaced: 4101, RoomClosed: 4102 } as const;

export interface RoomHandlers {
  welcome(m: WelcomeMsg): void;
  lobby(m: LobbyState): void;
  matchStart(m: MatchStartMsg): void;
  snapshot(bytes: Uint8Array): void;
  scores(m: ScoresMsg): void;
  matchEnd(m: MatchEndMsg): void;
  notice(m: NoticeMsg): void;
  ping(ms: number): void;
  /** The socket dropped; the client is trying to get back in. */
  drop(): void;
  reconnect(): void;
  /** The room is gone for good, with the reason to show. */
  leave(reason: string, code: number): void;
}

/** A join that failed, with a message fit to show the player. */
export class JoinFailure extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message);
  }
}

function joinErrorText(e: unknown): JoinFailure {
  const code = typeof (e as { code?: unknown })?.code === 'number' ? (e as { code: number }).code : 0;
  const raw = e instanceof Error ? e.message : '';
  switch (code) {
    case 4401:
      return new JoinFailure(raw || 'Sign-in failed. Open the game again from Telegram.', code);
    case 4426:
      return new JoinFailure('The game was updated. Close it and open it again.', code);
    case 4409:
      return new JoinFailure('That room is full.', code);
    case 4403:
      return new JoinFailure('You were removed from that room by its host.', code);
    default:
      if (/not found|invalid|no rooms|locked/i.test(raw))
        return new JoinFailure('That room no longer exists. Ask for a new link.', code);
      if (e instanceof TypeError || /fetch|network|failed/i.test(raw))
        return new JoinFailure('Cannot reach the game server. Check your connection and try again.', code);
      return new JoinFailure(raw || 'Could not join the room.', code);
  }
}

function leaveText(code: number): string {
  switch (code) {
    case CloseCode.Kicked:
      return 'The host removed you from the room.';
    case CloseCode.Replaced:
      return 'You joined this room from another device.';
    case CloseCode.RoomClosed:
      return 'The room was closed.';
    case 1000:
    case 4000:
      return '';
    default:
      return 'The connection to the room was lost.';
  }
}

export class RoomLink {
  private left = false;

  private constructor(
    private readonly room: Room,
    private readonly handlers: RoomHandlers,
  ) {
    room.onMessage(Msg.Welcome, (m: WelcomeMsg) => handlers.welcome(m));
    room.onMessage(Msg.Lobby, (m: LobbyState) => handlers.lobby(m));
    room.onMessage(Msg.MatchStart, (m: MatchStartMsg) => handlers.matchStart(m));
    room.onMessage(Msg.Snapshot, (bytes: Uint8Array) => handlers.snapshot(bytes));
    room.onMessage(Msg.Scores, (m: ScoresMsg) => handlers.scores(m));
    room.onMessage(Msg.MatchEnd, (m: MatchEndMsg) => handlers.matchEnd(m));
    room.onMessage(Msg.Notice, (m: NoticeMsg) => handlers.notice(m));
    room.onMessage(Msg.Ping, (m: PingMsg) => {
      room.send(Msg.Pong, { t: m.t });
      handlers.ping(m.ping);
    });
    room.onDrop(() => handlers.drop());
    room.onReconnect(() => handlers.reconnect());
    room.onLeave((code: number) => {
      if (this.left) return;
      this.left = true;
      handlers.leave(leaveText(code), code);
    });
    room.onError((code: number, message?: string) => {
      console.warn('[room] error', code, message);
    });
  }

  /** Joins a room by its code. Rejects with a JoinFailure. */
  static async join(code: string, handlers: RoomHandlers): Promise<RoomLink> {
    const options: JoinOptions = { v: PROTOCOL_VERSION };
    if (tg.initData) options.initData = tg.initData;
    else {
      const dev = devUser();
      if (dev !== null) options.devUser = dev;
    }
    try {
      const client = new Client(SERVER_URL);
      const room = await client.joinById(code.toUpperCase(), options);
      return new RoomLink(room, handlers);
    } catch (e) {
      throw joinErrorText(e);
    }
  }

  send(type: string, payload?: unknown): void {
    if (this.left) return;
    try {
      this.room.send(type, payload);
    } catch {
      /* socket is reconnecting: lobby actions are simply dropped */
    }
  }

  sendInput(bytes: Uint8Array): void {
    if (this.left) return;
    try {
      this.room.sendBytes(Msg.Input, bytes);
    } catch {
      /* dropped while reconnecting: the next batch carries on */
    }
  }

  /** Leaves on purpose: the place in the room is given up at once. */
  leave(): void {
    if (this.left) return;
    this.left = true;
    void this.room.leave(true).catch(() => {});
  }
}
