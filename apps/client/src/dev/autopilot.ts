/**
 * Autopilot, for recording gameplay: /?dev=1&user=1&autopilot=1
 *
 * Plays the local player with the same brain the bots use, but through the front door: it presses the
 * on-screen controls with three synthetic thumbs (stick, look, fire) and taps the other buttons, so the
 * joystick moves and everything the player's own touches would do goes through the same code. It only
 * exists on a dev build; `pnpm record` (tools/record-gameplay.ts) is what uses it.
 *
 *   &skill=easy|normal|hard   how well it plays (default hard)
 *   &touches=1                draw a faint dot under each thumb
 */
import {
  BODY,
  Btn,
  EntFlag,
  MAX_PLAYERS,
  Team,
  angleDiff,
  dequantizePitch,
  dequantizeYaw,
  makeInput,
  type BuiltMap,
  type NetSession,
  type PhysicsWorld,
  type RemoteSample,
} from '@dustline/shared';
import { BotBrain, getNavGraph, initNav, makeBotSeen, type BotSense } from '@dustline/shared/bots';
import type { Input } from '../game/Input';
import { settings } from '../platform/settings';
import { stage } from '../ui/stage';

/** The parts of a running Game this reaches into. Most are private there; this is a dev tool. */
interface Inside {
  map: BuiltMap;
  input: Input;
  hud: {
    touch: { root: HTMLElement; joy: HTMLElement };
    killBanner(points: number, text: string, headshot: boolean): void;
  };
  session: NetSession;
  world: PhysicsWorld;
  characters: { list: { slot: number; sample: RemoteSample }[] };
  me: number;
  myTeam: Team;
  paused: boolean;
  disposed: boolean;
}

export interface AutopilotEvent {
  /** performance.now() when it happened. */
  t: number;
  type: 'spawn' | 'death' | 'kill' | 'assist';
}

// the same constants Input.ts turns touches into movement with
const TOUCH_LOOK = 0.0052;
const STICK_RADIUS = 44;
const DEAD_ZONE = 0.14;

class Thumb {
  down = false;
  x = 0;
  y = 0;
  downAt = -1e9;
  private readonly dot: HTMLElement | null;

  constructor(
    private readonly id: number,
    show: boolean,
  ) {
    if (show) {
      this.dot = document.createElement('div');
      this.dot.style.cssText =
        'position:fixed;left:0;top:0;width:38px;height:38px;margin:-19px 0 0 -19px;border-radius:50%;' +
        'background:rgba(255,255,255,.16);border:1.5px solid rgba(255,255,255,.4);pointer-events:none;' +
        'z-index:9999;display:none';
      document.body.appendChild(this.dot);
    } else this.dot = null;
  }

  private send(type: string, target: Element): void {
    target.dispatchEvent(
      new PointerEvent(type, {
        pointerId: this.id,
        pointerType: 'touch',
        clientX: this.x,
        clientY: this.y,
        buttons: type === 'pointerup' ? 0 : 1,
        bubbles: true,
        cancelable: true,
      }),
    );
    if (this.dot) {
      this.dot.style.display = this.down ? 'block' : 'none';
      this.dot.style.translate = `${this.x}px ${this.y}px`;
    }
  }

  press(target: Element, x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.down = true;
    this.downAt = performance.now();
    this.send('pointerdown', target);
  }

  move(root: Element, x: number, y: number): void {
    if (!this.down) return;
    this.x = x;
    this.y = y;
    this.send('pointermove', root);
  }

  lift(root: Element): void {
    if (!this.down) return;
    this.down = false;
    this.send('pointerup', root);
  }
}

class Pilot {
  private readonly cmd = makeInput();
  private readonly brain: BotBrain;
  private readonly sense: BotSense;
  private readonly root: HTMLElement;
  private readonly stick: Thumb;
  private readonly look: Thumb;
  private readonly fire: Thumb;
  private readonly nade: Thumb;
  private readonly taps: { thumb: Thumb; busy: boolean }[] = [];
  private wasAlive = false;
  private lastSeq = -1;
  private lastButtons = 0;
  private lastFrame = 0;
  private sprintWant = false;
  private sprintSince = 0;
  private readonly tapAt: Record<string, number> = {};

