/** Things that sit on top of whatever screen is showing: toasts, dialogs and the busy spinner. */
import { audio } from '../audio/Audio';
import { h } from './dom';
import { stage } from './stage';

let toastEl: HTMLElement | null = null;
let toastTimer = 0;

export function toast(text: string, kind: 'info' | 'warn' | 'error' = 'info', ms = 2800): void {
  if (!text) return;
  toastEl?.remove();
  clearTimeout(toastTimer);
  const el = h('div', { class: `toast${kind === 'info' ? '' : ` ${kind}`}` }, text);
  toastEl = el;
  stage.el.appendChild(el);
  if (kind !== 'info') audio.play('ui_error', { gain: 0.4 });
  toastTimer = window.setTimeout(() => {
    el.remove();
    if (toastEl === el) toastEl = null;
  }, ms);
}

export interface Dialog {
  el: HTMLElement;
  close(): void;
}

/** A panel in the middle of the screen over a dark scrim. Tapping the scrim closes it unless `modal`. */
export function dialog(content: HTMLElement, opts: { modal?: boolean; onClose?: () => void } = {}): Dialog {
  let open = true;
  const close = (): void => {
    if (!open) return;
    open = false;
    scrim.remove();
    opts.onClose?.();
  };
  const scrim = h(
    'div.scrim',
    {
      style: 'z-index:50',
      onpointerdown: (e: Event) => {
        if (e.target === scrim && !opts.modal) close();
      },
    },
    content,
  );
  stage.el.appendChild(scrim);
  return { el: scrim, close };
}

export function confirmBox(o: { title: string; text: string; yes: string; no?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    let answered = false;
    const answer = (v: boolean): void => {
      if (answered) return;
      answered = true;
      resolve(v);
      d.close();
    };
    const d = dialog(
      h(
        'div.panel.cut',
        h('h3', o.title),
        h('p', o.text),
        h(
          'div.row',
          h('button.btn.cut', { onclick: () => answer(false) }, o.no ?? 'Cancel'),
          h('span.sp'),
          h('button', { class: `btn cut${o.danger ? ' danger' : ' pri'}`, onclick: () => answer(true) }, o.yes),
        ),
      ),
      { onClose: () => answer(false) },
    );
  });
}

/** A spinner with a line of text; nothing underneath can be tapped until it is closed. */
export function busy(text: string): Dialog {
  return dialog(h('div.busy', h('div.spin'), text), { modal: true });
}

/** Copies text, reporting whether it worked (it can fail outside a secure context). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = h('textarea', { style: 'position:fixed;opacity:0' }) as HTMLTextAreaElement;
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** The button sound, for anything tapped in a menu. */
export function click(): void {
  audio.play('ui_click', { gain: 0.35 });
}
