/**
 * The in-match HUD, laid out as in docs/references/ui-mockups.html. Plain DOM over the canvas: text is
 * crisp at any resolution and the browser composites it for free. Values are only written when they
 * change.
 */
import {
  PRIMARY_WEAPONS,
  Team,
  WEAPONS,
  WEAPON_NAMES,
  WeaponId,
  type ScoreRow,
} from '@dustline/shared';
import type { TouchParts } from '../game/Input';
import { isTouch } from '../platform/device';
import type { HudTweak } from '../platform/settings';
import { clear, h, setText, show } from '../ui/dom';
import { icon } from '../ui/icons';
import { Minimap } from './Minimap';

export interface HudState {
  scoreBlue: number;
  scoreRed: number;
  timeLeft: number;
  scoreLimit: number;
  myTeam: Team;
  alive: boolean;
  health: number;
  shielded: boolean;
  weapon: number;
  mag: number;
  reserve: number;
  grenades: number;
  /** Half-angle of the spread cone, radians. */
  spread: number;
  /** tan of half the vertical field of view, to turn the spread into pixels. */
  tanHalfFov: number;
  ads: number;
  scoped: boolean;
  /** 0–1 through a reload, or -1. */
  reload: number;
  /** 0–1 through the grenade fuse while cooking, or -1. */
  cook: number;
  onEnemy: boolean;
  ping: number;
  fps: number;
  aiming: boolean;
  crouched: boolean;
  sprinting: boolean;
}

export interface DeathInfo {
  killer: string;
  weapon: string;
  distance: number;
  /** Killed by the world or by yourself. */
  self: boolean;
}

interface FeedItem {
  el: HTMLElement;
  until: number;
}

const fmtClock = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** Every control the HUD editor can move, with its element class. */
export const EDITABLE: readonly string[] = [
  'joy',
  'lfire',
  'fire',
  'ads',
  'jump',
  'reload',
  'nade',
  'crouch',
  'melee',
  'wcard',
  'mini',
  'hp',
];

export class Hud {
  readonly root: HTMLElement;
  readonly minimap: Minimap;
  readonly touch: TouchParts;
  /** Chosen on the death screen or in the pause menu. */
  onLoadout: ((id: WeaponId) => void) | null = null;
  onResume: (() => void) | null = null;
  onLeave: (() => void) | null = null;
  onSettings: (() => void) | null = null;

  private readonly els: Record<string, HTMLElement> = {};
  private readonly ticks: HTMLElement[] = [];
  private readonly feedItems: FeedItem[] = [];
  private readonly arcs: { el: HTMLElement; angle: number; left: number }[] = [];
  private readonly tags: HTMLElement[] = [];
  private readonly tagNames: HTMLElement[] = [];
  private ringCircle!: SVGCircleElement;
  private vignette = 0;
  private flash = 0;
  private lastGap = -1;
  private lastHealth = -1;
  private lastAmmo = '';
  private lastWeapon = -1;
  private lastScore = '';
  private lastClock = -1;
  private lastNet = '';
  private lastRing = -2;
  private deathPrimary: WeaponId = WeaponId.Ranger;
  private boardRows: ScoreRow[] = [];
  private boardMe = -1;
  private noticeUntil = 0;

