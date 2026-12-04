/**
 * The application around a match: start-up, sign-in, the menus, joining and leaving rooms, and the frame
 * loop. One room at a time; the room's messages decide which screen is showing.
 */
import {
  DEFAULT_MAP,
  MAP_IDS,
  MAP_NAMES,
  MATCH,
  Msg,
  getMap,
  initPhysics,
  type BotDifficulty,
  type LobbyState,
  type MatchEndMsg,
  type MatchStartMsg,
  type NoticeMsg,
  type RoomSettings,
  type WeaponId,
  type WelcomeMsg,
} from '@dustline/shared';
import * as THREE from 'three';
import { audio } from './audio/Audio';
import { Game } from './game/Game';
import { ApiError, api, canSignIn, devUser, type ServerConfig } from './net/api';
import { CloseCode, JoinFailure, RoomLink, type RoomHandlers } from './net/connection';
import { isPortrait, isTouch, urlParams } from './platform/device';
import { settings } from './platform/settings';
import { mark } from './platform/boot';
import { tg } from './platform/telegram';
import { Gfx, qualityForCost } from './render/Renderer';
import { weaponMaterial, weaponModel } from './render/weapons';
import { HudEditor } from './ui/HudEditor';
import { segmented } from './ui/controls';
import { h } from './ui/dom';
import { icon } from './ui/icons';
import { busy, click, confirmBox, copyText, dialog, toast, type Dialog } from './ui/overlay';
import { LoadoutScreen } from './ui/screens/Loadout';
import { LobbyScreen, fmtTime } from './ui/screens/Lobby';
import { MatchEndScreen } from './ui/screens/MatchEnd';
import { MenuScreen } from './ui/screens/Menu';
import { SettingsScreen } from './ui/screens/Settings';
import { StatsScreen } from './ui/screens/Stats';
import { stage } from './ui/stage';

/** Remembers the room across a reload of the page, so a refresh mid-match drops the player back in. */
const ROOM_KEY = 'dustline.room';
const MENU_FOV = 58;
/** Ways a room closes that mean "do not come back": normal close, leaving, kicked, replaced, room shut. */
/** Join errors that trying again will not change: sign-in, banned, full, outdated client. */
const REFUSED: ReadonlySet<number> = new Set([4401, 4403, 4409, 4426]);
const DELIBERATE: ReadonlySet<number> = new Set([1000, 4000, CloseCode.Kicked, CloseCode.Replaced, CloseCode.RoomClosed]);
const PRACTICE_KEY = 'dustline.practice';

/** What the player chose for practice last time. */
function readPractice(): { skill: BotDifficulty; kills: number; map: string } {
  const out = { skill: 'normal' as BotDifficulty, kills: MATCH.scoreLimit as number, map: DEFAULT_MAP };
  try {
    const raw = JSON.parse(localStorage.getItem(PRACTICE_KEY) ?? 'null') as { skill?: unknown; kills?: unknown; map?: unknown } | null;
    if (raw && (raw.skill === 'easy' || raw.skill === 'normal' || raw.skill === 'hard')) out.skill = raw.skill;
    if (raw && typeof raw.kills === 'number' && (MATCH.scoreLimitOptions as readonly number[]).includes(raw.kills)) out.kills = raw.kills;
    if (raw && typeof raw.map === 'string' && MAP_IDS.includes(raw.map)) out.map = raw.map;
  } catch {
    /* nothing stored, or storage blocked */
  }
  return out;
}

interface Overlay {
  el: HTMLElement;
  dispose(): void;
  /** Hide the screen underneath, so the 3D scene shows through. */
  clear: boolean;
}

export class App {
  private readonly gfx: Gfx;
  private readonly menu: MenuScreen;
  private lobbyScreen: LobbyScreen | null = null;
  private endScreen: MatchEndScreen | null = null;
  private base: HTMLElement | null = null;
  private readonly overlays: Overlay[] = [];
  private spinner: Dialog | null = null;

