/** Main menu, after mock-up 1. The 3D map shows through behind it. */
import { h, setText } from '../dom';
import { icon } from '../icons';
import { click } from '../overlay';

export interface MenuHooks {
  friends(): void;
  practice(): void;
  loadout(): void;
  settings(): void;
  stats(): void;
}

const TINTS = ['#ffd23f', '#7cb8ff', '#ff8fc7', '#ffa36b', '#6be0a8', '#c7a2ff', '#8fe3ff', '#ffe08a'];

/** A stable avatar colour for a name. */
export function tintFor(name: string): string {
  let n = 0;
  for (let i = 0; i < name.length; i++) n = (n * 31 + name.charCodeAt(i)) >>> 0;
  return TINTS[n % TINTS.length]!;
}

export function avatar(name: string, color?: string): HTMLElement {
  const letter = (name.trim()[0] ?? '?').toUpperCase();
  return h('span.av', { style: `background:${color ?? tintFor(name)}` }, letter);
}

export class MenuScreen {
  readonly el: HTMLElement;
  private readonly name = h('span');
  private readonly level = h('span.lv', 'LV 1');
  private readonly xp = h('i');
  private readonly av = h('span');
  private readonly status = h('span');
  private readonly dot = h('span.dot');
  private readonly mapName = h('b');
  private readonly mapDetail = h('span');
  private readonly buttons: HTMLButtonElement[] = [];

  constructor(hooks: MenuHooks) {
    const go = (fn: () => void) => () => {
      click();
      fn();
    };
    const b1 = h('button.btn.pri.cut', { onclick: go(hooks.friends) }, icon('users'), 'Play with friends');
    const b2 = h('button.btn.cut', { onclick: go(hooks.practice) }, icon('bot'), 'Practice vs bots');
    const b3 = h('button.btn.cut', { onclick: go(hooks.loadout) }, icon('gun', 'fill'), 'Loadout');
    const b4 = h('button.btn.cut', { onclick: go(hooks.settings) }, icon('gear'), 'Settings');
    this.buttons.push(b1, b2);
    this.el = h(
      'div.screen',
      h('div.shade'),
      h('div.m-left', h('h1.logo', 'DUSTLINE'), h('p.sub', '4V4 TEAM SHOOTER'), h('div.menu', b1, b2, b3, b4)),
      h(
        'button.pcard',
        { onclick: go(hooks.stats), title: 'Stats and leaderboard' },
        this.av,
        h('div', h('b', this.name, ' ', this.level), h('div.xpb', this.xp)),
        icon('trophy', 'i tro'),
      ),
      h('div.mapcard.cut', h('small', 'Next map'), this.mapName, this.mapDetail),
      h('div.online', this.dot, this.status),
    );
    this.setProfile('Player', 1, 0);
  }

  setProfile(name: string, level: number, progress: number): void {
    setText(this.name, name);
    setText(this.level, `LV ${level}`);
    this.xp.style.width = `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`;
    this.av.replaceChildren(avatar(name));
  }

  setMap(name: string, detail: string): void {
    setText(this.mapName, name);
    setText(this.mapDetail, detail);
  }

  /** The line at the bottom left: whether the server answered, and who the player is signed in as. */
  setStatus(online: boolean, text: string): void {
    this.dot.classList.toggle('off', !online);
    setText(this.status, text);
    for (const b of this.buttons) b.disabled = !online;
  }
}
