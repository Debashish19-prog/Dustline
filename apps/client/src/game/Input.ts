/**
 * Turns touches, keys and the mouse into what the simulation wants each tick: a move vector, view
 * angles and a set of buttons. Both kinds of control feed the same state, so a tablet with a keyboard
 * simply has both.
 */
import {
  Btn,
  PITCH_LIMIT,
  quantizePitch,
  quantizeYaw,
  type InputCmd,
} from '@dustline/shared';
import { settings, type Action } from '../platform/settings';
import { stage } from '../ui/stage';

/** Radians of turn per design pixel of swipe at sensitivity 1. */
const TOUCH_LOOK = 0.0052;
/** Radians per mouse count at sensitivity 1. */
const MOUSE_LOOK = 0.0021;
const STICK_RADIUS = 44;
const DEAD_ZONE = 0.14;
const DOUBLE_TAP_MS = 300;

type Role = 'move' | 'look' | 'fire' | 'lfire' | 'nade' | 'button';

interface Touch {
  role: Role;
  x: number;
  y: number;
  t: number;
  ctl: string;
}

export interface TouchParts {
  /** Element that receives every touch on the HUD. */
  root: HTMLElement;
  joy: HTMLElement;
  knob: HTMLElement;
  sprint: HTMLElement;
}

export class Input {
  yaw = 0;
  pitch = 0;
  /** -1..1 each; forward is +Z here. */
  moveX = 0;
  moveZ = 0;
  /** Sidearm selected instead of the primary. */
  sidearm = false;
  /** Multiplier on look speed from zoom; the game sets it from the current field of view. */
  zoomScale = 1;
  /** Multiplier on look speed from aim help (1 = none). */
  assistScale = 1;
  /** How fast the view turned last frame, rad/s, for weapon sway. */
  yawRate = 0;
  pitchRate = 0;
  /** True while the player is actively steering the view or moving (aim help only acts then). */
  active = false;
  /** Set by aim help: hold the trigger for the player. */
  autoFire = false;
  enabled = false;

  onPause: (() => void) | null = null;
  onScoreboard: ((show: boolean) => void) | null = null;
  /** A HUD button went down, for the click feel. */
  onButton: ((ctl: string) => void) | null = null;

  private held = 0;
  private pulse = 0;
  private ads = false;
  private crouch = false;
  private sprintLock = false;
  private sprintHeld = false;
  private readonly touches = new Map<number, Touch>();
  private parts: TouchParts | null = null;
  private joyX = 0;
  private joyY = 0;
  private lastMoveTap = 0;
  private lookDx = 0;
  private lookDy = 0;
  private frameYaw = 0;
  private framePitch = 0;
  private lastActive = 0;
  private autoPulse = false;
  private readonly keys = new Set<string>();
  private mouseFire = false;
  private mouseAds = false;
  private locked = false;
  private canvas: HTMLElement | null = null;
  private readonly disposers: (() => void)[] = [];

  // --- touch -------------------------------------------------------------------------------------------

  attachTouch(parts: TouchParts): void {
    this.parts = parts;
    const root = parts.root;
    const down = (e: PointerEvent): void => this.touchDown(e);
    const move = (e: PointerEvent): void => this.touchMove(e);
    const up = (e: PointerEvent): void => this.touchUp(e);
    root.addEventListener('pointerdown', down);
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerup', up);
    root.addEventListener('pointercancel', up);
    root.addEventListener('lostpointercapture', up);
    const noMenu = (e: Event): void => e.preventDefault();
    root.addEventListener('contextmenu', noMenu);
    this.disposers.push(() => {
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerup', up);
      root.removeEventListener('pointercancel', up);
      root.removeEventListener('lostpointercapture', up);
      root.removeEventListener('contextmenu', noMenu);
    });
  }