  private config: ServerConfig | null = null;
  private signedIn = false;
  private link: RoomLink | null = null;
  private welcome: WelcomeMsg | null = null;
  private lobby: LobbyState | null = null;
  private game: Game | null = null;
  private lastStart: MatchStartMsg | null = null;
  /** A match that began before the physics library had arrived. */
  private pendingStart: MatchStartMsg | null = null;
  private physics: Promise<void> | null = null;
  private physicsReady = false;
  private joining = false;
  /** A practice room starts by itself the first time its lobby arrives. */
  private autoStart = false;
  private rejoining = false;
  private practiceRules: Partial<RoomSettings> = {};

  private last = 0;
  private time = 0;
  private benchmarking = false;
  /** The backdrop that loadMapSoon() is about to build. */
  private wantMap = DEFAULT_MAP;
  private mapPending = false;
  private showcase: THREE.Mesh | null = null;
  private showcaseId = -1;
  private showcaseMaterial: THREE.MeshStandardMaterial | null = null;
  private readonly rotate: HTMLElement;
  private readonly v = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();

  constructor(canvas: HTMLCanvasElement) {
    this.gfx = new Gfx(canvas, settings.quality);
    this.gfx.drawViewLayer = false;
    this.gfx.setFov(MENU_FOV);
    this.menu = new MenuScreen({
      friends: () => this.friendsDialog(),
      practice: () => this.practiceDialog(),
      loadout: () => this.openLoadout(),
      settings: () => this.openSettings(),
      stats: () => this.openOverlay(new StatsScreen(() => this.closeOverlay()), false),
    });
    this.rotate = h(
      'div.rotate',
      { style: 'display:none' },
      icon('rotate', ''),
      'ROTATE YOUR PHONE',
      h('small', 'Dustline plays in landscape. If the screen does not turn, switch on auto-rotate.'),
    );
    document.body.appendChild(this.rotate);
  }

  // --- start-up ------------------------------------------------------------------------------------------

  /** Brings the menu up; `shown` runs once the first screen is ready to be seen. */
  async boot(shown: () => void): Promise<void> {
    const gfx = this.gfx;
    const onResize = (): void => {
      gfx.resize(window.innerWidth, window.innerHeight);
      this.checkOrientation();
    };
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    stage.onResize(onResize);
    onResize();

    this.applySettings();
    settings.onChange(() => this.applySettings());
    void settings.loadCloud();
    audio.init();
    void audio.prepare();
    audio.setMusic(true);

    // the physics library is a megabyte: it arrives behind the menu, and only a match waits for it
    this.loadPhysics().catch((e: unknown) => console.warn('[app] the physics library has not loaded yet', e));
    // someone arriving by a Join button wants the lobby, not the menu: the backdrop is built once the
    // lobby is on screen, while the join is already on its way
    const headed = canSignIn() && this.launchRoom() !== null;
    if (!headed) {
      this.loadMenuMap(DEFAULT_MAP);
      mark('map');
    }
    this.showBase(this.menu.el);
    this.menu.setStatus(false, 'Connecting…');
    if (tg.displayName) this.menu.setProfile(tg.displayName, 1, 0);
    requestAnimationFrame(this.frame);
    shown();

    // a tap is the earliest moment a browser allows fullscreen
    if (isTouch) {
      const first = (): void => {
        window.removeEventListener('pointerup', first, true);
        this.goFullscreen();
      };
      window.addEventListener('pointerup', first, true);
      tg.requestFullscreen();
    }

    // the speed test and the sign-in do not wait for each other
    void this.signIn();
    await this.measure();
  }

  /**
   * First launch: time the menu's scene for two seconds and pick the preset that will hold 60 fps. It
   * only runs at the menu; a match that starts meanwhile stops it, and it is tried again later.
   */
  private async measure(): Promise<void> {
    if (settings.current.measured !== null || this.benchmarking) return;
    const busy = (): boolean => this.game !== null || this.pendingStart !== null || this.link !== null || this.joining;
    if (busy() || !this.gfx.map) return;
    this.benchmarking = true;
    try {
      this.placeMenuCamera(0);
      const ms = await this.gfx.benchmark(2000, busy);
      if (ms !== null) settings.update({ measured: qualityForCost(ms) });
    } finally {
      this.benchmarking = false;
    }
  }

