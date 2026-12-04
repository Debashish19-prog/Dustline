/**
 * HUD editor: a copy of the in-match HUD whose controls can be dragged to a new place and resized.
 * The layout is saved with the other settings, so it follows the player through Telegram's CloudStorage.
 */
import { Team, WeaponId } from '@dustline/shared';
import { EDITABLE, Hud, type HudState } from '../hud/Hud';
import { settings, type HudTweak } from '../platform/settings';
import { h } from './dom';
import { click } from './overlay';
import { stage } from './stage';

const SAMPLE: HudState = {
  scoreBlue: 23,
  scoreRed: 19,
  timeLeft: 462,
  scoreLimit: 40,
  myTeam: Team.Blue,
  alive: true,
  health: 72,
  shielded: false,
  weapon: WeaponId.Ranger,
  mag: 24,
  reserve: 90,
  grenades: 1,
  spread: 0.02,
  tanHalfFov: 0.6,
  ads: 0,
  scoped: false,
  reload: -1,
  cook: -1,
  onEnemy: false,
  ping: 42,
  fps: 60,
  aiming: false,
  crouched: false,
  sprinting: false,
};

export class HudEditor {
  readonly el: HTMLElement;
  private readonly hud: Hud;
  private readonly layout: Record<string, HudTweak>;
  private selected: string | null = null;
  private readonly hint = h('p');

  constructor(onDone: () => void) {
    this.layout = JSON.parse(JSON.stringify(settings.current.hud)) as Record<string, HudTweak>;
    this.el = h('div.screen.over', { style: 'background:#0d1117;z-index:46', 'data-ui': '1' });
    const hud = new Hud(this.el);
    this.hud = hud;
    hud.showAllControls();
    hud.root.classList.add('editing');
    hud.update(SAMPLE, 0, 0);
    hud.applyLayout(this.layout);

    const size = (by: number) => () => {
      const name = this.selected;
      if (!name) return;
      const t = this.tweak(name);
      t.s = Math.round(Math.max(0.6, Math.min(1.6, t.s + by)) * 100) / 100;
      click();
      this.apply();
    };
    hud.root.appendChild(
      h(
        'div.editbar.cut',
        { 'data-bar': '1' },
        this.hint,
        h(
          'div.row',
          h('button.btn.sm.cut', { onclick: size(-0.1) }, 'Smaller'),
          h('button.btn.sm.cut', { onclick: size(0.1) }, 'Bigger'),
          h(
            'button.btn.sm.cut.danger',
            {
              onclick: () => {
                for (const k of Object.keys(this.layout)) delete this.layout[k];
                this.select(null);
                click();
                this.apply();
              },
            },
            'Reset',
          ),
          h(
            'button.btn.sm.pri.cut',
            {
              onclick: () => {
                click();
                settings.update({ hud: this.layout });
                onDone();
              },
            },
            'Done',
          ),
        ),
      ),
    );
    this.select(null);
    this.bind();
  }

  private tweak(name: string): HudTweak {
    let t = this.layout[name];
    if (!t) {
      t = { dx: 0, dy: 0, s: 1 };
      this.layout[name] = t;
    }
    return t;
  }

  private apply(): void {
    this.hud.applyLayout(this.layout);
  }

  private select(name: string | null): void {
    for (const n of EDITABLE) this.hud.control(n)?.classList.toggle('sel', n === name);
    this.selected = name;
    this.hint.textContent = name ? 'Drag to move it. Smaller and Bigger change its size.' : 'Drag any control to where your thumbs want it.';
  }

  private bind(): void {
    const root = this.hud.root;
    let drag: { id: number; name: string; x: number; y: number; dx: number; dy: number } | null = null;
    root.addEventListener('pointerdown', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-bar]')) return;
      let name: string | null = null;
      for (const n of EDITABLE) {
        const el = this.hud.control(n);
        if (el && el.contains(target)) name = n;
      }
      this.select(name);
      if (!name) return;
      const t = this.tweak(name);
      drag = { id: e.pointerId, name, x: e.clientX, y: e.clientY, dx: t.dx, dy: t.dy };
      root.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    root.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const t = this.tweak(drag.name);
      const k = stage.scale;
      t.dx = Math.round(Math.max(-stage.width, Math.min(stage.width, drag.dx + (e.clientX - drag.x) / k)));
      t.dy = Math.round(Math.max(-stage.height, Math.min(stage.height, drag.dy + (e.clientY - drag.y) / k)));
      this.apply();
    });
    const end = (e: PointerEvent): void => {
      if (drag && e.pointerId === drag.id) drag = null;
    };
    root.addEventListener('pointerup', end);
    root.addEventListener('pointercancel', end);
  }

  dispose(): void {
    this.hud.dispose();
    this.el.remove();
  }
}
