/** Results, after mock-up 4. */
import { MAP_NAMES, Team, type LobbyPlayer, type LobbyState, type MatchEndMsg } from '@dustline/shared';
import { scoreTable } from '../../hud/Hud';
import { h, setText } from '../dom';
import { icon } from '../icons';
import { click } from '../overlay';
import { avatar } from './Menu';

export interface EndHooks {
  rematch(): void;
  toLobby(): void;
  leave(): void;
  share(text: string): void;
}

export class MatchEndScreen {
  readonly el: HTMLElement;
  private readonly rematch: HTMLButtonElement;
  private readonly votes = h('small');
  private readonly returns = h('small');
  private readonly endsAt: number;
  private voted = false;
  private host: boolean;

  constructor(
    m: MatchEndMsg,
    private readonly me: number,
    roster: readonly LobbyPlayer[],
    lobby: LobbyState | null,
    mapId: string,
    private readonly hooks: EndHooks,
  ) {
    this.host = lobby?.hostId === me;
    this.endsAt = performance.now() + m.returnInSec * 1000;
    const mine = m.rows.find((r) => r.id === me) ?? null;
    const outcome = m.winner === null ? 'draw' : mine && mine.team === m.winner ? 'won' : mine ? 'lost' : 'won';
    const hi = Math.max(m.scoreBlue, m.scoreRed);
    const lo = Math.min(m.scoreBlue, m.scoreRed);
    const line = m.winner === null ? `DRAW ${hi} TO ${lo}` : `${m.winner === Team.Blue ? 'BLUE' : 'RED'} WINS ${hi} TO ${lo}`;
    const title = outcome === 'draw' ? 'DRAW' : outcome === 'won' ? (mine ? 'VICTORY' : 'MATCH OVER') : 'DEFEAT';

    const mvpRow = m.rows.find((r) => r.id === m.mvp) ?? m.rows[0];
    const mvpPlayer = roster.find((p) => p.id === m.mvp);
    const mvp = mvpRow
      ? h(
          'div.mvp.cut',
          h('small', 'MATCH MVP'),
          mvpRow.isBot ? h('span.av', { style: 'background:#8a96a3' }, icon('bot')) : avatar(mvpRow.name, mvpPlayer?.color),
          h('b', mvpRow.name),
          h(
            'ul',
            h('li', h('strong', String(mvpRow.kills)), 'Kills'),
            h('li', h('strong', String(mvpRow.deaths)), 'Deaths'),
            h('li', h('strong', String(mvpRow.headshots)), 'Heads'),
          ),
        )
      : null;

    // experience
    const fill = h('i');
    const xp = h('div.xp');
    if (m.xp) {
      const x = m.xp;
      const up = x.levelAfter > x.levelBefore;
      xp.append(`+${x.gained.toLocaleString('en')} XP   ${up ? `LV ${x.levelBefore} TO ${x.levelAfter}` : `LV ${x.levelAfter}`}`, this.returns, h('div.xpb', fill));
      requestAnimationFrame(() => requestAnimationFrame(() => (fill.style.width = `${Math.round(x.progress * 100)}%`)));
    } else {
      xp.append(lobby?.practice ? 'Practice earns no XP' : 'No XP for this match', this.returns, h('div.xpb', fill));
    }

    const map = MAP_NAMES[mapId] ?? 'Dustline';
    const shareText =
      m.winner === null
        ? `We drew ${hi} to ${lo} on ${map} in Dustline. Join the next round!`
        : `${m.winner === Team.Blue ? 'Blue' : 'Red'} won ${hi} to ${lo} on ${map} in Dustline. Join the next round!`;

    this.rematch = h(
      'button.btn.pri.cut',
      {
        onclick: () => {
          click();
          this.voted = true;
          hooks.rematch();
          this.drawRematch(null);
        },
      },
      'Rematch',
    );
    this.el = h(
      'div',
      { class: `screen end${outcome === 'lost' ? ' lost' : outcome === 'draw' ? ' draw' : ''}` },
      h('div.vic', h('h2', title), h('p', line)),
      mvp,
      scoreTable(m.rows, me),
      h(
        'div.ebot',
        xp,
        lobby?.practice
          ? null
          : h(
              'button.btn.cut',
              {
                onclick: () => {
                  click();
                  hooks.share(shareText);
                },
              },
              icon('share'),
              'Share to group',
            ),
        h(
          'button.btn.cut',
          {
            onclick: () => {
              click();
              if (this.host && !lobby?.practice) hooks.toLobby();
              else hooks.leave();
            },
          },
          this.host && !lobby?.practice ? 'Lobby' : 'Leave',
        ),
        this.rematch,
      ),
    );
    this.rematch.append(this.votes);
    this.drawRematch(lobby);
  }

  /** The lobby state changes while the results are up: votes for a rematch, or a new host. */
  setLobby(lobby: LobbyState): void {
    this.host = lobby.hostId === this.me;
    this.drawRematch(lobby);
  }

  private drawRematch(lobby: LobbyState | null): void {
    if (lobby) {
      const n = lobby.players.filter((p) => !p.isBot && p.ready && p.id !== lobby.hostId).length;
      setText(this.votes, n > 0 && !lobby.practice ? ` (${n})` : '');
    }
    if (!this.host && this.voted) {
      this.rematch.disabled = true;
      this.rematch.firstChild!.textContent = 'Waiting for host';
    }
  }

  /** Counts down to the room's own return to the lobby. */
  tick(now: number): void {
    const left = Math.max(0, Math.ceil((this.endsAt - now) / 1000));
    setText(this.returns, left > 0 ? `Lobby in ${left} s` : '');
  }

  dispose(): void {
    this.el.remove();
  }
}
