/**
 * The interface is designed on an 844 × 390 landscape phone and scaled as a whole to fit the screen,
 * so every screen and HUD element keeps its proportions on any device. Safe-area insets (notch, rounded
 * corners, Telegram's own controls) are passed to CSS as variables in design pixels.
 */
import { tg } from '../platform/telegram';

export const DESIGN_W = 844;
export const DESIGN_H = 390;

class Stage {
  /** Scaled container that all interface elements live in. */
  readonly el = document.createElement('div');
  /** CSS pixels per design pixel. */
  scale = 1;
  /** Size of the stage in design pixels. */
  width = DESIGN_W;
  height = DESIGN_H;
  private readonly listeners = new Set<() => void>();
  private probe: HTMLDivElement | null = null;

  mount(root: HTMLElement): void {
    this.el.className = 'stage';
    root.appendChild(this.el);
    // reads the browser's own safe-area insets, which CSS exposes only through env()
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
      'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.appendChild(probe);
    this.probe = probe;
    window.addEventListener('resize', () => this.layout());
    window.visualViewport?.addEventListener('resize', () => this.layout());
    tg.onLayoutChange = () => this.layout();
    this.layout();
  }

  onResize(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  layout(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    // fit the design height; never let the design get narrower than a 16:9 phone
    const k = Math.max(0.4, Math.min(h / DESIGN_H, w / 700, coarse ? 2.4 : 1.7));
    this.scale = k;
    this.width = w / k;
    this.height = h / k;
    const s = this.el.style;
    s.width = `${this.width}px`;
    s.height = `${this.height}px`;
    s.transform = `scale(${k})`;

    let top = 0;
    let right = 0;
    let bottom = 0;
    let left = 0;
    if (this.probe) {
      const cs = getComputedStyle(this.probe);
      top = parseFloat(cs.paddingTop) || 0;
      right = parseFloat(cs.paddingRight) || 0;
      bottom = parseFloat(cs.paddingBottom) || 0;
      left = parseFloat(cs.paddingLeft) || 0;
    }
    const t = tg.insets();
    top = Math.max(top, t.top);
    right = Math.max(right, t.right);
    bottom = Math.max(bottom, t.bottom);
    left = Math.max(left, t.left);
    s.setProperty('--st', `${top / k}px`);
    s.setProperty('--sr', `${right / k}px`);
    s.setProperty('--sb', `${bottom / k}px`);
    s.setProperty('--sl', `${left / k}px`);
    for (const fn of this.listeners) fn();
  }
}

export const stage = new Stage();
