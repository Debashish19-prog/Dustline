/**
 * The weapon in the player's hands. It is drawn in a second pass with its own field of view, and every
 * motion here is procedural: sway, bob, recoil, aiming, reloading, swapping, the knife and the grenade.
 */
import {
  FUSE_TICKS,
  GRENADE,
  MELEE_TICKS,
  MOVE,
  WEAPONS,
  WeaponId,
  activeWeaponId,
  adsTicksFor,
  fireIntervalTicks,
  secToTicks,
  type PlayerState,
} from '@dustline/shared';
import * as THREE from 'three';
import { VIEW_LAYER } from './Renderer';
import {
  armGeometry,
  clothMaterial,
  grenadeGeometry,
  knifeGeometry,
  weaponMaterial,
  weaponModel,
  type WeaponModel,
} from './weapons';

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
/** 0 outside [a, d], 1 inside [b, c], smooth in between. */
const window4 = (x: number, a: number, b: number, c: number, d: number): number =>
  smooth((x - a) / (b - a)) * (1 - smooth((x - c) / (d - c)));

function flashTexture(): THREE.Texture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.translate(size / 2, size / 2);
  const glow = g.createRadialGradient(0, 0, 0, 0, 0, size / 2);
  glow.addColorStop(0, 'rgba(255,255,255,1)');
  glow.addColorStop(0.25, 'rgba(255,224,150,0.9)');
  glow.addColorStop(0.6, 'rgba(255,150,40,0.3)');
  glow.addColorStop(1, 'rgba(255,120,20,0)');
  g.fillStyle = glow;
  g.fillRect(-size / 2, -size / 2, size, size);
  // uneven spikes
  g.fillStyle = 'rgba(255,236,190,0.9)';
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + (i % 2) * 0.3;
    const len = size * (0.3 + ((i * 37) % 10) / 45);
    g.save();
    g.rotate(a);
    g.beginPath();
    g.moveTo(0, -5);
    g.lineTo(len, 0);
    g.lineTo(0, 5);
    g.fill();
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class ViewModel {
  /** Follows the camera. Add this to the scene. */
  readonly root = new THREE.Group();
  /** True while the scope fills the screen and the model is hidden. */
  scoped = false;
  /** 0 at the hip, 1 fully aimed, eased. */
  aim = 0;

  private readonly pivot = new THREE.Group();
  private readonly gun: THREE.Mesh;
  private readonly mag: THREE.Mesh;
  private readonly action: THREE.Mesh;
  private readonly armR: THREE.Mesh;
  private readonly armL: THREE.Mesh;
  private readonly knife: THREE.Mesh;
  private readonly nade: THREE.Mesh;
  private readonly flash: THREE.Mesh;
  private readonly flashMat: THREE.MeshBasicMaterial;
  private model: WeaponModel = weaponModel(WeaponId.Ranger);
  private weapon = -1;

  private bobPhase = 0;
  private bobAmount = 0;
  private swayYaw = 0;
  private swayPitch = 0;
  private kick = 0;
  private kickRot = 0;
  private kickSide = 0;
  private dip = 0;
  private dipVel = 0;
  private sprint = 0;
  private flashLeft = 0;
  private time = 0;
  private throwAnim = 0;
  private lastCook = 0;
  private readonly tmp = new THREE.Vector3();

  constructor() {
    const gunMat = weaponMaterial();
    const cloth = clothMaterial();
    const empty = new THREE.BufferGeometry();
    this.gun = new THREE.Mesh(empty, gunMat);
    this.mag = new THREE.Mesh(empty, gunMat);
    this.action = new THREE.Mesh(empty, gunMat);
    this.armR = new THREE.Mesh(armGeometry(), cloth);
    this.armL = new THREE.Mesh(armGeometry(), cloth);
    this.knife = new THREE.Mesh(knifeGeometry(), gunMat);
    this.nade = new THREE.Mesh(grenadeGeometry(), gunMat);

    const cross = new THREE.PlaneGeometry(0.16, 0.34);
    cross.rotateX(-Math.PI / 2);
    cross.translate(0, 0, -0.15);
    const cross2 = cross.clone().rotateZ(Math.PI / 2);
    const front = new THREE.PlaneGeometry(0.24, 0.24);
    front.translate(0, 0, -0.04);
    const flashGeo = new THREE.BufferGeometry();
    // three quads merged by hand: two along the barrel, one facing the eye
    const parts = [cross, cross2, front];
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (const p of parts) {
      const base = pos.length / 3;
      pos.push(...(p.getAttribute('position').array as Float32Array));
      uv.push(...(p.getAttribute('uv').array as Float32Array));
      for (const i of p.getIndex()!.array as Uint16Array) idx.push(base + i);
      p.dispose();
    }
    flashGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    flashGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    flashGeo.setIndex(idx);
    this.flashMat = new THREE.MeshBasicMaterial({
      map: flashTexture(),
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      fog: false,
    });
    this.flash = new THREE.Mesh(flashGeo, this.flashMat);
    this.flash.visible = false;
    this.flash.renderOrder = 10;

    this.pivot.add(this.gun, this.mag, this.action, this.armR, this.armL, this.flash);
    this.root.add(this.pivot, this.knife, this.nade);
    this.knife.visible = false;
    this.nade.visible = false;
    this.root.traverse((o) => {
      o.layers.set(VIEW_LAYER);
      o.frustumCulled = false;
      if (o instanceof THREE.Mesh) o.receiveShadow = true;
    });
    this.flash.receiveShadow = false;
    this.root.visible = false;
  }

  private setWeapon(id: number): void {
    if (id === this.weapon) return;
    this.weapon = id;
    const m = weaponModel(id);
    this.model = m;
    this.gun.geometry = m.parts.gun!;
    this.mag.visible = !!m.parts.mag;
    if (m.parts.mag) this.mag.geometry = m.parts.mag;
    this.action.visible = !!m.parts.action;
    if (m.parts.action) this.action.geometry = m.parts.action;
    this.flash.position.copy(m.muzzle);
    this.kick = 0;
    this.kickRot = 0;
  }

  /** A shot was fired: kick the model and light the muzzle. */
  onFire(): void {
    const m = this.model;
    this.kick += m.kick * (1 - 0.45 * this.aim);
    this.kickRot += m.kickRot * (1 - 0.5 * this.aim);
    this.kickSide = (Math.random() - 0.5) * m.kickRot * 0.6;
    this.flashLeft = 0.05;
    this.flash.rotation.z = Math.random() * Math.PI * 2;
    const s = 0.75 + Math.random() * 0.6;
    this.flash.scale.set(s, s, s * (0.8 + Math.random() * 0.5));
  }

  onLand(speed: number): void {
    this.dipVel -= Math.min(0.9, speed * 0.09);
  }

  /**
   * The muzzle, as a world position that lines up on screen with where the model is drawn. The weapon
   * pass has a narrower lens than the world, so its coordinates are stretched to match.
   */
  muzzleWorld(camera: THREE.PerspectiveCamera, viewCamera: THREE.PerspectiveCamera, out: THREE.Vector3): THREE.Vector3 {
    if (this.scoped || !this.root.visible) {
      // from just below the eye when the model is hidden
      return out.set(0, -0.06, -0.6).applyMatrix4(camera.matrixWorld);
    }
    out.copy(this.model.muzzle).applyMatrix4(this.pivot.matrix);
    const k = Math.tan((camera.fov * Math.PI) / 360) / Math.tan((viewCamera.fov * Math.PI) / 360);
    out.x *= k;
    out.y *= k;
    return out.applyMatrix4(camera.matrixWorld);
  }

  /** Where spent cases leave the gun, in world space. */
  ejectWorld(camera: THREE.PerspectiveCamera, out: THREE.Vector3): THREE.Vector3 {
    out.copy(this.model.eject).applyMatrix4(this.pivot.matrix);
    return out.applyMatrix4(camera.matrixWorld);
  }

  hide(): void {
    this.root.visible = false;
    this.scoped = false;
  }

  /**
   * Poses the model for this frame.
   * @param s        the predicted player state
   * @param yawRate  how fast the view is turning, rad/s (positive = left)
   * @param pitchRate rad/s, positive = up
   */
  update(dt: number, camera: THREE.Camera, s: PlayerState, yawRate: number, pitchRate: number): void {
    this.time += dt;
    const id = activeWeaponId(s);
    this.setWeapon(id);
    const w = WEAPONS[id]!;
    const m = this.model;
    this.root.visible = true;
    this.root.position.copy(camera.position);
    this.root.quaternion.copy(camera.quaternion);

    const aimTarget = s.adsTicks / adsTicksFor(w);
    this.aim += (smooth(aimTarget) - this.aim) * Math.min(1, dt * 30);
    const a = this.aim;
    this.scoped = w.scoped && aimTarget > 0.85;

    // --- springs ------------------------------------------------------------------------------------
    const speed = Math.sqrt(s.vx * s.vx + s.vz * s.vz);
    const moving = s.grounded ? Math.min(1, speed / MOVE.walkSpeed) : 0;
    this.bobAmount += (moving - this.bobAmount) * Math.min(1, dt * 10);
    this.bobPhase += dt * (5.5 + speed * 1.15) * (s.grounded ? 1 : 0.2);
    const sprintTarget = s.sprinting && speed > MOVE.walkSpeed * 0.9 ? 1 : 0;
    this.sprint += (sprintTarget - this.sprint) * Math.min(1, dt * 9);
    const sp = smooth(this.sprint) * (1 - a);

    const swayK = Math.min(1, dt * 12);
    const sy = Math.max(-0.06, Math.min(0.06, yawRate * 0.012));
    const spi = Math.max(-0.05, Math.min(0.05, pitchRate * 0.012));
    this.swayYaw += (sy - this.swayYaw) * swayK;
    this.swayPitch += (spi - this.swayPitch) * swayK;

    this.kick *= Math.exp(-dt * 16);
    this.kickRot *= Math.exp(-dt * 13);
    this.kickSide *= Math.exp(-dt * 13);
    // landing dip: a damped spring
    this.dipVel += (-this.dip * 220 - this.dipVel * 22) * dt;
    this.dip += this.dipVel * dt;

    // --- states from the simulation ------------------------------------------------------------------
    const equipTicks = secToTicks(w.equipTime);
    const equip = smooth(s.switchTicks / equipTicks);
    const reloadTotal = secToTicks(w.reloadTime);
    const reloading = s.reloadTicks > 0;
    const rp = reloading ? 1 - s.reloadTicks / reloadTotal : 0;
    const melee = s.meleeTicks > 0 ? 1 - s.meleeTicks / MELEE_TICKS : 0;
    const cooking = s.cookTicks > 0;
    if (cooking) this.lastCook = s.cookTicks;
    else if (this.lastCook > 0) {
      // the grenade just left the hand
      this.throwAnim = 1;
      this.lastCook = 0;
    }
    this.throwAnim = Math.max(0, this.throwAnim - dt / (GRENADE.recover * 0.8));
    const interval = fireIntervalTicks(w);
    const since = s.sinceShot;

    // --- pose ----------------------------------------------------------------------------------------
    const p = this.pivot.position;
    const hip = m.hip;
    p.set(hip.x * (1 - a), hip.y + (-m.sightY - hip.y) * a, hip.z + (m.adsZ - hip.z) * a);
    let rx = 0;
    let ry = 0.02 * (1 - a);
    let rz = 0;

    const bobK = this.bobAmount * (1 - 0.88 * a) * (1 + sp * 0.9);
    p.x += Math.sin(this.bobPhase) * 0.0075 * bobK;
    p.y += -Math.abs(Math.cos(this.bobPhase)) * 0.008 * bobK + Math.sin(this.time * 1.3) * 0.0012 * (1 - a);
    rz += Math.sin(this.bobPhase) * 0.012 * bobK;

    const swayScale = 1 - 0.7 * a;
    ry += this.swayYaw * swayScale;
    rx += this.swayPitch * swayScale;
    p.x += this.swayYaw * 0.12 * swayScale;
    p.y -= this.swayPitch * 0.1 * swayScale;
    rz += this.swayYaw * 0.6 * swayScale;

    p.z += this.kick;
    rx += this.kickRot;
    ry += this.kickSide;
    p.y += this.dip * 0.05 + Math.max(-0.02, Math.min(0.02, -s.vy * 0.0022)) * (1 - a);

    // sprinting: the gun swings across the body and drops
    p.x -= 0.05 * sp;
    p.y -= 0.045 * sp;
    p.z += 0.04 * sp;
    ry += 0.62 * sp;
    rx -= 0.2 * sp;
    rz += 0.18 * sp;

    // swapping: up from below
    p.y -= 0.26 * equip;
    rx -= 0.75 * equip;

    let magDrop = 0;
    let handToMag = 0;
    let handDown = 0;
    let actionBack = 0;
    if (reloading) {
      if (w.reloadPerShell) {
        // one shell at a time: the gun stays tilted and the hand feeds the port
        rx += 0.2;
        rz -= 0.32;
        p.y -= 0.02;
        handToMag = 1;
        handDown = Math.sin(Math.PI * clamp01(rp)) * 0.09;
      } else {
        const tilt = window4(rp, 0, 0.12, 0.8, 1);
        rx += 0.26 * tilt;
        rz -= 0.36 * tilt;
        p.y -= 0.025 * tilt;
        p.x -= 0.02 * tilt;
        magDrop = window4(rp, 0.12, 0.3, 0.5, 0.7);
        handToMag = window4(rp, 0.04, 0.14, 0.72, 0.82);
        // the charging handle is racked at the end
        const rack = window4(rp, 0.82, 0.88, 0.9, 0.97);
        p.z += 0.025 * rack;
        if (m.actionTravel > 0) actionBack = rack;
      }
    }

    // pump, bolt and slide follow the shot that was just fired
    if (m.actionTravel > 0 && since < interval && !reloading) {
      const t = since / interval;
      if (id === WeaponId.P9) actionBack = Math.max(0, 1 - since / 4);
      else if (id === WeaponId.Breacher) {
        actionBack = window4(t, 0.22, 0.4, 0.45, 0.66);
        rx += 0.06 * actionBack * (1 - a);
      } else {
        actionBack = window4(t, 0.2, 0.42, 0.5, 0.75);
        rz -= 0.2 * actionBack * (1 - a);
        rx += 0.08 * actionBack * (1 - a);
      }
    }

    // the knife and the grenade are in the left hand; the gun gets out of the way
    const meleeSwing = melee > 0 ? Math.sin(Math.PI * melee) : 0;
    const nadeUp = cooking ? 1 : this.throwAnim;
    const away = Math.max(meleeSwing, nadeUp * 0.8);
    p.x += 0.03 * away;
    p.y -= 0.07 * away;
    ry -= 0.25 * away;

    this.pivot.rotation.set(rx, ry, rz, 'YXZ');
    this.pivot.updateMatrix();

    // --- parts ---------------------------------------------------------------------------------------
    this.mag.position.set(0, -0.34 * magDrop, 0.05 * magDrop);
    this.mag.rotation.x = 0.5 * magDrop;
    this.action.position.set(0, 0, m.actionTravel * actionBack);

    this.armR.position.set(0, -0.045, 0.045);
    this.armR.rotation.set(0.42, 0.32, -0.25, 'YXZ');

    const sup = m.support;
    const pumpZ = id === WeaponId.Breacher ? m.actionTravel * actionBack : 0;
    // the supporting hand: on the fore-end, or down at the magazine well during a reload
    const magX = 0;
    const magY = -0.11 - 0.34 * magDrop - handDown;
    const magZ = -0.07 + 0.05 * magDrop;
    const lx = sup.x + (magX - sup.x) * handToMag;
    const ly = sup.y - 0.03 + (magY - (sup.y - 0.03)) * handToMag;
    const lz = sup.z + pumpZ + (magZ - sup.z) * handToMag;
    this.armL.position.set(lx - 0.02 * away, ly - 0.25 * away, lz + 0.1 * away);
    this.armL.rotation.set(0.3, -0.85, 0.5, 'YXZ');
    this.armL.visible = id !== WeaponId.P9 || handToMag > 0.05 ? away < 0.6 : false;

    // --- knife ---------------------------------------------------------------------------------------
    if (melee > 0) {
      this.knife.visible = true;
      // a slash from the right across to the lower left, blade leading
      const k = smooth(melee * 1.25);
      this.knife.position.set(0.2 - 0.34 * k, -0.1 - 0.06 * k, -0.42 - 0.06 * Math.sin(Math.PI * k));
      this.knife.rotation.set(0.5 - 0.3 * k, 0.15 + 0.95 * k, -0.5 + 0.3 * k, 'YXZ');
    } else {
      this.knife.visible = false;
    }

    // --- grenade -------------------------------------------------------------------------------------
    if (cooking) {
      this.nade.visible = true;
      const shake = (s.cookTicks / FUSE_TICKS) ** 2 * 0.004;
      this.nade.position.set(
        -0.2 + Math.sin(this.time * 47) * shake,
        -0.13 + Math.sin(this.time * 61) * shake,
        -0.34,
      );
      this.nade.rotation.set(0.3, 0.4, 0.2);
    } else if (this.throwAnim > 0.55) {
      // the first part of the follow-through still shows it leaving the hand
      const k = (1 - this.throwAnim) / 0.45;
      this.nade.visible = true;
      this.nade.position.set(-0.2 + 0.18 * k, -0.13 + 0.18 * k, -0.34 - 0.9 * k);
    } else {
      this.nade.visible = false;
    }

    // --- muzzle flash --------------------------------------------------------------------------------
    if (this.flashLeft > 0) {
      this.flashLeft -= dt;
      this.flash.visible = !this.scoped;
      this.flashMat.opacity = Math.max(0, this.flashLeft / 0.05);
    } else {
      this.flash.visible = false;
    }

    this.pivot.visible = !this.scoped;
  }
}