  constructor(
    readonly game: Inside,
    skill: 'easy' | 'normal' | 'hard',
    touches: boolean,
    private readonly events: AutopilotEvent[],
  ) {
    this.root = game.hud.touch.root;
    this.brain = new BotBrain(game.world, getNavGraph(game.map), game.map, skill, 4242 + game.me * 101);
    this.sense = {
      tick: 0,
      slot: game.me,
      team: game.myTeam,
      alive: false,
      health: 0,
      state: game.session.predictor.state,
      others: Array.from({ length: MAX_PLAYERS }, makeBotSeen),
    };
    this.stick = new Thumb(9001, touches);
    this.look = new Thumb(9002, touches);
    this.fire = new Thumb(9003, touches);
    this.nade = new Thumb(9004, touches);
    for (let i = 0; i < 3; i++) this.taps.push({ thumb: new Thumb(9010 + i, touches), busy: false });

    // note kills for whoever is choosing which part of a recording to show
    const hud = game.hud;
    const banner = hud.killBanner.bind(hud);
    hud.killBanner = (points, text, headshot) => {
      this.events.push({ t: performance.now(), type: text === 'ASSIST' ? 'assist' : 'kill' });
      banner(points, text, headshot);
    };
  }

  private control(name: string): HTMLElement | null {
    return this.root.querySelector<HTMLElement>(`[data-ctl="${name}"]`);
  }