  /** The room this launch is headed for: a Join button, a shared link, or a reload in the middle of something. */
  private launchRoom(): { code: string; stored: boolean } | null {
    const stored = sessionStorage.getItem(ROOM_KEY);
    const code = tg.startParam || stored || '';
    return /^[A-Za-z0-9]{3,8}$/.test(code) ? { code, stored: code === stored && !tg.startParam } : null;
  }

  /**
   * Builds the 3D backdrop a moment from now, so that the screen which has just been put up is painted
   * first. Building it takes the main thread for a while, longest on slow phones.
   */
  private loadMapSoon(id: string): void {
    this.wantMap = id;
    if (this.mapPending) return;
    this.mapPending = true;
    const build = (): void => {
      if (!this.mapPending) return;
      this.mapPending = false;
      // a match loads its own map
      if (this.game || this.pendingStart) return;
      this.loadMenuMap(this.wantMap);
      mark('map');
      void this.measure();
    };
    // by the second animation frame, what is on screen now has been painted
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(build, 30)));
    // a hidden tab gets no animation frames
    window.setTimeout(build, 1500);
  }

  private applySettings(): void {
    const s = settings.current;
    audio.setVolumes(s.master, s.sfx, s.music);
    tg.hapticsEnabled = s.haptics;
    if (settings.quality !== this.gfx.quality) this.gfx.setQuality(settings.quality);
  }

  private goFullscreen(): void {
    if (tg.active) {
      tg.requestFullscreen();
      return;
    }
    // a plain mobile browser: fullscreen is also what lets the page ask for landscape
    const el = document.documentElement;
    if (document.fullscreenElement || !el.requestFullscreen) return;
    void el
      .requestFullscreen({ navigationUI: 'hide' })
      .then(() => (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
      .catch(() => {});
  }

  private checkOrientation(): void {
    const portrait = isTouch && isPortrait();
    this.rotate.style.display = portrait ? '' : 'none';
    // Telegram locks to the orientation the phone is in at that moment, so only once it is landscape
    if (isTouch && !portrait) tg.lockOrientation();
  }

  private async signIn(): Promise<void> {
    if (!canSignIn()) {
      this.menu.setStatus(false, import.meta.env.DEV ? 'Add ?dev=1&user=1 to the address to sign in as a test player' : 'Open Dustline from Telegram to play');
      return;
    }
    for (let attempt = 0; ; attempt++) {
      try {
        const [config, me] = await Promise.all([api.config(), api.me()]);
        this.config = config;
        this.signedIn = true;
        mark('signed-in');
        this.menu.setProfile(me.profile.name, me.profile.level, me.profile.progress);
        this.menu.setStatus(true, me.rank ? `Signed in as ${me.profile.name}, rank #${me.rank}` : `Signed in as ${me.profile.name}`);
        break;
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          this.menu.setStatus(false, e.message);
          return;
        }
        this.menu.setStatus(false, 'Cannot reach the game server. Trying again…');
        await new Promise((r) => setTimeout(r, Math.min(8000, 1500 + attempt * 1500)));
      }
    }

    const room = this.launchRoom();
    if (room) await this.join(room.code, room.stored);
    else if (import.meta.env.DEV && urlParams.get('auto') === 'practice') await this.practice();
    // the join may have failed and left the menu without its backdrop
    if (!this.gfx.map && !this.game) this.loadMapSoon(this.lobby?.settings.map ?? DEFAULT_MAP);
  }

  // --- screens -------------------------------------------------------------------------------------------

  private showBase(el: HTMLElement | null): void {
    if (this.base === el) return;
    this.base?.remove();
    this.base = el;
    if (el) stage.el.prepend(el);
    this.syncOverlays();
    this.syncBack();
  }

  private openOverlay(screen: { el: HTMLElement; dispose(): void }, clear: boolean): void {
    this.overlays.push({ el: screen.el, dispose: () => screen.dispose(), clear });
    stage.el.appendChild(screen.el);
    this.syncOverlays();
    this.syncBack();
  }

  private closeOverlay(): void {
    const o = this.overlays.pop();
    if (!o) return;
    o.dispose();
    this.syncOverlays();
    this.syncBack();
    if (this.overlays.length === 0) this.setShowcase(-1);
  }

  private closeAllOverlays(): void {
    while (this.overlays.length > 0) this.closeOverlay();
  }

  private syncOverlays(): void {
    const clear = this.overlays.some((o) => o.clear);
    if (this.base) this.base.style.display = clear ? 'none' : '';
  }

  /** Telegram's back button always does the obvious thing for whatever is on screen. */
  private syncBack(): void {
    if (this.overlays.length > 0) tg.setBack(() => this.closeOverlay());
    else if (this.game) tg.setBack(() => this.game?.hud.confirmLeave());
    else if (this.endScreen) tg.setBack(() => void this.leaveRoom());
    else if (this.lobbyScreen && this.base === this.lobbyScreen.el) tg.setBack(() => void this.askLeaveLobby());
    else tg.setBack(null);
  }

  private async askLeaveLobby(): Promise<void> {
    const yes = await confirmBox({ title: 'Leave the room?', text: 'You can come back with the same link.', yes: 'Leave', danger: true });
    if (yes) this.leaveRoom();
  }

  private openLoadout(): void {
    const screen = new LoadoutScreen(
      settings.current.primary,
      (id) => this.pickPrimary(id),
      () => this.closeOverlay(),
    );
    this.setShowcase(settings.current.primary);
    this.openOverlay({ el: screen.el, dispose: () => screen.el.remove() }, true);
  }

  private pickPrimary(id: WeaponId): void {
    settings.update({ primary: id });
    this.link?.send(Msg.Loadout, { primary: id });
    this.setShowcase(id);
  }

  private openSettings(): void {
    const screen = new SettingsScreen(
      () => this.closeOverlay(),
      () => {
        const editor = new HudEditor(() => this.closeOverlay());
        this.openOverlay(editor, false);
      },
    );
    this.openOverlay(screen, false);
  }

  private friendsDialog(): void {
    const input = h('input.field', { maxlength: 8, placeholder: 'CODE', autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
    const go = (): void => {
      const code = input.value.trim().toUpperCase();
      if (!/^[A-Z0-9]{3,8}$/.test(code)) {
        toast('Type the room code your friend sent you.', 'warn');
        return;
      }
      d.close();
      void this.join(code, false);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') go();
      e.stopPropagation();
    });
    const d = dialog(
      h(
        'div.panel.cut.dlg',
        h('h3', 'Play with friends'),
        h(
          'button.btn.pri.cut',
          {
            style: 'justify-content:center',
            onclick: () => {
              click();
              d.close();
              void this.createRoom();
            },
          },
          icon('plus'),
          'Create a room',
        ),
        h('div.or', 'OR JOIN ONE'),
        h('div.row', input, h('button.btn.cut', { style: 'flex:none', onclick: go }, 'Join')),
      ),
    );
  }

  /** Practice asks only what matters for a warm-up: how good the bots are and how long it lasts. */
  private practiceDialog(): void {
    const saved = readPractice();
    let skill: BotDifficulty = saved.skill;
    let kills: number = saved.kills;
    let map: string = saved.map;
    const d = dialog(
      h(
        'div.panel.cut.dlg',
        h('h3', 'Practice vs bots'),
        h(
          'div.opts',
          h('label', 'Map'),
          segmented(
            MAP_IDS.map((id) => ({ value: id, label: MAP_NAMES[id] ?? id })),
            map,
            (v) => {
              map = v;
              this.loadMenuMap(v);
            },
          ),
          h('label', 'Bot skill'),
          segmented(
            [
              { value: 'easy' as BotDifficulty, label: 'Easy' },
              { value: 'normal' as BotDifficulty, label: 'Normal' },
              { value: 'hard' as BotDifficulty, label: 'Hard' },
            ],
            skill,
            (v) => (skill = v),
          ),
          h('label', 'Kills to win'),
          segmented(
            MATCH.scoreLimitOptions.map((v) => ({ value: v as number, label: String(v) })),
            kills,
            (v) => (kills = v),
          ),
        ),
        h('p', { style: 'margin:0' }, 'Seven bots fill both teams. Practice earns no XP.'),
        h(
          'button.btn.pri.cut',
          {
            style: 'justify-content:center',
            onclick: () => {
              click();
              d.close();
              try {
                localStorage.setItem(PRACTICE_KEY, JSON.stringify({ skill, kills, map }));
              } catch {
                /* storage blocked: the choice just is not remembered */
              }
              void this.practice({ botDifficulty: skill, scoreLimit: kills, map });
            },
          },
          icon('play'),
          'Start',
        ),
      ),
    );
  }

  // --- rooms ---------------------------------------------------------------------------------------------

  private setBusy(text: string | null): void {
    this.spinner?.close();
    this.spinner = text ? busy(text) : null;
  }

  private async createRoom(): Promise<void> {
    if (!this.signedIn || this.joining) return;
    this.setBusy('OPENING A ROOM');
    try {
      const { code } = await api.createRoom(false);
      await this.join(code, false);
    } catch (e) {
      this.setBusy(null);
      toast(e instanceof Error ? e.message : 'Could not open a room.', 'error');
    }
  }

  private async practice(rules: Partial<RoomSettings> = {}): Promise<void> {
    if (!this.signedIn || this.joining) return;
    this.setBusy('SETTING UP PRACTICE');
    try {
      const { code } = await api.createRoom(true);
      this.autoStart = true;
      this.practiceRules = rules;
      await this.join(code, false);
      if (this.link) this.setBusy('LOADING');
    } catch (e) {
      this.autoStart = false;
      this.setBusy(null);
      toast(e instanceof Error ? e.message : 'Could not start practice.', 'error');
    }
  }

  /** Joins a room by code. `quiet` is for the automatic rejoin after a reload: failure is not news. */
  private async join(code: string, quiet: boolean): Promise<void> {
    if (this.joining || this.link) return;
    this.joining = true;
    if (!this.spinner) this.setBusy('JOINING');
    try {
      const link = await RoomLink.join(code, this.handlers());
      this.link = link;
      sessionStorage.setItem(ROOM_KEY, code.toUpperCase());
      link.send(Msg.Loadout, { primary: settings.current.primary });
    } catch (e) {
      this.autoStart = false;
      sessionStorage.removeItem(ROOM_KEY);
      if (!quiet) toast(e instanceof JoinFailure ? e.message : 'Could not join the room.', 'error', 4000);
    } finally {
      this.joining = false;
      if (!this.autoStart || !this.link) this.setBusy(null);
    }
  }

  /** Tries to get back into a room after the connection died, for as long as the server holds the seat. */
  private async rejoin(code: string, reason: string): Promise<void> {
    if (this.rejoining) return;
    this.rejoining = true;
    const deadline = performance.now() + (this.welcome?.reconnectSec ?? 20) * 1000;
    if (this.game) this.game.setConnected(false);
    else toast('Connection lost. Reconnecting…', 'warn', 6000);
    try {
      for (;;) {
        try {
          const link = await RoomLink.join(code, this.handlers());
          this.link = link;
          link.send(Msg.Loadout, { primary: settings.current.primary });
          if (!this.game) toast('Reconnected');
          return;
        } catch (e) {
          // the room is gone, or it will not have this player back: no point trying again
          const final = e instanceof JoinFailure && REFUSED.has(e.code);
          const gone = e instanceof JoinFailure && /no longer exists/.test(e.message);
          if (final || gone || performance.now() > deadline) break;
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
      this.cleanupRoom();
      toast(reason || 'The connection to the room was lost.', 'warn', 4500);
    } finally {
      this.rejoining = false;
    }
  }

  private handlers(): RoomHandlers {
    return {
      welcome: (m) => {
        this.welcome = m;
        this.menu.setProfile(m.name, m.level, m.progress);
      },
      lobby: (m) => this.onLobby(m),
      matchStart: (m) => this.onMatchStart(m),
      snapshot: (bytes) => this.game?.onSnapshot(bytes),
      scores: (m) => this.game?.onScores(m),
      matchEnd: (m) => this.onMatchEnd(m),
      notice: (m) => this.onNotice(m),
      ping: (ms) => this.game?.onPing(ms),
      drop: () => {
        if (this.game) this.game.setConnected(false);
        else toast('Connection lost. Reconnecting…', 'warn', 6000);
      },
      reconnect: () => {
        if (this.game) this.game.setConnected(true);
        else toast('Reconnected');
      },
      leave: (reason, code) => {
        this.link = null;
        const room = this.lobby?.code ?? sessionStorage.getItem(ROOM_KEY);
        // a socket that died (tunnel, lift, switching from Wi-Fi) is not a decision to leave: the server
        // keeps the seat for a while, so go back for it
        if (room && !DELIBERATE.has(code)) {
          void this.rejoin(room, reason);
          return;
        }
        this.cleanupRoom();
        if (reason) toast(reason, 'warn', 4500);
      },
    };
  }

  private onNotice(m: NoticeMsg): void {
    if (this.game && m.kind !== 'error' && m.kind !== 'kicked') this.game.onNotice(m.text);
    else toast(m.text, m.kind === 'info' ? 'info' : m.kind === 'error' || m.kind === 'kicked' ? 'error' : 'warn', 4000);
    // a refused start must not leave the practice spinner up for ever
    if (this.autoStart && m.kind !== 'info') {
      this.autoStart = false;
      this.setBusy(null);
    }
  }

  private onLobby(m: LobbyState): void {
    this.lobby = m;
    const you = this.welcome?.you ?? -1;
    this.menu.setMap(MAP_NAMES[m.settings.map] ?? m.settings.map, `Team Deathmatch, first to ${m.settings.scoreLimit}`);
    if (m.phase === 'lobby') {
      this.pendingStart = null;
      if (this.game) this.endGame();
      this.endScreen?.dispose();
      this.endScreen = null;
      if (this.autoStart && m.practice && m.hostId === you) {
        this.autoStart = false;
        this.link?.send(Msg.Settings, this.practiceRules);
        this.link?.send(Msg.Start);
        return;
      }
      if (this.spinner && !this.joining) this.setBusy(null);
      if (!this.lobbyScreen) {
        this.lobbyScreen = new LobbyScreen({
          send: (type, payload) => this.link?.send(type, payload),
          leave: () => this.leaveRoom(),
          invite: () => void this.invite(),
          copyCode: () => void this.copyCode(),
          loadout: () => this.openLoadout(),
        });
      }
      this.lobbyScreen.update(m, you);
      mark('lobby');
      requestAnimationFrame(() => requestAnimationFrame(() => mark('lobby-painted')));
      this.showBase(this.lobbyScreen.el);
      // the lobby covers the scene, so the map for it is built after the lobby has been painted
      if (m.settings.map !== this.gfx.map?.id) this.loadMapSoon(m.settings.map);
      audio.setMusic(true);
    } else if (m.phase === 'ended') {
      this.endScreen?.setLobby(m);
    } else {
      this.game?.updateRoster(m.players);
    }
  }

  /** Starts fetching the physics library, or returns the fetch already under way. A failed one can be retried. */
  private loadPhysics(): Promise<void> {
    this.physics ??= initPhysics().then(
      () => {
        this.physicsReady = true;
        mark('physics');
      },
      (e: unknown) => {
        this.physics = null;
        throw e;
      },
    );
    return this.physics;
  }

  private onMatchStart(m: MatchStartMsg): void {
    this.lastStart = m;
    if (!this.physicsReady) {
      // a join link straight into a running match can get here before the physics library has arrived
      this.pendingStart = m;
      this.setBusy('LOADING');
      this.loadPhysics().then(
        () => {
          if (this.pendingStart !== m) return;
          this.pendingStart = null;
          this.onMatchStart(m);
        },
        (e: unknown) => {
          if (this.pendingStart !== m) return;
          this.pendingStart = null;
          console.error('[app] could not load the physics library', e);
          toast('This match could not be loaded. Check your connection and try again.', 'error', 6000);
          this.leaveRoom();
        },
      );
      return;
    }
    this.pendingStart = null;
    this.setBusy(null);
    this.autoStart = false;
    this.closeAllOverlays();
    this.lobbyScreen?.closeSettings();
    this.endScreen?.dispose();
    this.endScreen = null;
    if (this.game) this.endGame();
    this.setShowcase(-1);
    this.showBase(null);
    let game: Game;
    try {
      game = new Game(this.gfx, this.link!, m, {
        leave: () => this.leaveRoom(),
        openSettings: () => this.openSettings(),
      });
    } catch (e) {
      console.error('[app] could not start the match', e);
      toast('This match could not be loaded. Close the game and open it again.', 'error', 6000);
      this.leaveRoom();
      return;
    }
    this.game = game;
    game.enter();
    this.syncBack();
    if (import.meta.env.DEV) (window as unknown as { __game?: Game }).__game = game;
  }

  private onMatchEnd(m: MatchEndMsg): void {
    this.pendingStart = null;
    const you = this.welcome?.you ?? -1;
    const mapId = this.lastStart?.map ?? DEFAULT_MAP;
    const mine = m.rows.find((r) => r.id === you);
    if (this.game) this.endGame();
    this.closeAllOverlays();
    this.endScreen?.dispose();
    this.endScreen = new MatchEndScreen(m, you, this.lobby?.players ?? this.lastStart?.players ?? [], this.lobby, mapId, {
      rematch: () => this.link?.send(Msg.Rematch),
      toLobby: () => this.link?.send(Msg.ToLobby),
      leave: () => this.leaveRoom(),
      share: (text) => this.share(text),
    });
    this.showBase(this.endScreen.el);
    const won = m.winner !== null && mine?.team === m.winner;
    audio.play(won || m.winner === null ? 'victory' : 'defeat', { gain: 0.6 });
    if (m.xp && m.xp.levelAfter > m.xp.levelBefore) setTimeout(() => audio.play('levelup', { gain: 0.5 }), 1200);
    tg.haptic(won ? 'success' : 'warning');
    if (m.xp) this.menu.setProfile(this.welcome?.name ?? 'Player', m.xp.levelAfter, m.xp.progress);
  }

  private endGame(): void {
    this.game?.dispose();
    this.game = null;
    this.gfx.drawViewLayer = false;
    this.gfx.setFov(MENU_FOV);
    audio.setMusic(true);
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** Leaves on purpose and goes back to the main menu. */
  private leaveRoom(): void {
    this.link?.leave();
    this.link = null;
    this.cleanupRoom();
  }

  private cleanupRoom(): void {
    sessionStorage.removeItem(ROOM_KEY);
    this.autoStart = false;
    this.pendingStart = null;
    this.setBusy(null);
    this.closeAllOverlays();
    if (this.game) this.endGame();
    this.lobbyScreen?.dispose();
    this.lobbyScreen = null;
    this.endScreen?.dispose();
    this.endScreen = null;
    this.lobby = null;
    this.welcome = null;
    this.showBase(this.menu.el);
    if (!this.gfx.map) this.loadMapSoon(DEFAULT_MAP);
    else void this.measure();
    this.menu.setMap(MAP_NAMES[this.gfx.map?.id ?? DEFAULT_MAP] ?? 'Dust Yard', `Team Deathmatch, first to ${MATCH.scoreLimit}`);
    // the profile may have gained XP
    if (this.signedIn)
      void api
        .me()
        .then((me) => this.menu.setProfile(me.profile.name, me.profile.level, me.profile.progress))
        .catch(() => {});
  }

  private inviteLink(code: string): string {
    const c = this.config;
    if (c && c.bot && c.app) return `https://t.me/${c.bot}/${c.app}?startapp=${code}`;
    const url = new URL(location.href);
    url.search = '';
    url.searchParams.set('room', code);
    const dev = devUser();
    // a test player sharing a link wants the other tab signed in as somebody else
    if (dev !== null) {
      url.searchParams.set('dev', '1');
      url.searchParams.set('user', String(dev + 1));
    }
    return url.toString();
  }

  private async invite(): Promise<void> {
    const code = this.lobby?.code;
    if (!code) return;
    const link = this.inviteLink(code);
    if (tg.active && this.config?.bot) {
      tg.share(link, `Join my Dustline room ${code}. 4v4, first to ${this.lobby?.settings.scoreLimit ?? MATCH.scoreLimit}.`);
      return;
    }
    toast((await copyText(link)) ? 'Invite link copied' : `Room code: ${code}`);
  }

  private async copyCode(): Promise<void> {
    const code = this.lobby?.code;
    if (code && (await copyText(code))) toast('Room code copied');
  }

  private share(text: string): void {
    const code = this.lobby?.code ?? '';
    const link = this.inviteLink(code);
    if (tg.active && this.config?.bot) tg.share(link, text);
    else void copyText(`${text} ${link}`).then((ok) => toast(ok ? 'Copied. Paste it in your group.' : 'Could not copy the link.', ok ? 'info' : 'warn'));
  }

  // --- the menu's 3D background --------------------------------------------------------------------------

  private loadMenuMap(id: string): void {
    try {
      const map = getMap(id);
      if (this.gfx.map?.id !== map.id) this.gfx.loadMap(map);
      const s = this.lobby?.settings;
      this.menu.setMap(map.name, `Team Deathmatch, first to ${s?.scoreLimit ?? MATCH.scoreLimit}${s ? ` or ${fmtTime(s.timeLimitSec)}` : ''}`);
    } catch (e) {
      console.warn('[app] unknown map', id, e);
    }
  }

  /** A slow walk-height drift around the middle of the map. */
  private placeMenuCamera(t: number): void {
    const map = this.gfx.map;
    const cam = this.gfx.camera;
    if (!map) return;
    const b = map.bounds;
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const r = Math.min(b.maxX - b.minX, b.maxZ - b.minZ) * 0.3;
    const a = 0.6 + t * 0.022;
    cam.position.set(cx + Math.sin(a) * r, 7.5 + Math.sin(t * 0.11) * 0.6, cz + Math.cos(a) * r);
    cam.lookAt(cx - Math.sin(a) * r * 0.2, 1.4, cz - Math.cos(a) * r * 0.2);
    cam.updateMatrixWorld();
  }

  /** The weapon turning in front of the camera on the loadout screen; -1 removes it. */
  private setShowcase(id: number): void {
    if (id === this.showcaseId) return;
    this.showcaseId = id;
    if (this.showcase) {
      this.gfx.scene.remove(this.showcase);
      this.showcase = null;
    }
    if (id < 0) return;
    // its own, brighter paint: a gun on display should read against a dusk sky
    if (!this.showcaseMaterial) {
      this.showcaseMaterial = weaponMaterial().clone();
      this.showcaseMaterial.metalness = 0.1;
      this.showcaseMaterial.roughness = 0.6;
      this.showcaseMaterial.color.setScalar(2.2);
    }
    const mesh = new THREE.Mesh(weaponModel(id).whole, this.showcaseMaterial);
    mesh.frustumCulled = false;
    this.showcase = mesh;
    this.gfx.scene.add(mesh);
  }

  private placeShowcase(t: number): void {
    const mesh = this.showcase;
    if (!mesh) return;
    const cam = this.gfx.camera;
    // left of centre, where the loadout screen leaves the scene clear
    const aspect = stage.width / stage.height;
    this.v.set(-0.19 * aspect, 0.13, -1.05).applyMatrix4(cam.matrixWorld);
    mesh.position.copy(this.v);
    this.q.setFromAxisAngle(this.v.set(0, 1, 0), t * 0.7 + 1.2);
    mesh.quaternion.copy(cam.quaternion).multiply(this.q);
    mesh.scale.setScalar(1.15);
  }

  // --- frame loop ----------------------------------------------------------------------------------------

  private readonly frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    if (this.benchmarking) return;
    if (this.game) {
      this.game.frame(now);
      this.last = now;
      return;
    }
    const dt = this.last === 0 ? 0 : Math.max(0, Math.min(0.1, (now - this.last) / 1000));
    this.last = now;
    this.time += dt;
    this.endScreen?.tick(now);
    // the lobby and the results cover the whole screen: nothing to draw behind them
    const covered = this.base !== this.menu.el && this.base !== null && this.base.style.display !== 'none';
    if (covered && this.overlays.length === 0) return;
    this.placeMenuCamera(this.time);
    this.placeShowcase(this.time);
    this.gfx.render(dt);
  };
}