  constructor(parent: HTMLElement) {
    const e = this.els;
    const ctl = (name: string, cls: string, ...kids: (Node | string)[]): HTMLElement => {
      const el = h('div', { class: `${cls} ctl`, 'data-ctl': name }, ...kids);
      e[name] = el;
      return el;
    };
    const button = (name: string, ic: string): HTMLElement => ctl(name, `cb c-${name}`, icon(ic));

    // --- top ------------------------------------------------------------------------------------------
    const miniCanvas = h('canvas');
    e.mini = h('div.mini.ctl', miniCanvas);
    this.minimap = new Minimap(miniCanvas);
    e.net = h('div.net');
    e.sBlue = h('span.t.tb', '0');
    e.sRed = h('span.t.tr', '0');
    e.clock = h('span.clk', '0:00');
    e.limit = h('small');
    const score = h('div.score', h('div.row', e.sBlue, e.clock, e.sRed), e.limit);
    e.feed = h('div.feed');
    const pause = h('div.tbtn', { 'data-ctl': 'pause' }, icon('pause'));
    const board = h('div.tbtn.b2', { 'data-ctl': 'board' }, icon('list'));
    e.boardBtn = board;

    // --- centre ---------------------------------------------------------------------------------------
    for (const c of ['t1', 't2', 't3', 't4']) this.ticks.push(h('i', { class: `tk ${c}` }));
    e.dot = h('i.dot');
    e.hm = h('div.hm');
    const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ring.setAttribute('class', 'ring');
    ring.setAttribute('viewBox', '0 0 38 38');
    this.ringCircle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    this.ringCircle.setAttribute('cx', '19');
    this.ringCircle.setAttribute('cy', '19');
    this.ringCircle.setAttribute('r', '17');
    ring.appendChild(this.ringCircle);
    e.xh = h('div.xh', ...this.ticks, e.dot, e.hm, ring as unknown as Node);
    e.hint = h('div.hint');
    e.arcs = h('div.arcs');
    for (let i = 0; i < 4; i++) {
      const el = h('div.arc');
      e.arcs.appendChild(el);
      this.arcs.push({ el, angle: 0, left: 0 });
    }
    e.killPts = h('b');
    e.killText = h('span');
    e.kill = h('div.kill', e.killPts, e.killText);
    e.vig = h('div.vig');
    e.flash = h('div.flash');
    e.scope = h('div.scope', h('i.h'), h('i.v'), h('i.c'));
    show(e.scope, false);
    e.tags = h('div.tags');
    for (let i = 0; i < 8; i++) {
      const name = h('span');
      const tag = h('div.tag', name, h('i'));
      this.tags.push(tag);
      this.tagNames.push(name);
      e.tags.appendChild(tag);
    }
    e.count = h('div.count');
    show(e.count, false);
    e.banner = h('div.banner');
    show(e.banner, false);

    // --- bottom ---------------------------------------------------------------------------------------
    e.hpFill = h('i');
    e.hpNum = h('span', '100');
    e.hp = h('div.hp.ctl', icon('cross'), h('div.bar', e.hpFill), e.hpNum);
    e.wName = h('b');
    e.wAmmo = h('strong');
    ctl('swap', 'wcard', h('div', e.wName, e.wAmmo), icon('swap'));
    e.wcard = e.swap!;

    const knob = h('i');
    const sprint = h('div.sprint', icon('up'));
    e.joy = h('div.joy.ctl', knob, sprint);
    e.nadeCount = h('small', '1');
    const nade = button('nade', 'nade');
    nade.appendChild(e.nadeCount);
    const controls = [
      e.joy,
      button('lfire', 'bullet'),
      button('fire', 'bullet'),
      button('ads', 'scope'),
      button('jump', 'up'),
      button('reload', 'reload'),
      nade,
      button('crouch', 'crouch'),
      button('melee', 'knife'),
    ];
    e.fire!.classList.add('fire');
    e.lfire!.classList.add('fire');
    if (!isTouch) for (const c of controls) show(c, false);

    // --- overlays -------------------------------------------------------------------------------------
    e.death = h('div.death', { 'data-ui': '1' });
    show(e.death, false);
    e.overlay = h('div.scrim', { 'data-ui': '1' });
    show(e.overlay, false);
    e.dbg = h('pre.dbg');
    show(e.dbg, false);

    this.root = h(
      'div.hud',
      e.vig,
      e.flash,
      e.scope,
      e.tags,
      e.mini,
      e.net,
      score,
      e.feed,
      e.xh,
      e.hint,
      e.arcs,
      e.kill,
      e.count,
      e.banner,
      e.hp,
      e.wcard,
      ...controls,
      pause,
      board,
      e.dbg,
      e.death,
      e.overlay,
    );
    parent.appendChild(this.root);
    this.touch = { root: this.root, joy: e.joy, knob, sprint };
  }

