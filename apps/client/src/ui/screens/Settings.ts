/** Settings: controls, graphics, sound and credits. Every change applies and saves at once. */
import { isTouch } from '../../platform/device';
import { ACTION_LABELS, DEFAULT_KEYS, settings, type Action } from '../../platform/settings';
import { tg } from '../../platform/telegram';
import { QUALITY_NAMES, type Quality } from '../../render/quality';
import { percent, segmented, slider, toggle } from '../controls';
import { clear, h } from '../dom';
import { icon } from '../icons';
import { click } from '../overlay';

type Tab = 'controls' | 'graphics' | 'sound' | 'about';

const keyName = (code: string): string =>
  code
    .replace(/^Key/, '')
    .replace(/^Digit/, '')
    .replace(/^Arrow/, 'Arrow ')
    .replace(/Left$/, ' (left)')
    .replace(/Right$/, ' (right)');

export class SettingsScreen {
  readonly el: HTMLElement;
  private readonly body = h('div.body');
  private readonly tabs = h('div.tabs');
  private tab: Tab = 'controls';
  private waitingKey: ((e: KeyboardEvent) => void) | null = null;

  constructor(
    onBack: () => void,
    private readonly onEditHud: () => void,
  ) {
    this.el = h(
      'div.screen.sub-s.over',
      { 'data-ui': '1' },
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
        h('h2', 'SETTINGS'),
        this.tabs,
      ),
      this.body,
    );
    this.draw();
  }

  private draw(): void {
    this.stopWaiting();
    clear(this.tabs);
    const names: [Tab, string][] = [
      ['controls', 'Controls'],
      ['graphics', 'Graphics'],
      ['sound', 'Sound'],
      ['about', 'Credits'],
    ];
    for (const [id, label] of names)
      this.tabs.appendChild(
        h(
          'button',
          {
            class: id === this.tab ? 'on' : '',
            onclick: () => {
              this.tab = id;
              click();
              this.draw();
            },
          },
          label,
        ),
      );
    clear(this.body);
    this.body.scrollTop = 0;
    if (this.tab === 'controls') this.body.appendChild(this.controls());
    else if (this.tab === 'graphics') this.body.appendChild(this.graphics());
    else if (this.tab === 'sound') this.body.appendChild(this.sound());
    else this.body.appendChild(this.about());
  }

  private controls(): HTMLElement {
    const s = settings.current;
    const el = h(
      'div.opts',
      h('label', 'Look sensitivity'),
      slider(0.2, 3, 0.05, s.sensitivity, (v) => v.toFixed(2), (v) => settings.update({ sensitivity: v })),
      h('label', 'Aiming sensitivity'),
      slider(0.2, 1.5, 0.05, s.adsSensitivity, (v) => v.toFixed(2), (v) => settings.update({ adsSensitivity: v })),
      h('label', 'Invert vertical look'),
      toggle(s.invertY, (v) => settings.update({ invertY: v })),
    );
    if (isTouch) {
      el.append(
        h('h4', 'Touch'),
        h('label', 'Swipe acceleration'),
        slider(0, 1, 0.05, s.lookAccel, percent, (v) => settings.update({ lookAccel: v })),
        h('label', 'Aim help'),
        segmented(
          [
            { value: 0, label: 'Off' },
            { value: 1, label: 'Light' },
            { value: 2, label: 'Full' },
          ],
          s.aimHelp,
          (v) => settings.update({ aimHelp: v }),
        ),
        h('p.note', 'Aim help slows the view near an enemy you can see and nudges it toward them while you steer. It never works through walls.'),
        h('label', 'Auto-fire'),
        toggle(s.autoFire, (v) => settings.update({ autoFire: v })),
        h('p.note', 'Fires by itself while the crosshair rests on an enemy in range.'),
        h('label', 'Vibration'),
        toggle(s.haptics, (v) => {
          settings.update({ haptics: v });
          if (v) tg.haptic('medium');
        }),
      );
    }
    el.append(
      h('h4', 'Buttons on screen'),
      h('label', 'HUD layout'),
      h(
        'button.btn.sm.cut',
        {
          style: 'justify-self:start',
          onclick: () => {
            click();
            this.onEditHud();
          },
        },
        'Edit layout',
      ),
    );
    if (!isTouch) {
      el.append(h('h4', 'Keyboard'), h('p.note', 'Mouse: left button fires, right button aims. 1 and 2 pick the weapon. Esc opens the pause menu.'));
      for (const a of Object.keys(ACTION_LABELS) as Action[]) {
        const b = h('button.keyb', keyName(s.keys[a]));
        b.addEventListener('click', () => this.rebind(a, b));
        el.append(h('label', ACTION_LABELS[a]), b);
      }
      el.append(
        h('label', ''),
        h(
          'button.btn.sm.cut',
          {
            style: 'justify-self:start',
            onclick: () => {
              settings.update({ keys: { ...DEFAULT_KEYS } });
              this.draw();
            },
          },
          'Reset keys',
        ),
      );
    }
    return el;
  }

  private rebind(action: Action, button: HTMLElement): void {
    this.stopWaiting();
    button.classList.add('wait');
    button.textContent = 'Press a key…';
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault();
      e.stopPropagation();
      this.stopWaiting();
      if (e.code !== 'Escape') {
        const keys = { ...settings.current.keys };
        // one key, one action: whatever had this key takes the old one
        for (const other of Object.keys(keys) as Action[]) if (other !== action && keys[other] === e.code) keys[other] = keys[action];
        keys[action] = e.code;
        settings.update({ keys });
      }
      this.draw();
    };
    this.waitingKey = onKey;
    window.addEventListener('keydown', onKey, true);
  }

  private stopWaiting(): void {
    if (this.waitingKey) window.removeEventListener('keydown', this.waitingKey, true);
    this.waitingKey = null;
  }

  private graphics(): HTMLElement {
    const s = settings.current;
    const measured = s.measured ? QUALITY_NAMES[s.measured] : 'Medium';
    return h(
      'div.opts',
      h('label', 'Quality'),
      segmented<'auto' | Quality>(
        [
          { value: 'auto', label: `Auto (${measured})` },
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
        ],
        s.quality,
        (v) => settings.update({ quality: v }),
      ),
      h('p.note', 'Auto uses the result of the speed test run on first launch. The picture also sharpens or softens by itself to hold the frame rate.'),
      h('label', 'Performance readout'),
      toggle(s.showFps, (v) => settings.update({ showFps: v })),
      h('label', 'Blood'),
      toggle(s.blood, (v) => settings.update({ blood: v })),
    );
  }

  private sound(): HTMLElement {
    const s = settings.current;
    return h(
      'div.opts',
      h('label', 'Master volume'),
      slider(0, 1, 0.05, s.master, percent, (v) => settings.update({ master: v })),
      h('label', 'Effects'),
      slider(0, 1, 0.05, s.sfx, percent, (v) => settings.update({ sfx: v })),
      h('label', 'Music'),
      slider(0, 1, 0.05, s.music, percent, (v) => settings.update({ music: v })),
    );
  }

  private about(): HTMLElement {
    return h(
      'div.credits',
      h('h4', 'DUSTLINE'),
      h('p', 'An original 4v4 team shooter made for Telegram. Its maps, characters, weapons, sounds and music were made for this game; none are taken from any other.'),
      h('h4', 'ART AND SOUND'),
      h('p', 'Every texture, model, effect, sound and piece of music is generated by the game itself from code written for it. No third-party art or audio files are included.'),
      h('h4', 'FONTS'),
      h('p', 'Black Ops One by James Grieshaber, Rajdhani by Indian Type Foundry and Inter by Rasmus Andersson, all under the SIL Open Font License 1.1.'),
      h('h4', 'SOFTWARE'),
      h('p', 'three.js (MIT), Rapier physics by Dimforge (Apache 2.0), Colyseus (MIT), Vite (MIT). Full list and licences are in CREDITS.md.'),
    );
  }

  dispose(): void {
    this.stopWaiting();
    this.el.remove();
  }
}
