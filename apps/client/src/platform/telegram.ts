/**
 * Everything the game needs from Telegram, behind one small object that also works in a plain browser.
 *
 * Telegram's script is only loaded when the page was opened by Telegram. Each feature is checked against
 * the client's version first, so an older Telegram simply gets fewer conveniences instead of an error.
 * Nothing here is trusted for security: the server validates the signed `initData` string itself.
 */

interface Insets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

interface TgWebApp {
  initData: string;
  initDataUnsafe: { start_param?: string; user?: { first_name?: string; username?: string } };
  version: string;
  platform: string;
  isFullscreen?: boolean;
  safeAreaInset?: Insets;
  contentSafeAreaInset?: Insets;
  isVersionAtLeast(v: string): boolean;
  ready(): void;
  expand(): void;
  close(): void;
  requestFullscreen?(): void;
  lockOrientation?(): void;
  unlockOrientation?(): void;
  disableVerticalSwipes?(): void;
  enableClosingConfirmation?(): void;
  disableClosingConfirmation?(): void;
  setHeaderColor?(c: string): void;
  setBackgroundColor?(c: string): void;
  setBottomBarColor?(c: string): void;
  onEvent(name: string, cb: (...a: unknown[]) => void): void;
  offEvent(name: string, cb: (...a: unknown[]) => void): void;
  openTelegramLink(url: string): void;
  BackButton?: { show(): void; hide(): void; onClick(cb: () => void): void; offClick(cb: () => void): void };
  HapticFeedback?: {
    impactOccurred(style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft'): void;
    notificationOccurred(type: 'error' | 'success' | 'warning'): void;
    selectionChanged(): void;
  };
  CloudStorage?: {
    setItem(key: string, value: string, cb?: (err: unknown, ok?: boolean) => void): void;
    getItem(key: string, cb: (err: unknown, value?: string) => void): void;
  };
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TgWebApp };
    TelegramWebviewProxy?: unknown;
  }
}

const SCRIPT = 'https://telegram.org/js/telegram-web-app.js';
const ZERO: Insets = { top: 0, bottom: 0, left: 0, right: 0 };

export type Haptic = 'light' | 'medium' | 'heavy' | 'select' | 'success' | 'warning' | 'error';

/** True when the page looks like it was opened by a Telegram client. */
function launchedByTelegram(): boolean {
  if (location.hash.includes('tgWebAppData') || location.hash.includes('tgWebAppVersion')) return true;
  if (typeof window.TelegramWebviewProxy !== 'undefined') return true;
  try {
    // Telegram's script keeps the launch parameters here so a reload stays signed in
    if (sessionStorage.getItem('__telegram__initParams')) return true;
  } catch {
    /* storage can be blocked */
  }
  return false;
}

function loadScript(src: string): Promise<boolean> {
  return new Promise((resolve) => {
    const el = document.createElement('script');
    el.src = src;
    el.async = true;
    const timer = setTimeout(() => resolve(false), 6000);
    el.onload = () => {
      clearTimeout(timer);
      resolve(true);
    };
    el.onerror = () => {
      clearTimeout(timer);
      resolve(false);
    };
    document.head.appendChild(el);
  });
}

class Telegram {
  private app: TgWebApp | null = null;
  private backHandler: (() => void) | null = null;
  private readonly backClick = (): void => this.backHandler?.();
  private closingConfirmation = false;
  /** Called when Telegram reports new safe areas or a change of fullscreen state. */
  onLayoutChange: (() => void) | null = null;
  hapticsEnabled = true;

  /** True when running inside Telegram with its API available. */
  get active(): boolean {
    return this.app !== null;
  }

  /** The signed launch string to send to the server, or '' outside Telegram. */
  get initData(): string {
    return this.app?.initData ?? '';
  }

  /** Display name for the menu before the server has answered. Never used for anything that matters. */
  get displayName(): string {
    return this.app?.initDataUnsafe.user?.first_name ?? '';
  }

  /** The room code the game was opened with (a Join button, or a shared link). */
  get startParam(): string {
    const fromUrl =
      new URLSearchParams(location.search).get('tgWebAppStartParam') ??
      new URLSearchParams(location.search).get('room');
    return (fromUrl ?? this.app?.initDataUnsafe.start_param ?? '').trim();
  }

  get platform(): string {
    return this.app?.platform ?? 'web';
  }

  private has(version: string): boolean {
    return this.app !== null && this.app.isVersionAtLeast(version);
  }

