/** Loadout: pick the primary weapon. The chosen gun turns in the 3D scene on the left. */
import { PRIMARY_WEAPONS, SECONDARY_WEAPON, WEAPONS, WEAPON_NAMES, type WeaponDef, type WeaponId } from '@dustline/shared';
import { clear, h } from '../dom';
import { icon } from '../icons';
import { click } from '../overlay';

const KIND: Record<string, string> = {
  ar: 'Assault rifle',
  smg: 'Submachine gun',
  sniper: 'Sniper rifle',
  shotgun: 'Shotgun',
  lmg: 'Machine gun',
  pistol: 'Pistol',
};

interface Stat {
  label: string;
  value: number;
  text: string;
}

const clamp01 = (v: number): number => Math.max(0.04, Math.min(1, v));

/** Bars for the weapon card. They are read straight off the numbers the simulation uses. */
export function weaponStats(w: WeaponDef): Stat[] {
  const perShot = w.damage * w.pellets;
  const reload = w.reloadPerShell ? w.reloadTime * w.magSize : w.reloadTime;
  return [
    { label: 'Damage', value: clamp01(perShot / 112), text: String(perShot) },
    { label: 'Fire rate', value: clamp01(w.rpm / 900), text: String(w.rpm) },
    { label: 'Range', value: clamp01(Math.min(w.falloffEnd, 100) / 100), text: w.falloffEnd >= 1000 ? 'Any' : `${w.falloffEnd} m` },
    { label: 'Accuracy', value: clamp01(1 - (w.adsSpread * 60 + w.hipSpread * 6 + w.recoilV * 6)), text: '' },
    { label: 'Handling', value: clamp01(1.25 - w.adsTime * 1.6 - reload * 0.09 - (1 - w.moveMult) * 2), text: '' },
    { label: 'Magazine', value: clamp01(w.magSize / 80), text: String(w.magSize) },
  ];
}

export class LoadoutScreen {
  readonly el: HTMLElement;
  private readonly list = h('div.wlist');
  private readonly info = h('div.winfo.cut');
  private current: WeaponId;

  constructor(
    current: WeaponId,
    private readonly onPick: (id: WeaponId) => void,
    onBack: () => void,
  ) {
    this.current = current;
    this.el = h(
      'div.screen.sub-s.clear.over',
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
        h('h2', 'LOADOUT'),
      ),
      h('div.load', this.list, this.info),
    );
    this.draw();
  }

  private draw(): void {
    clear(this.list);
    for (const id of PRIMARY_WEAPONS) {
      const w = WEAPONS[id]!;
      this.list.appendChild(
        h(
          'button',
          {
            class: `wcardb cut${id === this.current ? ' sel' : ''}`,
            onclick: () => {
              if (id === this.current) return;
              this.current = id;
              click();
              this.onPick(id);
              this.draw();
            },
          },
          icon('gun', 'fill'),
          h('b', w.name),
          h('small', KIND[w.kind] ?? w.kind),
        ),
      );
    }
    const w = WEAPONS[this.current]!;
    clear(this.info);
    this.info.append(h('small', (KIND[w.kind] ?? '').toUpperCase()), h('h3', w.name), h('p', w.blurb));
    for (const s of weaponStats(w)) {
      const fill = h('i');
      fill.style.width = `${Math.round(s.value * 100)}%`;
      this.info.appendChild(h('div.stat', h('span', { style: 'text-align:left;color:inherit' }, s.label), h('div.bar', fill), h('span', s.text)));
    }
    this.info.appendChild(
      h(
        'div.kit',
        h('span.chip', icon('gun', 'fill'), WEAPON_NAMES[SECONDARY_WEAPON] ?? 'Sidearm'),
        h('span.chip', icon('knife'), 'Knife'),
        h('span.chip', icon('nade'), 'Frag grenade'),
      ),
    );
  }
}