  /** Applies the positions and sizes saved by the HUD editor. */
  applyLayout(layout: Record<string, HudTweak>): void {
    for (const name of EDITABLE) {
      const el = this.control(name);
      if (!el) continue;
      const t = layout[name];
      el.style.setProperty('--dx', `${t?.dx ?? 0}px`);
      el.style.setProperty('--dy', `${t?.dy ?? 0}px`);
      el.style.setProperty('--s', String(t?.s ?? 1));
    }
  }

  control(name: string): HTMLElement | null {
    return this.els[name] ?? null;
  }

  /** Shows every touch control regardless of the device, for the HUD editor. */
  showAllControls(): void {
    for (const name of EDITABLE) {
      const el = this.control(name);
      if (el) show(el, true);
    }
  }

  // --- per frame -----------------------------------------------------------------------------------------

  update(s: HudState, dt: number, now: number): void {
    const e = this.els;
    const score = `${s.scoreBlue}|${s.scoreRed}|${s.scoreLimit}|${s.myTeam}`;
    if (score !== this.lastScore) {
      this.lastScore = score;
      setText(e.sBlue!, String(s.scoreBlue));
      setText(e.sRed!, String(s.scoreRed));
      setText(e.limit!, `FIRST TO ${s.scoreLimit}`);
      e.sBlue!.classList.toggle('mine', s.myTeam === Team.Blue);
      e.sRed!.classList.toggle('mine', s.myTeam === Team.Red);
    }
    const sec = Math.max(0, Math.ceil(s.timeLeft));
    if (sec !== this.lastClock) {
      this.lastClock = sec;
      setText(e.clock!, fmtClock(sec));
      e.clock!.classList.toggle('low', sec <= 30);
    }
    const net = `${Math.round(s.ping)} ms   ${Math.round(s.fps)} FPS`;
    if (net !== this.lastNet) {
      this.lastNet = net;
      setText(e.net!, net);
      e.net!.classList.toggle('bad', s.ping > 180);
    }

    // crosshair: the gap follows the real spread
    const showCross = s.alive && !s.scoped;
    show(e.xh!, s.alive);
    const gap = Math.round(Math.max(3, Math.min(70, (Math.tan(s.spread) / s.tanHalfFov) * (this.root.clientHeight / 2))));
    const tickAlpha = showCross ? Math.max(0, 1 - s.ads * 1.4) : 0;
    if (gap !== this.lastGap) {
      this.lastGap = gap;
      for (const t of this.ticks) t.style.setProperty('--g', `${gap}px`);
    }
    for (const t of this.ticks) t.style.opacity = String(tickAlpha);
    e.dot!.style.opacity = showCross ? '1' : '0';
    e.xh!.classList.toggle('enemy', s.onEnemy);
    show(e.scope!, s.scoped && s.alive);

    const ringValue = s.cook >= 0 ? s.cook : s.reload;
    if (ringValue !== this.lastRing) {
      this.lastRing = ringValue;
      this.ringCircle.style.strokeDashoffset = String(ringValue < 0 ? 107 : 107 * (1 - ringValue));
      this.ringCircle.style.stroke = s.cook >= 0 ? (s.cook > 0.7 ? '#ff4545' : '#ffd23f') : '#ffffff';
    }
    const w = WEAPONS[s.weapon];
    let hint = '';
    let warn = false;
    if (s.alive && w) {
      if (s.reload >= 0) hint = 'RELOADING';
      else if (s.mag === 0 && s.reserve === 0) {
        hint = 'NO AMMO';
        warn = true;
      } else if (s.mag === 0) {
        hint = 'RELOAD';
        warn = true;
      } else if (s.mag <= Math.ceil(w.magSize * 0.2) && w.magSize > 5) hint = 'LOW AMMO';
    }
    setText(e.hint!, hint);
    e.hint!.classList.toggle('warn', warn);

    // health
    const hp = Math.max(0, Math.ceil(s.health));
    if (hp !== this.lastHealth) {
      this.lastHealth = hp;
      setText(e.hpNum!, String(hp));
      e.hpFill!.style.width = `${Math.min(100, hp)}%`;
      e.hp!.classList.toggle('low', hp <= 35);
    }
    e.hp!.classList.toggle('shield', s.shielded);
    show(e.hp!, s.alive);

    // weapon card
    if (s.weapon !== this.lastWeapon) {
      this.lastWeapon = s.weapon;
      setText(e.wName!, WEAPON_NAMES[s.weapon] ?? '');
    }
    const ammo = `${s.mag}/${s.reserve}`;
    if (ammo !== this.lastAmmo) {
      this.lastAmmo = ammo;
      clear(e.wAmmo!);
      e.wAmmo!.append(String(s.mag), h('span', ` / ${s.reserve}`));
      e.wAmmo!.classList.toggle('low', !!w && s.mag <= Math.ceil(w.magSize * 0.2));
    }
    setText(e.nadeCount!, String(s.grenades));
    e.nade!.classList.toggle('off', s.grenades === 0);
    e.ads!.classList.toggle('lit', s.aiming);
    e.crouch!.classList.toggle('lit', s.crouched);

    // low health and fresh damage
    const lowTarget = s.alive ? Math.max(0, 1 - s.health / 45) * 0.9 : 0;
    this.vignette += (lowTarget - this.vignette) * Math.min(1, dt * 6);
    e.vig!.style.opacity = this.vignette < 0.01 ? '0' : this.vignette.toFixed(2);
    if (this.flash > 0) {
      this.flash = Math.max(0, this.flash - dt * 2.6);
      e.flash!.style.opacity = this.flash.toFixed(2);
    }
    for (const a of this.arcs) {
      if (a.left <= 0) continue;
      a.left -= dt;
      a.el.style.opacity = a.left <= 0 ? '0' : Math.min(1, a.left / 0.5).toFixed(2);
    }

    // old kill feed lines fade and go
    while (this.feedItems.length && this.feedItems[0]!.until < now) {
      const it = this.feedItems.shift()!;
      it.el.classList.add('out');
      setTimeout(() => it.el.remove(), 520);
    }
    if (this.noticeUntil && now > this.noticeUntil) {
      this.noticeUntil = 0;
      show(e.banner!, false);
    }
  }

