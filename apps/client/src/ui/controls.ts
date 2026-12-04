/** Small form controls shared by the settings screen and the host's room settings. */
import { h } from './dom';
import { click } from './overlay';

/** A row of mutually exclusive buttons. */
export function segmented<T>(options: readonly { value: T; label: string }[], current: T, onPick: (v: T) => void): HTMLElement {
  const el = h('div.seg');
  const buttons = options.map((o) =>
    h(
      'button',
      {
        class: o.value === current ? 'on' : '',
        onclick: () => {
          for (const b of buttons) b.classList.remove('on');
          buttons[options.indexOf(o)]!.classList.add('on');
          click();
          onPick(o.value);
        },
      },
      o.label,
    ),
  );
  el.append(...buttons);
  return el;
}

export function toggle(current: boolean, onPick: (v: boolean) => void): HTMLElement {
  return segmented(
    [
      { value: false, label: 'Off' },
      { value: true, label: 'On' },
    ],
    current,
    onPick,
  );
}

export function slider(
  min: number,
  max: number,
  step: number,
  current: number,
  format: (v: number) => string,
  onChange: (v: number) => void,
): HTMLElement {
  const out = h('output', format(current));
  const input = h('input', { type: 'range', min, max, step }) as HTMLInputElement;
  input.value = String(current);
  input.addEventListener('input', () => {
    const v = Number(input.value);
    out.textContent = format(v);
    onChange(v);
  });
  return h('div.rng', input, out);
}

export const percent = (v: number): string => `${Math.round(v * 100)}`;
