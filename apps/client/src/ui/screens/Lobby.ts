/** Team lobby, after mock-up 2. Redrawn from scratch on every lobby message: it is small and rare. */
import {
  MAP_IDS,
  MAP_NAMES,
  MATCH,
  Msg,
  Team,
  WEAPON_NAMES,
  type BotDifficulty,
  type LobbyPlayer,
  type LobbyState,
  type RoomSettings,
} from '@dustline/shared';
import { segmented, toggle } from '../controls';
import { clear, h } from '../dom';
import { icon } from '../icons';
import { click, confirmBox, dialog, type Dialog } from '../overlay';
import { avatar } from './Menu';

export interface LobbyHooks {
  send(type: string, payload?: unknown): void;
  leave(): void;
  invite(): void;
  copyCode(): void;
  loadout(): void;
}

const DIFFICULTY: Record<BotDifficulty, string> = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };

export const fmtTime = (sec: number): string => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

export class LobbyScreen {
  readonly el = h('div.screen.lob');
  private state: LobbyState | null = null;
  private you = -1;
  private settingsDialog: Dialog | null = null;

  constructor(private readonly hooks: LobbyHooks) {}

  update(state: LobbyState, you: number): void {
    this.state = state;
    this.you = you;
    this.draw();
    // the host's settings panel shows what the server accepted
    if (this.settingsDialog && state.hostId !== you) this.closeSettings();
  }

  closeSettings(): void {
    this.settingsDialog?.close();
    this.settingsDialog = null;
  }

  private draw(): void {
    const s = this.state;
    if (!s) return;
    const { hooks, you } = this;
    const host = s.hostId === you;
    const me = s.players.find((p) => p.id === you) ?? null;
    const st = s.settings;
    clear(this.el);

    // --- top ------------------------------------------------------------------------------------------
    const top = h(
      'div.ltop',
      h('button.chip', { onclick: () => this.askLeave(), title: 'Leave the room' }, icon('back')),
      h('h2', { onclick: () => hooks.copyCode() }, `ROOM ${s.code}`, s.practice ? h('small', 'PRACTICE') : null),
      h('span.chip', MAP_NAMES[st.map] ?? st.map),
      h('span.chip', `${st.scoreLimit} kills or ${fmtTime(st.timeLimitSec)}`),
      h('span.sp'),
      h(
        'button.chip',
        {
          onclick: () => {
            click();
            hooks.loadout();
          },
        },
        icon('gun', 'fill'),
        h('span.wide', WEAPON_NAMES[me?.primary ?? 0] ?? 'Loadout'),
      ),
      s.practice
        ? null
        : h(
            'button.chip',
            {
              onclick: () => {
                click();
                hooks.invite();
              },
            },
            icon('share'),
            h('span.wide', 'Invite'),
          ),
      host
        ? h(
            'button.chip',
            {
              onclick: () => {
                click();
                this.openSettings();
              },
            },
            icon('gear'),
            h('span.wide', 'Host settings'),
          )
        : null,
    );

    // --- teams ----------------------------------------------------------------------------------------
    const column = (team: Team): HTMLElement => {
      const members = s.players.filter((p) => p.team === team);
      const label = team === Team.Blue ? 'BLUE' : 'RED';
      const col = h('div', { class: `team ${team === Team.Blue ? 'b' : 'r'}` }, h('h3', h('span', label), h('span', `${members.length} / ${MATCH.teamSize}`)));
      for (const p of members) col.appendChild(this.slot(p, s, host));
      let offered = false;
      for (let i = members.length; i < MATCH.teamSize; i++) {
        if (me && me.team !== team && !offered) {
          offered = true;
          col.appendChild(
            h(
              'button.slot.empty',
              {
                onclick: () => {
                  click();
                  hooks.send(Msg.Team, { team });
                },
              },
              `+ Join ${team === Team.Blue ? 'Blue' : 'Red'}`,
            ),
          );
        } else if (host) {
          col.appendChild(
            h(
              'button.slot.empty',
              {
                onclick: () => {
                  click();
                  hooks.send(Msg.AddBot, { team });
                },
              },
              '+ Add bot',
            ),
          );
        } else {
          col.appendChild(h('div.slot.empty', st.fillBots ? 'Bot joins at start' : 'Open'));
        }
      }
      return col;
    };

    // --- bottom ---------------------------------------------------------------------------------------
    const humans = s.players.filter((p) => !p.isBot);
    const ready = humans.filter((p) => p.ready || p.id === s.hostId).length;
    const bottom = h(
      'div.lbot',
      h(
        'button.btn.cut',
        {
          onclick: () => {
            click();
            if (me) hooks.send(Msg.Team, { team: me.team === Team.Blue ? Team.Red : Team.Blue });
          },
        },
        'Switch team',
      ),
      host ? h('button.btn.cut', { onclick: () => (click(), hooks.send(Msg.Shuffle)) }, icon('shuffle'), h('span.wide', 'Shuffle')) : null,
      host
        ? h(
            'button.btn.cut',
            { onclick: () => (click(), hooks.send(Msg.Balance)), title: 'Even out the teams by level' },
            icon('balance'),
            h('span.wide', 'Balance'),
          )
        : null,
      host ? h('button.btn.cut', { onclick: () => (click(), hooks.send(Msg.AddBot)) }, icon('bot'), h('span.wide', 'Add bot')) : null,
      h('span.sp'),
      h('span.rdy', `${ready} of ${humans.length} ready`),
      host
        ? h('button.btn.pri.cut', { onclick: () => (click(), hooks.send(Msg.Start)) }, 'Start match')
        : h(
            'button',
            {
              class: `btn cut${me?.ready ? '' : ' pri'}`,
              onclick: () => {
                click();
                hooks.send(Msg.Ready, { ready: !me?.ready });
              },
            },
            me?.ready ? 'Not ready' : 'Ready',
          ),
    );

    this.el.append(top, h('div.teams', column(Team.Blue), h('div.vs', h('span', 'VS')), column(Team.Red)), bottom);
  }