  // --- events --------------------------------------------------------------------------------------------

  hitMarker(kind: 'hit' | 'head' | 'kill'): void {
    const el = this.els.hm!;
    el.className = `hm ${kind === 'hit' ? '' : kind}`;
    // restart the animation
    void el.offsetWidth;
    el.classList.add('on');
  }

  /** A red arc toward whoever hit the player. `angle` is clockwise from straight ahead, radians. */
  damageFrom(angle: number, strength: number): void {
    let a = this.arcs[0]!;
    for (const x of this.arcs) if (x.left < a.left) a = x;
    a.angle = angle;
    a.left = 1.2;
    a.el.style.transform = `rotate(${angle}rad)`;
    a.el.style.opacity = '1';
    this.flash = Math.min(0.9, this.flash + 0.25 + strength * 0.5);
  }

  /** Re-aims the arcs as the player turns. */
  turnArcs(delta: number): void {
    for (const a of this.arcs) {
      if (a.left <= 0) continue;
      a.angle += delta;
      a.el.style.transform = `rotate(${a.angle}rad)`;
    }
  }

  killBanner(points: number, text: string, headshot: boolean): void {
    const e = this.els;
    setText(e.killPts!, `+${points}`);
    clear(e.killText!);
    e.killText!.append(text);
    if (headshot) e.killText!.append(' ', h('em', 'HEADSHOT'));
    e.kill!.classList.remove('on');
    void e.kill!.offsetWidth;
    e.kill!.classList.add('on');
  }

