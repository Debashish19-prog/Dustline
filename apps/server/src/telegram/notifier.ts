/** Everything the game server sends to Telegram: the live lobby message and the results card. */
import { GrammyError, InlineKeyboard, InputFile, type Api } from 'grammy';
import type { MatchSummary, Notifier, RoomSummary } from '../services/notifier';
import { renderResultCard } from './card';
import { closedLobbyText, joinLink, lobbyText, resultCaption, resultText } from './text';

/** Telegram limits how often one message may be edited; roster changes arrive in bursts. */
const EDIT_INTERVAL_MS = 2500;

interface Lobby {
  chatId: number;
  messageId: number;
  shown: string;
  wanted: RoomSummary | null;
  timer: NodeJS.Timeout | null;
  lastEdit: number;
}

export class TelegramNotifier implements Notifier {
  private readonly lobbies = new Map<string, Lobby>();

  constructor(
    private readonly api: Api,
    readonly botUsername: string,
    readonly appShortName: string,
    private readonly log: (msg: string) => void = console.warn,
  ) {}

  link(code?: string): string {
    return joinLink(this.botUsername, this.appShortName, code);
  }

  private keyboard(code: string, label = 'Join match'): InlineKeyboard {
    // a URL button with the direct Mini App link: web_app buttons only work in private chats
    return new InlineKeyboard().url(label, this.link(code));
  }

  /** Posts the lobby message for a room opened with /play, replacing any earlier one for that room. */
  async openLobby(room: RoomSummary): Promise<void> {
    if (room.chatId === null) return;
    const old = this.lobbies.get(room.code);
    if (old) {
      if (old.timer) clearTimeout(old.timer);
      this.lobbies.delete(room.code);
      this.api.deleteMessage(old.chatId, old.messageId).catch(() => {});
    }
    const text = lobbyText(room);
    const sent = await this.api.sendMessage(room.chatId, text, {
      parse_mode: 'HTML',
      reply_markup: this.keyboard(room.code),
      link_preview_options: { is_disabled: true },
    });
    this.lobbies.set(room.code, {
      chatId: room.chatId,
      messageId: sent.message_id,
      shown: text,
      wanted: null,
      timer: null,
      lastEdit: Date.now(),
    });
  }

  roomChanged(room: RoomSummary): void {
    const lobby = this.lobbies.get(room.code);
    if (!lobby) return;
    lobby.wanted = room;
    if (lobby.timer) return;
    const wait = Math.max(0, lobby.lastEdit + EDIT_INTERVAL_MS - Date.now());
    lobby.timer = setTimeout(() => void this.flush(room.code), wait);
  }

  private async flush(code: string): Promise<void> {
    const lobby = this.lobbies.get(code);
    if (!lobby) return;
    lobby.timer = null;
    const room = lobby.wanted;
    lobby.wanted = null;
    if (!room) return;
    const text = lobbyText(room);
    if (text === lobby.shown) return;
    lobby.lastEdit = Date.now();
    try {
      await this.api.editMessageText(lobby.chatId, lobby.messageId, text, {
        parse_mode: 'HTML',
        reply_markup: this.keyboard(code),
        link_preview_options: { is_disabled: true },
      });
      lobby.shown = text;
    } catch (e) {
      if (e instanceof GrammyError && e.error_code === 429) {
        // told to slow down: try again with the newest state once the wait is over
        const retry = (e.parameters.retry_after ?? 5) * 1000 + 250;
        lobby.wanted = lobby.wanted ?? room;
        lobby.timer = setTimeout(() => void this.flush(code), retry);
      } else if (e instanceof GrammyError && /not modified/i.test(e.description)) {
        lobby.shown = text;
      } else if (e instanceof GrammyError && (e.error_code === 400 || e.error_code === 403)) {
        // the message was deleted, or the bot was removed from the chat
        this.lobbies.delete(code);
      } else {
        this.log(`[telegram] could not update lobby ${code}: ${String(e)}`);
      }
    }
    if (lobby.wanted && !lobby.timer && this.lobbies.has(code)) {
      lobby.timer = setTimeout(() => void this.flush(code), EDIT_INTERVAL_MS);
    }
  }

  matchEnded(m: MatchSummary): void {
    if (m.chatId === null) return;
    void this.postResult(m.chatId, m);
  }

  private async postResult(chatId: number, m: MatchSummary): Promise<void> {
    const markup = this.keyboard(m.code, 'Rematch');
    try {
      const png = renderResultCard(m);
      await this.api.sendPhoto(chatId, new InputFile(png, `dustline-${m.code}.png`), {
        caption: resultCaption(m),
        parse_mode: 'HTML',
        reply_markup: markup,
      });
      return;
    } catch (e) {
      this.log(`[telegram] results card failed for ${m.code}, sending text instead: ${String(e)}`);
    }
    try {
      await this.api.sendMessage(chatId, resultText(m), { parse_mode: 'HTML', reply_markup: markup });
    } catch (e) {
      this.log(`[telegram] could not post the result of ${m.code}: ${String(e)}`);
    }
  }

  roomClosed(code: string): void {
    const lobby = this.lobbies.get(code);
    if (!lobby) return;
    if (lobby.timer) clearTimeout(lobby.timer);
    this.lobbies.delete(code);
    this.api
      .editMessageText(lobby.chatId, lobby.messageId, closedLobbyText(code), { parse_mode: 'HTML' })
      .catch(() => {});
  }

  /** Stops pending edits. Used on shutdown. */
  dispose(): void {
    for (const l of this.lobbies.values()) if (l.timer) clearTimeout(l.timer);
    this.lobbies.clear();
  }
}
