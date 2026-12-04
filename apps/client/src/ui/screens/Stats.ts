/** The player's own numbers and the global leaderboard. */
import { api, type LeaderRow, type Profile } from '../../net/api';
import { clear, h } from '../dom';
import { icon } from '../icons';
import { click } from '../overlay';
import { avatar } from './Menu';

const ratio = (a: number, b: number): string => (b > 0 ? (a / b).toFixed(2) : a > 0 ? a.toFixed(2) : '0.00');

export class StatsScreen {
  readonly el: HTMLElement;
  private readonly mine = h('div.mine.cut');
  private readonly board = h('div.body');
  private alive = true;

  constructor(onBack: () => void) {
    this.el = h(
      'div.screen.sub-s.over',
      h(
        'div.stop',
        h(
          'button.chip',
          {
            onclick: () => {
              click();
              onBack();
            },
          },
          icon('back'),
        ),
        h('h2', 'STATS'),
      ),
      h('div.stats', this.mine, this.board),
    );
    this.board.appendChild(h('p.empty-note', 'Loading…'));
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      const [me, board] = await Promise.all([api.me(), api.leaderboard()]);
      if (!this.alive) return;
      this.drawMine(me.profile, me.rank);
      this.drawBoard(board.rows, me.profile.id);
    } catch (e) {
      if (!this.alive) return;
      clear(this.board);
      this.board.appendChild(h('p.empty-note', e instanceof Error ? e.message : 'Could not load the leaderboard.'));
    }
  }

  private drawMine(p: Profile, rank: number | null): void {
    clear(this.mine);
    const fill = h('i');
    fill.style.width = `${Math.round(p.progress * 100)}%`;
    const cell = (value: string, label: string): HTMLElement => h('li', h('strong', value), label);
    this.mine.append(
      h('div.who', avatar(p.name), h('div', h('b', p.name), h('span.lv', `LV ${p.level}`), h('div.xpb', fill))),
      h(
        'ul',
        cell(rank ? `#${rank}` : '–', 'Rank'),
        cell(String(p.matches), 'Matches'),
        cell(String(p.wins), 'Wins'),
        cell(String(p.kills), 'Kills'),
        cell(String(p.deaths), 'Deaths'),
        cell(ratio(p.kills, p.deaths), 'K/D'),
        cell(String(p.assists), 'Assists'),
        cell(String(p.headshots), 'Headshots'),
        cell(p.xp.toLocaleString('en'), 'XP'),
      ),
    );
  }

  private drawBoard(rows: LeaderRow[], myId: string): void {
    clear(this.board);
    if (rows.length === 0) {
      this.board.appendChild(h('p.empty-note', 'Nobody has finished a match with friends yet. Be the first.'));
      return;
    }
    const body = h('tbody');
    for (const r of rows)
      body.appendChild(
        h(
          'tr',
          { class: r.id === myId ? 'me' : '' },
          h('td', String(r.rank)),
          h('td', r.name),
          h('td', String(r.level)),
          h('td', String(r.wins)),
          h('td', String(r.kills)),
          h('td', ratio(r.kills, r.deaths)),
          h('td', r.xp.toLocaleString('en')),
        ),
      );
    this.board.appendChild(
      h('table.lead', h('thead', h('tr', h('th', '#'), h('th', 'PLAYER'), h('th', 'LV'), h('th', 'WINS'), h('th', 'KILLS'), h('th', 'K/D'), h('th', 'XP'))), body),
    );
  }

  dispose(): void {
    this.alive = false;
    this.el.remove();
  }
}