  addFeed(killer: string, killerTeam: Team | null, victim: string, victimTeam: Team, weapon: number, headshot: boolean, mine: 'killer' | 'victim' | null, now: number): void {
    const cls = (t: Team | null, me: boolean): string => (me ? 'fy' : t === Team.Blue ? 'fb' : t === Team.Red ? 'fr' : '');
    const line = h('div', { class: mine ? 'me' : '' });
    if (killer) line.append(h('span', { class: cls(killerTeam, mine === 'killer') }, mine === 'killer' ? 'You' : killer));
    const ic = weapon === WeaponId.Grenade ? icon('nade', 'i') : weapon === WeaponId.Knife ? icon('knife', 'i') : killer ? icon('gun', 'fill') : icon('skull', 'i');
    if (weapon === WeaponId.Grenade || weapon === WeaponId.Knife || !killer) ic.style.cssText = 'width:14px;height:14px;fill:none;stroke:#e8eef3;stroke-width:2';
    line.append(ic as unknown as Node);
    if (headshot) line.append(icon('head', 'fill hs') as unknown as Node);
    line.append(h('span', { class: cls(victimTeam, mine === 'victim') }, mine === 'victim' ? 'You' : victim));
    const feed = this.els.feed!;
    feed.appendChild(line);
    this.feedItems.push({ el: line, until: now + 5200 });
    while (this.feedItems.length > 4) this.feedItems.shift()!.el.remove();
  }

  /** The big number before the match starts; null hides it. */
  setCountdown(text: string | null): void {
    const el = this.els.count!;
    if (text === null) {
      show(el, false);
      return;
    }
    if (el.textContent !== text || el.style.display === 'none') {
      setText(el, text);
      show(el, true);
      el.classList.remove('pop');
      void el.offsetWidth;
      el.classList.add('pop');
    }
  }

  notice(text: string, now: number, ms = 3500): void {
    setText(this.els.banner!, text);
    show(this.els.banner!, true);
    this.noticeUntil = now + ms;
  }

  // --- name tags -----------------------------------------------------------------------------------------

  setTagName(slot: number, name: string, team: Team): void {
    const el = this.tags[slot];
    if (!el) return;
    setText(this.tagNames[slot]!, name);
    el.className = `tag ${team === Team.Blue ? 'b' : 'r'}`;
  }

  /** Places a tag at a point in design pixels, or hides it. */
  placeTag(slot: number, visible: boolean, x: number, y: number): void {
    const el = this.tags[slot];
    if (!el) return;
    if (!visible) {
      if (el.style.display !== 'none') el.style.display = 'none';
      return;
    }
    if (el.style.display !== 'block') el.style.display = 'block';
    el.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
  }

  // --- death, pause, scoreboard --------------------------------------------------------------------------

  showDeath(info: DeathInfo | null, primary: WeaponId): void {
    const el = this.els.death!;
    if (!info) {
      show(el, false);
      return;
    }
    this.deathPrimary = primary;
    clear(el);
    const resp = h('div.resp');
    this.els.resp = resp;
    const picks = this.picksRow();
    show(picks, false);
    el.append(
      h('small', info.self ? 'YOU DIED' : 'KILLED BY'),
      h('h2', info.self ? 'Out of the fight' : info.killer),
      h('p', info.self ? info.weapon : `with ${info.weapon} from ${Math.round(info.distance)} m`),
      resp,
      h('button.btn.sm.cut', { onclick: () => show(picks, picks.style.display === 'none') }, icon('swap'), 'Change loadout'),
      picks,
    );
    show(el, true);
  }

  /** The primary weapons as a row of buttons; the choice applies from the next spawn. */
  private picksRow(): HTMLElement {
    const picks = h('div.picks');
    const draw = (): void => {
      clear(picks);
      for (const id of PRIMARY_WEAPONS) {
        picks.appendChild(
          h(
            'button',
            {
              class: `pick${id === this.deathPrimary ? ' sel' : ''}`,
              onclick: () => {
                this.deathPrimary = id;
                this.onLoadout?.(id);
                draw();
              },
            },
            icon('gun', 'fill'),
            WEAPON_NAMES[id] ?? '',
          ),
        );
      }
    };
    draw();
    return picks;
  }

  /** Tells the HUD which primary is chosen, so its weapon pickers highlight the right one. */
  setPrimary(id: WeaponId): void {
    this.deathPrimary = id;
  }