  private touchDown(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && this.locked) return;
    const target = e.target as HTMLElement;
    const ctlEl = target.closest<HTMLElement>('[data-ctl]');
    const ctl = ctlEl?.dataset.ctl ?? '';
    // menus drawn over the HUD (pause, scoreboard, death screen) handle their own taps
    if (target.closest('[data-ui]')) return;
    if (!this.enabled) return;
    if (e.pointerType === 'mouse' && !ctl) return;
    const k = stage.scale;
    const x = e.clientX / k;
    const y = e.clientY / k;
    let role: Role;
    if (ctl === 'fire') role = 'fire';
    else if (ctl === 'lfire') role = 'lfire';
    else if (ctl === 'nade') role = 'nade';
    else if (ctl) role = 'button';
    else role = x < stage.width * 0.4 ? 'move' : 'look';
    if (role === 'move') {
      // one thumb on the stick at a time
      for (const t of this.touches.values()) if (t.role === 'move') return;
    }
    try {
      this.parts!.root.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer may already be gone */
    }
    e.preventDefault();
    this.touches.set(e.pointerId, { role, x, y, t: performance.now(), ctl });
    this.lastActive = performance.now();

    switch (role) {
      case 'move': {
        const now = performance.now();
        this.sprintHeld = now - this.lastMoveTap < DOUBLE_TAP_MS;
        this.lastMoveTap = now;
        this.sprintLock = false;
        this.joyX = x;
        this.joyY = y;
        this.placeJoystick(true, 0, 0);
        break;
      }
      case 'fire':
      case 'lfire':
        this.held |= Btn.Fire;
        this.pulse |= Btn.Fire;
        this.sprintLock = false;
        this.onButton?.(ctl);
        break;
      case 'nade':
        this.held |= Btn.Grenade;
        this.pulse |= Btn.Grenade;
        this.onButton?.(ctl);
        break;
      case 'button':
        this.press(ctl, true);
        this.onButton?.(ctl);
        break;
      default:
        break;
    }
  }

  private touchMove(e: PointerEvent): void {
    const t = this.touches.get(e.pointerId);
    if (!t) return;
    const k = stage.scale;
    const x = e.clientX / k;
    const y = e.clientY / k;
    const dx = x - t.x;
    const dy = y - t.y;
    t.x = x;
    t.y = y;
    if (t.role === 'move') {
      let sx = x - this.joyX;
      let sy = y - this.joyY;
      const len = Math.sqrt(sx * sx + sy * sy);
      // pushed well past the top of the ring: lock into a sprint that survives letting go
      if (len > STICK_RADIUS * 1.9 && -sy > len * 0.8) this.sprintLock = true;
      if (len > STICK_RADIUS) {
        // the base trails the thumb, so the stick never runs out of travel
        const over = len - STICK_RADIUS;
        this.joyX += (sx / len) * over;
        this.joyY += (sy / len) * over;
        sx = (sx / len) * STICK_RADIUS;
        sy = (sy / len) * STICK_RADIUS;
      }
      this.setStick(sx / STICK_RADIUS, -sy / STICK_RADIUS);
      this.placeJoystick(true, sx, sy);
    } else if (t.role === 'look' || t.role === 'fire' || t.role === 'nade') {
      this.lookDx += dx;
      this.lookDy += dy;
      this.lastActive = performance.now();
    }
  }

  private touchUp(e: PointerEvent): void {
    const t = this.touches.get(e.pointerId);
    if (!t) return;
    this.touches.delete(e.pointerId);
    switch (t.role) {
      case 'move':
        this.sprintHeld = false;
        if (this.sprintLock) {
          // keep running forward hands-free
          this.moveX = 0;
          this.moveZ = 1;
        } else {
          this.moveX = 0;
          this.moveZ = 0;
        }
        this.placeJoystick(false, 0, 0);
        break;
      case 'fire':
      case 'lfire': {
        let other = false;
        for (const o of this.touches.values()) if (o.role === 'fire' || o.role === 'lfire') other = true;
        if (!other) this.held &= ~Btn.Fire;
        break;
      }
      case 'nade':
        this.held &= ~Btn.Grenade;
        break;
      case 'button':
        this.press(t.ctl, false);
        break;
      default:
        break;
    }
  }

  private setStick(x: number, z: number): void {
    const len = Math.sqrt(x * x + z * z);
    if (len < DEAD_ZONE) {
      this.moveX = 0;
      this.moveZ = 0;
      return;
    }
    // rescale so movement starts gently at the edge of the dead zone
    const k = Math.min(1, (len - DEAD_ZONE) / (1 - DEAD_ZONE)) / len;
    this.moveX = x * k;
    this.moveZ = z * k;
  }

  private placeJoystick(active: boolean, sx: number, sy: number): void {
    const p = this.parts;
    if (!p) return;
    if (active) {
      const r = p.joy.getBoundingClientRect();
      const k = stage.scale;
      // where the ring's centre is now, without the offset currently applied
      const cx = (r.left + r.width / 2) / k - this.joyOffX;
      const cy = (r.top + r.height / 2) / k - this.joyOffY;
      this.joyOffX = this.joyX - cx;
      this.joyOffY = this.joyY - cy;
    } else {
      this.joyOffX = 0;
      this.joyOffY = 0;
    }
    p.joy.style.setProperty('--fx', `${this.joyOffX}px`);
    p.joy.style.setProperty('--fy', `${this.joyOffY}px`);
    p.joy.classList.toggle('on', active);
    p.knob.style.translate = `${sx}px ${sy}px`;
    p.sprint.classList.toggle('on', this.sprintLock || this.sprintHeld);
  }
  private joyOffX = 0;
  private joyOffY = 0;

  /** A HUD button other than fire and grenade. */
  private press(ctl: string, down: boolean): void {
    switch (ctl) {
      case 'ads':
        if (down) {
          this.ads = !this.ads;
          this.sprintLock = false;
        }
        break;
      case 'jump':
        if (down) this.pulse |= Btn.Jump;
        break;
      case 'reload':
        if (down) this.pulse |= Btn.Reload;
        break;
      case 'crouch':
        if (down) this.crouch = !this.crouch;
        break;
      case 'melee':
        if (down) this.pulse |= Btn.Melee;
        break;
      case 'swap':
        if (down) this.sidearm = !this.sidearm;
        break;
      case 'pause':
        if (down) this.onPause?.();
        break;
      case 'board':
        this.onScoreboard?.(down);
        break;
      default:
        break;
    }
  }

  // --- keyboard and mouse ------------------------------------------------------------------------------

  attachDesktop(canvas: HTMLElement): void {
    this.canvas = canvas;
    const keyDown = (e: KeyboardEvent): void => {
      if (e.code === 'Escape') {
        // with the mouse captured the browser releases it, and that pauses (see pointerlockchange);
        // without it, Esc is the pause key itself
        if (!this.locked && !e.repeat) this.onPause?.();
        return;
      }
      if (!this.enabled) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      // auto-repeat still counts as held: a key kept down through a death and respawn keeps working
      this.keys.add(e.code);
      const a = this.actionFor(e.code);
      if (a || e.code === 'Tab') e.preventDefault();
      if (e.repeat) return;
      if (!a) {
        if (e.code === 'Digit1') this.sidearm = false;
        else if (e.code === 'Digit2') this.sidearm = true;
        else if (e.code === 'ControlLeft') this.crouch = true;
        return;
      }
      switch (a) {
        case 'jump':
          this.pulse |= Btn.Jump;
          break;
        case 'reload':
          this.pulse |= Btn.Reload;
          break;
        case 'melee':
          this.pulse |= Btn.Melee;
          break;
        case 'grenade':
          this.held |= Btn.Grenade;
          this.pulse |= Btn.Grenade;
          break;
        case 'swap':
          this.sidearm = !this.sidearm;
          break;
        case 'crouch':
          this.crouch = true;
          break;
        case 'scoreboard':
          this.onScoreboard?.(true);
          break;
        default:
          break;
      }
    };
    const keyUp = (e: KeyboardEvent): void => {
      this.keys.delete(e.code);
      const a = this.actionFor(e.code);
      if (a === 'grenade') this.held &= ~Btn.Grenade;
      else if (a === 'crouch' || e.code === 'ControlLeft') this.crouch = false;
      else if (a === 'scoreboard') this.onScoreboard?.(false);
    };
    const mouseDown = (e: MouseEvent): void => {
      if (!this.enabled) return;
      if (!this.locked) {
        // a click on the game itself captures the mouse; one on a button or a menu does not
        const t = e.target as HTMLElement | null;
        if (t && canvas.contains(t) && !t.closest('[data-ui],[data-ctl],button')) this.lock();
        return;
      }
      if (e.button === 0) {
        this.mouseFire = true;
        this.pulse |= Btn.Fire;
      } else if (e.button === 2) this.mouseAds = true;
    };
    const mouseUp = (e: MouseEvent): void => {
      if (e.button === 0) this.mouseFire = false;
      else if (e.button === 2) this.mouseAds = false;
    };
    const mouseMove = (e: MouseEvent): void => {
      if (!this.locked || !this.enabled) return;
      const s = MOUSE_LOOK * settings.current.sensitivity * this.zoomScale * (this.adsOn ? settings.current.adsSensitivity : 1);
      this.turn(-e.movementX * s, -e.movementY * s * (settings.current.invertY ? -1 : 1));
      this.lastActive = performance.now();
    };
    const lockChange = (): void => {
      const was = this.locked;
      this.locked = document.pointerLockElement === canvas;
      if (was && !this.locked) {
        this.mouseFire = false;
        this.mouseAds = false;
        this.keys.clear();
        // Esc left the pointer lock: treat it as the pause key
        if (this.enabled) this.onPause?.();
      }
    };
    const noMenu = (e: Event): void => {
      if (this.locked) e.preventDefault();
    };
    const blur = (): void => {
      this.keys.clear();
      this.mouseFire = false;
      this.mouseAds = false;
      this.held = 0;
    };
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('mousedown', mouseDown);
    window.addEventListener('mouseup', mouseUp);
    window.addEventListener('mousemove', mouseMove);
    document.addEventListener('pointerlockchange', lockChange);
    window.addEventListener('contextmenu', noMenu);
    window.addEventListener('blur', blur);
    this.disposers.push(() => {
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('mousedown', mouseDown);
      window.removeEventListener('mouseup', mouseUp);
      window.removeEventListener('mousemove', mouseMove);
      document.removeEventListener('pointerlockchange', lockChange);
      window.removeEventListener('contextmenu', noMenu);
      window.removeEventListener('blur', blur);
    });
  }

  private actionFor(code: string): Action | null {
    const keys = settings.current.keys;
    for (const a of Object.keys(keys) as Action[]) if (keys[a] === code) return a;
    return null;
  }

  private down(a: Action): boolean {
    return this.keys.has(settings.current.keys[a]);
  }

  /** Captures the mouse. Must be called from a click. */
  lock(): void {
    const c = this.canvas;
    if (!c || this.locked) return;
    try {
      const p = c.requestPointerLock() as unknown;
      if (p instanceof Promise) p.catch(() => {});
    } catch {
      /* the browser refused: clicking the game again retries */
    }
  }

  unlock(): void {
    if (this.locked) document.exitPointerLock();
  }

  get pointerLocked(): boolean {
    return this.locked;
  }

  // --- shared ------------------------------------------------------------------------------------------

  private get adsOn(): boolean {
    return this.ads || this.mouseAds;
  }

  /** Adds to the view angles, keeping pitch inside its limits. */
  turn(dyaw: number, dpitch: number): void {
    this.yaw += dyaw;
    this.pitch += dpitch;
    if (this.pitch > PITCH_LIMIT) this.pitch = PITCH_LIMIT;
    else if (this.pitch < -PITCH_LIMIT) this.pitch = -PITCH_LIMIT;
    this.frameYaw += dyaw;
    this.framePitch += dpitch;
  }

  /** Applies the swipes gathered since the last frame. Call once per rendered frame. */
  frame(dt: number): void {
    if (this.lookDx !== 0 || this.lookDy !== 0) {
      const s = settings.current;
      const dist = Math.sqrt(this.lookDx * this.lookDx + this.lookDy * this.lookDy);
      // design pixels per second: a flick turns further than the same distance dragged slowly
      const speed = dt > 0 ? dist / dt : 0;
      const accel = 1 + s.lookAccel * Math.min(1, Math.max(0, (speed - 250) / 1100)) * 1.1;
      const k = TOUCH_LOOK * s.sensitivity * accel * this.zoomScale * this.assistScale * (this.adsOn ? s.adsSensitivity : 1);
      this.turn(-this.lookDx * k, -this.lookDy * k * (s.invertY ? -1 : 1));
      this.lookDx = 0;
      this.lookDy = 0;
    }
    if (dt > 0) {
      this.yawRate = this.frameYaw / dt;
      this.pitchRate = this.framePitch / dt;
    }
    this.frameYaw = 0;
    this.framePitch = 0;
    const moving = this.moveX !== 0 || this.moveZ !== 0 || this.keys.size > 0;
    this.active = moving || performance.now() - this.lastActive < 350;
  }

  /** Fills in one tick's command. */
  sample(cmd: InputCmd): void {
    let mx = this.moveX;
    let mz = this.moveZ;
    let sprint = this.sprintLock || this.sprintHeld;
    if (this.keys.size > 0) {
      const kx = (this.down('right') ? 1 : 0) - (this.down('left') ? 1 : 0);
      const kz = (this.down('forward') ? 1 : 0) - (this.down('back') ? 1 : 0);
      if (kx !== 0 || kz !== 0) {
        const inv = 1 / Math.sqrt(kx * kx + kz * kz);
        mx = kx * inv;
        mz = kz * inv;
      }
      if (this.down('sprint')) sprint = true;
    }
    cmd.moveX = Math.round(Math.max(-1, Math.min(1, mx)) * 127);
    cmd.moveZ = Math.round(Math.max(-1, Math.min(1, mz)) * 127);
    cmd.yaw = quantizeYaw(this.yaw);
    cmd.pitch = quantizePitch(this.pitch);

    let b = this.held | this.pulse;
    this.pulse = 0;
    if (this.mouseFire) b |= Btn.Fire;
    if (this.autoFire) {
      // tap, release, tap: works for automatic and single-shot weapons alike
      this.autoPulse = !this.autoPulse;
      if (this.autoPulse || (b & Btn.Fire) !== 0) b |= Btn.Fire;
    } else {
      this.autoPulse = false;
    }
    if (this.adsOn) b |= Btn.Ads;
    if (this.crouch) b |= Btn.Crouch;
    if (sprint && !this.adsOn) b |= Btn.Sprint;
    if (this.sidearm) b |= Btn.Sidearm;
    cmd.buttons = b;
  }

  /** True while a touch or key is holding the trigger. */
  get firing(): boolean {
    return (this.held & Btn.Fire) !== 0 || this.mouseFire;
  }

  get aiming(): boolean {
    return this.adsOn;
  }

  get crouching(): boolean {
    return this.crouch;
  }

  /** Clears everything held, for a respawn, a pause or the end of a match. */
  reset(keepWeapon = false): void {
    this.held = 0;
    this.pulse = 0;
    this.ads = false;
    this.crouch = false;
    this.sprintLock = false;
    this.sprintHeld = false;
    this.mouseFire = false;
    this.mouseAds = false;
    this.autoFire = false;
    this.moveX = 0;
    this.moveZ = 0;
    this.lookDx = 0;
    this.lookDy = 0;
    this.touches.clear();
    this.keys.clear();
    if (!keepWeapon) this.sidearm = false;
    this.placeJoystick(false, 0, 0);
  }

  dispose(): void {
    for (const d of this.disposers) d();
    this.disposers.length = 0;
    this.unlock();
  }
}