  private slot(p: LobbyPlayer, s: LobbyState, host: boolean): HTMLElement {
    const isHost = p.id === s.hostId;
    const av = p.isBot ? h('span.av', { style: 'background:#8a96a3' }, icon('bot')) : avatar(p.name, p.color);
    const status = !p.connected
      ? h('span.no', 'OFFLINE')
      : p.ready || isHost || p.isBot
        ? h('span.ok', isHost ? 'HOST' : 'READY')
        : h('span.no', 'NOT READY');
    const kick =
      host && p.id !== this.you
        ? h(
            'button.kick',
            {
              title: p.isBot ? 'Remove bot' : 'Remove player',
              onclick: () => void this.askKick(p),
            },
            icon('x'),
          )
        : null;
    return h(
      'div',
      { class: `slot${p.id === this.you ? ' me' : ''}${p.connected ? '' : ' off'}` },
      av,
      h('b', h('span', p.id === this.you ? `${p.name} (you)` : p.name), isHost ? icon('crown') : null),
      h('small', p.isBot ? DIFFICULTY[p.botDifficulty ?? s.settings.botDifficulty] : `LV ${p.level}`),
      status,
      kick,
    );
  }

  private async askKick(p: LobbyPlayer): Promise<void> {
    if (!p.isBot) {
      const yes = await confirmBox({
        title: `Remove ${p.name}?`,
        text: 'They leave the room and cannot come back to it.',
        yes: 'Remove',
        danger: true,
      });
      if (!yes) return;
    }
    this.hooks.send(Msg.Kick, { id: p.id });
  }

  private async askLeave(): Promise<void> {
    click();
    const s = this.state;
    const others = s ? s.players.filter((p) => !p.isBot && p.id !== this.you).length : 0;
    if (others > 0) {
      const yes = await confirmBox({ title: 'Leave the room?', text: 'Your friends stay in the room without you.', yes: 'Leave', danger: true });
      if (!yes) return;
    }
    this.hooks.leave();
  }

  private openSettings(): void {
    const s = this.state;
    if (!s) return;
    this.closeSettings();
    const st = s.settings;
    const set = (patch: Partial<RoomSettings>): void => this.hooks.send(Msg.Settings, patch);
    const body = h(
      'div.opts',
      h('label', 'Map'),
      segmented(
        MAP_IDS.map((id) => ({ value: id, label: MAP_NAMES[id] ?? id })),
        st.map,
        (map) => set({ map }),
      ),
      h('label', 'Kills to win'),
      segmented(
        MATCH.scoreLimitOptions.map((v) => ({ value: v as number, label: String(v) })),
        st.scoreLimit,
        (scoreLimit) => set({ scoreLimit }),
      ),
      h('label', 'Time limit'),
      segmented(
        MATCH.timeLimitOptions.map((v) => ({ value: v as number, label: `${v / 60} min` })),
        st.timeLimitSec,
        (timeLimitSec) => set({ timeLimitSec }),
      ),
      h('label', 'Bot skill'),
      segmented(
        (['easy', 'normal', 'hard'] as const).map((v) => ({ value: v as BotDifficulty, label: DIFFICULTY[v] })),
        st.botDifficulty,
        (botDifficulty) => set({ botDifficulty }),
      ),
      s.practice ? null : h('label', 'Fill with bots'),
      s.practice ? null : toggle(st.fillBots, (fillBots) => set({ fillBots })),
      h('label', 'Friendly fire'),
      toggle(st.friendlyFire, (friendlyFire) => set({ friendlyFire })),
    );
    const d = dialog(
      h(
        'div.panel.cut',
        h('h3', 'Host settings'),
        body,
        h('div.row', { style: 'margin-top:12px' }, h('span.sp'), h('button.btn.pri.cut.sm', { onclick: () => this.closeSettings() }, 'Done')),
      ),
      { onClose: () => (this.settingsDialog = null) },
    );
    this.settingsDialog = d;
  }

  dispose(): void {
    this.closeSettings();
    this.el.remove();
  }
}