  setRespawn(seconds: number): void {
    const el = this.els.resp;
    if (el) setText(el, seconds > 0 ? `RESPAWN IN ${Math.ceil(seconds)}` : 'RESPAWNING');
  }

  get overlayOpen(): boolean {
    return this.els.overlay!.style.display !== 'none';
  }

  closeOverlay(): void {
    show(this.els.overlay!, false);
    clear(this.els.overlay!);
    this.els.boardBtn!.classList.remove('down');
  }

  showPause(inMatch: boolean): void {
    const o = this.els.overlay!;
    clear(o);
    o.append(
      h(
        'div.pmenu',
        h('h3', 'Paused'),
        h('button.btn.pri.cut', { onclick: () => this.onResume?.() }, icon('play'), 'Resume'),
        h('button.btn.cut', { onclick: () => this.onSettings?.() }, icon('gear'), 'Settings'),
        h('button.btn.cut.danger', { onclick: () => this.confirmLeave() }, icon('back'), inMatch ? 'Leave match' : 'Leave'),
        h('small', 'WEAPON FOR YOUR NEXT SPAWN'),
        this.picksRow(),
      ),
    );
    show(o, true);
  }

  confirmLeave(): void {
    const o = this.els.overlay!;
    clear(o);
    o.append(
      h(
        'div.panel.cut',
        h('h3', 'Leave the match?'),
        h('p', 'A bot takes your place and your team plays on without you.'),
        h(
          'div.row',
          h('button.btn.cut', { onclick: () => this.onResume?.() }, 'Stay'),
          h('span.sp'),
          h('button.btn.cut.danger', { onclick: () => this.onLeave?.() }, 'Leave'),
        ),
      ),
    );
    show(o, true);
  }

  setScoreRows(rows: ScoreRow[], me: number): void {
    this.boardRows = rows;
    this.boardMe = me;
    const table = this.els.overlay!.querySelector('.sb');
    if (table) table.replaceWith(scoreTable(rows, me));
  }

  showScoreboard(on: boolean, title: string): void {
    const o = this.els.overlay!;
    this.els.boardBtn!.classList.toggle('down', on);
    if (!on) {
      if (o.querySelector('.board')) this.closeOverlay();
      return;
    }
    clear(o);
    o.append(h('div.board.cut', h('h3', h('span', 'SCOREBOARD'), h('span', title)), scoreTable(this.boardRows, this.boardMe)));
    show(o, true);
  }

  setDebug(text: string | null): void {
    const el = this.els.dbg!;
    show(el, text !== null);
    if (text !== null) setText(el, text);
  }

  dispose(): void {
    this.root.remove();
  }
}

/** The scoreboard table used in the match and on the results screen. */
export function scoreTable(rows: readonly ScoreRow[], me: number): HTMLElement {
  const body = h('tbody');
  const sorted = [...rows].sort((a, b) => a.team - b.team || b.score - a.score || b.kills - a.kills);
  let last: Team | null = null;
  for (const r of sorted) {
    if (last !== null && r.team !== last) body.appendChild(h('tr.gap', h('td', { colspan: 6 })));
    last = r.team;
    const name = h('td');
    if (r.isBot) name.append(icon('bot') as unknown as Node);
    name.append(r.name);
    body.appendChild(
      h(
        'tr',
        { class: `${r.team === Team.Blue ? 'b' : 'r'}${r.id === me ? ' me' : ''}${r.connected ? '' : ' gone'}` },
        name,
        h('td', String(r.kills)),
        h('td', String(r.deaths)),
        h('td', String(r.assists)),
        h('td', String(r.score)),
        h('td', r.isBot ? '–' : r.connected ? String(Math.round(r.ping)) : 'off'),
      ),
    );
  }
  return h(
    'div.sb',
    h('table', h('thead', h('tr', h('th', 'PLAYER'), h('th', 'K'), h('th', 'D'), h('th', 'A'), h('th', 'SCORE'), h('th', 'PING'))), body),
  );
}