  async init(): Promise<void> {
    if (!launchedByTelegram()) return;
    if (!window.Telegram?.WebApp) await loadScript(SCRIPT);
    const app = window.Telegram?.WebApp;
    // outside Telegram the script still defines the object, with empty launch data
    if (!app || !app.initData) return;
    this.app = app;
    try {
      app.ready();
      app.expand();
      if (this.has('7.7')) app.disableVerticalSwipes?.();
      if (this.has('6.1')) {
        app.setHeaderColor?.('#0b0d10');
        app.setBackgroundColor?.('#0b0d10');
      }
      if (this.has('7.10')) app.setBottomBarColor?.('#0b0d10');
      const changed = (): void => this.onLayoutChange?.();
      for (const ev of ['safeAreaChanged', 'contentSafeAreaChanged', 'fullscreenChanged', 'viewportChanged'])
        app.onEvent(ev, changed);
      // a refused fullscreen request is not an error worth showing: the game still works in the sheet
      app.onEvent('fullscreenFailed', () => {});
    } catch (e) {
      console.warn('[telegram] setup failed', e);
    }
  }

  /** Asks for fullscreen. Must follow a tap on some clients. */
  requestFullscreen(): void {
    const app = this.app;
    if (!app || !this.has('8.0') || app.isFullscreen) return;
    try {
      app.requestFullscreen?.();
    } catch {
      /* not supported on this platform (desktop clients before 8.0, some web builds) */
    }
  }

  /** Locks the screen in whatever orientation it is in now. Call once the phone is in landscape. */
  lockOrientation(): void {
    if (!this.has('8.0')) return;
    try {
      this.app?.lockOrientation?.();
    } catch {
      /* ignored */
    }
  }

  unlockOrientation(): void {
    if (!this.has('8.0')) return;
    try {
      this.app?.unlockOrientation?.();
    } catch {
      /* ignored */
    }
  }

  /** Whether closing the game asks for confirmation first. On during a match. */
  setClosingConfirmation(on: boolean): void {
    if (!this.has('6.2') || on === this.closingConfirmation) return;
    this.closingConfirmation = on;
    try {
      if (on) this.app?.enableClosingConfirmation?.();
      else this.app?.disableClosingConfirmation?.();
    } catch {
      /* ignored */
    }
  }

  /** Shows Telegram's back button and routes it to `handler`; null hides it. */
  setBack(handler: (() => void) | null): void {
    this.backHandler = handler;
    const b = this.has('6.1') ? this.app?.BackButton : undefined;
    if (!b) return;
    try {
      b.offClick(this.backClick);
      if (handler) {
        b.onClick(this.backClick);
        b.show();
      } else {
        b.hide();
      }
    } catch {
      /* ignored */
    }
  }

  /** Space taken by the notch, rounded corners and Telegram's own controls, in CSS pixels. */
  insets(): Insets {
    const app = this.app;
    if (!app || !this.has('8.0')) return ZERO;
    const a = app.safeAreaInset ?? ZERO;
    const b = app.contentSafeAreaInset ?? ZERO;
    return {
      top: (a.top || 0) + (b.top || 0),
      bottom: (a.bottom || 0) + (b.bottom || 0),
      left: (a.left || 0) + (b.left || 0),
      right: (a.right || 0) + (b.right || 0),
    };
  }

  haptic(kind: Haptic): void {
    if (!this.hapticsEnabled) return;
    const h = this.has('6.1') ? this.app?.HapticFeedback : undefined;
    try {
      if (h) {
        if (kind === 'select') h.selectionChanged();
        else if (kind === 'success' || kind === 'warning' || kind === 'error') h.notificationOccurred(kind);
        else h.impactOccurred(kind);
      } else if ('vibrate' in navigator) {
        navigator.vibrate(kind === 'heavy' ? 28 : kind === 'medium' ? 16 : 8);
      }
    } catch {
      /* ignored */
    }
  }

  cloudGet(key: string): Promise<string | null> {
    const store = this.has('6.9') ? this.app?.CloudStorage : undefined;
    if (!store) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 3000);
      try {
        store.getItem(key, (err, value) => {
          clearTimeout(timer);
          resolve(err || !value ? null : value);
        });
      } catch {
        clearTimeout(timer);
        resolve(null);
      }
    });
  }

  cloudSet(key: string, value: string): void {
    const store = this.has('6.9') ? this.app?.CloudStorage : undefined;
    // CloudStorage values are limited to 4096 characters
    if (!store || value.length > 4096) return;
    try {
      store.setItem(key, value, () => {});
    } catch {
      /* ignored */
    }
  }

  /** Opens Telegram's "share" sheet with a link and a line of text. */
  share(url: string, text: string): void {
    const link = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
    if (this.app) this.app.openTelegramLink(link);
    else window.open(link, '_blank', 'noopener');
  }

  close(): void {
    this.app?.close();
  }
}

export const tg = new Telegram();