  private centre(el: Element): { x: number; y: number } {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  /** A quick press of one of the HUD buttons: down now, up on the next frame. */
  private tap(name: string, now: number, gapMs = 0): void {
    if (now - (this.tapAt[name] ?? -1e9) < gapMs) return;
    const el = this.control(name);
    const free = this.taps.find((t) => !t.busy);
    if (!el || !free) return;
    this.tapAt[name] = now;
    const c = this.centre(el);
    free.busy = true;
    free.thumb.press(el, c.x, c.y);
  }

  releaseAll(): void {
    for (const t of [this.stick, this.look, this.fire, this.nade]) t.lift(this.root);
    for (const t of this.taps) {
      t.thumb.lift(this.root);
      t.busy = false;
    }
  }

  step(now: number): void {
    const game = this.game;
    const s = game.session;
    const input = game.input;
    const dt = Math.min(0.1, Math.max(0.001, (now - this.lastFrame) / 1000));
    this.lastFrame = now;

    // last frame's taps come up
    for (const t of this.taps) {
      if (t.busy) {
        t.thumb.lift(this.root);
        t.busy = false;
      }
    }

    const live = s.alive && input.enabled && !game.paused;
    if (!live) {
      if (this.wasAlive) this.events.push({ t: now, type: 'death' });
      this.wasAlive = false;
      this.releaseAll();
      return;
    }
    if (!this.wasAlive) {
      // a fresh life: the game has turned the view to the spawn direction and dropped every touch
      this.wasAlive = true;
      this.releaseAll();
      this.brain.face(input.yaw);
      this.lastSeq = s.predictor.seq;
      this.lastButtons = 0;
      this.events.push({ t: now, type: 'spawn' });
    }

    // --- what the brain can see ---
    const sense = this.sense;
    sense.alive = true;
    sense.team = game.myTeam;
    sense.health = s.header.ownHealth;
    for (const seen of sense.others) seen.present = false;
    for (const c of game.characters.list) {
      const seen = sense.others[c.slot];
      if (!seen || c.slot === game.me || !c.sample.present) continue;
      const f = c.sample.flags;
      seen.present = true;
      seen.alive = (f & EntFlag.Alive) !== 0;
      seen.team = f & EntFlag.Red ? Team.Red : Team.Blue;
      seen.x = c.sample.x;
      seen.y = c.sample.y;
      seen.z = c.sample.z;
      seen.height = f & EntFlag.Crouched ? BODY.crouchHeight : BODY.standHeight;
    }

    // --- think once for each simulation tick that has gone by, so its timers and turn rate stay true ---
    const cmd = this.cmd;
    const seq = s.predictor.seq;
    const ticks = Math.max(1, Math.min(4, seq - this.lastSeq));
    for (let i = ticks - 1; i >= 0; i--) {
      sense.tick = seq + 1 - i;
      this.brain.think(sense, cmd);
    }
    this.lastSeq = seq;
    const b = cmd.buttons;
    const rose = b & ~this.lastButtons;
    this.lastButtons = b;
    const k = stage.scale;
    const W = window.innerWidth;
    const H = window.innerHeight;

    // --- right thumb: drag to turn the view to where the brain is aiming ---
    const dyaw = angleDiff(input.yaw, dequantizeYaw(cmd.yaw));
    const dpitch = dequantizePitch(cmd.pitch) - input.pitch;
    const cfg = settings.current;
    const k0 = TOUCH_LOOK * cfg.sensitivity * input.zoomScale * input.assistScale * (input.aiming ? cfg.adsSensitivity : 1);
    const angle = Math.hypot(dyaw, dpitch);
    if (angle > 1e-5 && k0 > 0) {
      // a fast swipe turns further than a slow one; find the swipe length that gives this angle
      const turned = (dist: number): number =>
        dist * k0 * (1 + cfg.lookAccel * Math.min(1, Math.max(0, (dist / dt - 250) / 1100)) * 1.1);
      let lo = 0;
      let hi = angle / k0;
      for (let i = 0; i < 14; i++) {
        const mid = (lo + hi) / 2;
        if (turned(mid) < angle) lo = mid;
        else hi = mid;
      }
      const dist = (lo + hi) / 2;
      const dx = (-dyaw / angle) * dist * k;
      const dy = (-dpitch / angle) * dist * k * (cfg.invertY ? -1 : 1);
      let x = this.look.x + dx;
      let y = this.look.y + dy;
      const out = x < W * 0.46 || x > W * 0.82 || y < H * 0.14 || y > H * 0.64;
      if (!this.look.down || out) {
        // off the edge of the screen: pick the thumb up and put it back in the middle
        this.look.lift(this.root);
        this.look.press(this.root, W * 0.64, H * 0.4);
        x = this.look.x + dx;
        y = this.look.y + dy;
      }
      this.look.move(this.root, x, y);
    } else if (this.look.down && now - this.look.downAt > 1500) {
      this.look.lift(this.root);
    }

    // --- left thumb: the stick, with a double tap to sprint ---
    const mx = cmd.moveX / 127;
    const mz = cmd.moveZ / 127;
    const mag = Math.hypot(mx, mz);
    const sprintAsked = (b & Btn.Sprint) !== 0;
    if (sprintAsked !== this.sprintWant && now - this.sprintSince > 450) {
      this.sprintWant = sprintAsked;
      this.sprintSince = now;
    }
    const sprinting = (input as unknown as { sprintHeld: boolean }).sprintHeld;
    const sinceDown = performance.now() - this.stick.downAt;
    if (mag < 0.05) {
      this.stick.lift(this.root);
    } else if (!this.stick.down) {
      // a second press soon after the first one is the double tap that sprints
      const wouldSprint = sinceDown < 250;
      if (this.sprintWant || !wouldSprint || sinceDown > 350) {
        const c = this.centre(game.hud.touch.joy);
        this.stick.press(this.root, Math.min(c.x, W * 0.36), c.y);
      }
    } else if (this.sprintWant !== sprinting && sinceDown > 34) {
      this.stick.lift(this.root);
    }
    if (this.stick.down) {
      const len = Math.min(0.98, DEAD_ZONE + Math.min(1, mag) * (1 - DEAD_ZONE));
      const base = input as unknown as { joyX: number; joyY: number };
      this.stick.move(
        this.root,
        (base.joyX + (mx / mag) * len * STICK_RADIUS) * k,
        (base.joyY - (mz / mag) * len * STICK_RADIUS) * k,
      );
    }

    // --- trigger and grenade: held for as long as the brain holds them ---
    const hold = (thumb: Thumb, name: string, on: boolean): void => {
      if (on && !thumb.down) {
        const el = this.control(name);
        if (el) {
          const c = this.centre(el);
          thumb.press(el, c.x, c.y);
        }
      } else if (!on && thumb.down) thumb.lift(this.root);
    };
    hold(this.fire, 'fire', (b & Btn.Fire) !== 0);
    hold(this.nade, 'nade', (b & Btn.Grenade) !== 0);

    // --- the rest are taps: one-shot buttons on the rising edge, toggles when they disagree ---
    if (rose & Btn.Jump) this.tap('jump', now);
    if (rose & Btn.Reload) this.tap('reload', now, 500);
    if (rose & Btn.Melee) this.tap('melee', now, 300);
    if (((b & Btn.Ads) !== 0) !== input.aiming) this.tap('ads', now, 450);
    if (((b & Btn.Crouch) !== 0) !== input.crouching) this.tap('crouch', now, 300);
    if (((b & Btn.Sidearm) !== 0) !== input.sidearm) this.tap('swap', now, 600);
  }
}

export function startAutopilot(params: URLSearchParams): void {
  const skillParam = params.get('skill');
  const skill = skillParam === 'easy' || skillParam === 'normal' ? skillParam : 'hard';
  const touches = params.get('touches') === '1';
  const events: AutopilotEvent[] = [];
  (window as unknown as { __autopilot: unknown }).__autopilot = { events };
  let pilot: Pilot | null = null;
  let navReady = false;
  void initNav().then(() => {
    navReady = true;
  });

  const frame = (now: number): void => {
    requestAnimationFrame(frame);
    const game = (window as unknown as { __game?: Inside }).__game;
    if (!navReady || !game || game.disposed) {
      pilot = null;
      return;
    }
    // a new match is a new Game: start over with a brain for its map
    if (!pilot || pilot.game !== game) pilot = new Pilot(game, skill, touches, events);
    pilot.step(now);
  };
  requestAnimationFrame(frame);
}
