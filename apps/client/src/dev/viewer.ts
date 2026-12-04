/**
 * Dev-only map viewer: /?view=1[&map=dust-yard][&q=low|medium|high][&cam=x,y,z,yawDeg,pitchDeg]
 * Fly with WASD, Q/E for down/up, Shift to go faster, drag to look. Shows the frame statistics that the
 * performance budget is written in.
 */
import {
  DEFAULT_MAP,
  EntFlag,
  MAP_IDS,
  PlayerState,
  Team,
  WEAPONS,
  createPhysicsWorld,
  getMap,
  initPhysics,
  secToTicks,
  type LobbyPlayer,
} from '@dustline/shared';
import * as THREE from 'three';
import { Characters } from '../render/Characters';
import { Gfx } from '../render/Renderer';
import { ViewModel } from '../render/ViewModel';
import type { Quality } from '../render/quality';
import { weaponMaterial, weaponModel } from '../render/weapons';

export async function startViewer(canvas: HTMLCanvasElement, params: URLSearchParams): Promise<void> {
  const q = (params.get('q') as Quality | null) ?? 'high';
  const mapId = params.get('map') ?? DEFAULT_MAP;
  const gfx = new Gfx(canvas, q === 'low' || q === 'medium' || q === 'high' ? q : 'high');
  gfx.dynamicResolution = false;
  gfx.drawViewLayer = false;
  gfx.resize(window.innerWidth, window.innerHeight);
  gfx.loadMap(getMap(MAP_IDS.includes(mapId) ? mapId : DEFAULT_MAP));

  const cam = (params.get('cam') ?? '0,26,34,0,-38').split(',').map(Number);
  let x = cam[0] ?? 0;
  let y = cam[1] ?? 20;
  let z = cam[2] ?? 30;
  let yaw = ((cam[3] ?? 0) * Math.PI) / 180;
  let pitch = ((cam[4] ?? -30) * Math.PI) / 180;
  if (params.has('fov')) gfx.setFov(Number(params.get('fov')));

  // &guns=1 lays the weapons out in a row; &chars=1 stands a squad of test characters in the square;
  // &vm=<weapon id> holds a weapon in first person (&ads=1, &reload=0..1, &sprint=1)
  const gx = cam[0] ?? 0;
  const gz = (cam[2] ?? 0) - 1.2;
  if (params.has('guns')) {
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(weaponModel(i).whole, weaponMaterial());
      m.position.set(gx - 1.5 + (i % 3) * 1.1, (cam[1] ?? 1.6) + (i < 3 ? 0.15 : -0.25), gz);
      m.rotation.y = Math.PI / 2;
      gfx.scene.add(m);
    }
  }
  let chars: Characters | null = null;
  if (params.has('chars')) {
    await initPhysics();
    chars = new Characters(gfx, createPhysicsWorld(gfx.map!));
    const roster: LobbyPlayer[] = [];
    for (let i = 0; i < 8; i++)
      roster.push({ id: i, name: `P${i}`, level: 1, team: i < 4 ? Team.Blue : Team.Red, ready: true, isBot: false, connected: true, primary: i % 5, color: '#fff' });
    chars.setRoster(roster, -1);
  }
  let vm: ViewModel | null = null;
  const vmState = new PlayerState();
  if (params.has('vm')) {
    vm = new ViewModel();
    gfx.scene.add(vm.root);
    gfx.drawViewLayer = true;
    const id = Number(params.get('vm'));
    vmState.primary = id === 5 ? 0 : id;
    vmState.slot = id === 5 ? 1 : 0;
    const w = WEAPONS[id]!;
    if (params.has('ads')) vmState.adsTicks = secToTicks(w.adsTime);
    if (params.has('reload')) vmState.reloadTicks = Math.round(secToTicks(w.reloadTime) * (1 - Number(params.get('reload'))));
    if (params.has('sprint')) {
      vmState.sprinting = true;
      vmState.vz = -7;
    }
    if (params.has('melee')) vmState.meleeTicks = 14;
    if (params.has('cook')) vmState.cookTicks = 60;
  }

  (window as unknown as { __dbg: unknown }).__dbg = { gfx, vm, chars, THREE };

  const keys = new Set<string>();
  window.addEventListener('keydown', (e) => keys.add(e.code));
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  let dragging = false;
  canvas.addEventListener('pointerdown', () => (dragging = true));
  window.addEventListener('pointerup', () => (dragging = false));
  window.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    yaw -= e.movementX * 0.004;
    pitch = Math.max(-1.5, Math.min(1.5, pitch - e.movementY * 0.004));
  });
  window.addEventListener('resize', () => gfx.resize(window.innerWidth, window.innerHeight));

  const hud = document.createElement('pre');
  hud.style.cssText =
    'position:fixed;left:8px;top:8px;margin:0;padding:6px 8px;background:rgba(0,0,0,.55);color:#fff;font:12px/1.35 monospace;pointer-events:none';
  if (!params.has('clean')) document.body.appendChild(hud);

  let last = performance.now();
  let frames = 0;
  const frame = (now: number): void => {
    const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
    last = now;
    const speed = (keys.has('ShiftLeft') ? 22 : 8) * dt;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const ahead = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
    const side = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
    x += (fx * ahead - fz * side) * speed;
    z += (fz * ahead + fx * side) * speed;
    if (keys.has('KeyE')) y += speed;
    if (keys.has('KeyQ')) y -= speed;
    gfx.camera.position.set(x, y, z);
    gfx.camera.rotation.set(pitch, yaw, 0, 'YXZ');
    gfx.camera.updateMatrixWorld();
    if (chars) {
      const t = now / 1000;
      chars.list.forEach((c, i) => {
        const s = c.sample;
        s.present = true;
        // a row of poses: idle, running, crouched, aiming up, sprinting, reloading, strafing, dead
        s.x = gx - 3.5 + i;
        s.y = Math.max(0, (cam[1] ?? 1.6) - 1.62);
        s.z = gz - 3;
        s.yaw = Math.PI + (i === 6 ? 0.6 : 0);
        s.pitch = i === 3 ? 0.5 : 0;
        s.vx = i === 6 ? 4 : 0;
        s.vz = i === 1 ? 5 : i === 4 ? 7 : 0;
        s.weapon = i % 6;
        s.flags =
          (i === 7 && t % 6 > 2 ? 0 : EntFlag.Alive) |
          EntFlag.Grounded |
          (i === 2 ? EntFlag.Crouched : 0) |
          (i === 3 ? EntFlag.Ads : 0) |
          (i === 4 ? EntFlag.Sprinting : 0) |
          (i === 5 ? EntFlag.Reloading : 0);
        c.update(dt, gfx.camera.position, gfx.preset.lodDistance, (chars as unknown as { world: Parameters<typeof c.update>[3] }).world, i >= 4);
      });
    }
    if (vm) vm.update(dt, gfx.camera, vmState, 0, 0);
    gfx.render(dt);
    const s = gfx.stats;
    hud.textContent =
      `${gfx.map?.name} · ${gfx.quality}\n` +
      `${s.fps.toFixed(0)} fps  ${s.frameMs.toFixed(1)} ms\n` +
      `${s.drawCalls} draw calls  ${(s.triangles / 1000).toFixed(1)}k tris\n` +
      `cam=${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)},${((yaw * 180) / Math.PI).toFixed(0)},${((pitch * 180) / Math.PI).toFixed(0)}`;
    if (++frames === 3) document.body.dataset.ready = '1';
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
