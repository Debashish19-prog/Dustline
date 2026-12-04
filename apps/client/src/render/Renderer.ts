/**
 * Owns the WebGL renderer, the scene and its lighting, and everything that changes with the graphics
 * preset. The game puts characters, effects and the weapon model into `scene`; this class decides how
 * the frame is drawn.
 */
import type { BuiltMap, MapEnvironment } from '@dustline/shared';
import * as THREE from 'three';
import { buildMapMeshes, type MapMeshes } from './MapMesh';
import { QUALITY, RES_SCALE_MAX, RES_SCALE_MIN, type Quality, type QualityPreset } from './quality';
import { Sky } from './Sky';
import { weaponMaterial } from './weapons';
import { TextureLibrary } from './textures';

/** Objects on this layer are drawn in a second pass, on top of the world, with their own field of view. */
export const VIEW_LAYER = 1;

export interface FrameStats {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  resScale: number;
}

export function hasWebGL2(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

const RES_WINDOW_SEC = 0.5;
/** Average frame time (ms) above which resolution is given up, and below which it may be won back. */
const SLOW_MS = 18.6;
const FAST_MS = 17.3;

export class Gfx {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.08, 520);
  /** Draws the weapon in the player's hands: same place as `camera`, narrower lens, own depth range. */
  readonly viewCamera = new THREE.PerspectiveCamera(50, 1, 0.01, 6);
  readonly sun = new THREE.DirectionalLight(0xffffff, 3);
  readonly hemi = new THREE.HemisphereLight(0xffffff, 0x886644, 0.6);
  readonly stats: FrameStats = { fps: 60, frameMs: 16.7, drawCalls: 0, triangles: 0, resScale: 1 };

  quality: Quality;
  preset: QualityPreset;
  textures: TextureLibrary;
  map: BuiltMap | null = null;
  /** Direction the sunlight travels, in world space. */
  readonly sunDir = new THREE.Vector3(0.5, -0.7, -0.4).normalize();
  /** Called after the preset changes, so other systems can rebuild what depends on it. */
  onQualityChanged: (() => void) | null = null;
  /** Lets dynamic resolution drop the pixel count to hold the frame rate. */
  dynamicResolution = true;
  /** Draw the weapon pass. */
  drawViewLayer = true;

  private mapMeshes: MapMeshes | null = null;
  private sky: Sky | null = null;
  private envTexture: THREE.Texture | null = null;
  private width = 1;
  private height = 1;
  private resScale = 1;
  private appliedRatio = 0;
  private shadowDirty = true;
  private winTime = 0;
  private winFrames = 0;
  private fastWindows = 0;
  private holdWindows = 4;
  private sinceRaise = 99;
  private fpsTime = 0;
  private fpsFrames = 0;

  constructor(
    readonly canvas: HTMLCanvasElement,
    quality: Quality,
  ) {
    this.quality = quality;
    this.preset = QUALITY[quality];
    // multisampling is affordable on a desktop GPU; phones spend those pixels on resolution instead
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !coarse,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    const r = this.renderer;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.autoClear = false;
    r.info.autoReset = false;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.setClearColor(0x0b0d10, 1);

    this.textures = this.makeTextures();
    this.camera.layers.set(0);
    this.viewCamera.layers.set(VIEW_LAYER);
    // lights have layers too: without this the weapon pass would be unlit
    this.sun.layers.enableAll();
    this.hemi.layers.enableAll();
    this.scene.add(this.sun, this.sun.target, this.hemi);
    this.scene.matrixWorldAutoUpdate = true;

    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => {
      this.shadowDirty = true;
      this.appliedRatio = 0;
    });
    this.resize(window.innerWidth, window.innerHeight);
  }

  private makeTextures(): TextureLibrary {
    const max = this.renderer.capabilities.getMaxAnisotropy();
    return new TextureLibrary({
      normalMaps: this.preset.normalMaps,
      anisotropy: Math.min(this.preset.anisotropy, max),
      maxSize: this.preset.maxTexture,
    });
  }

  get shadowsOn(): boolean {
    return this.preset.shadows !== 'off';
  }

  /** Real character shadows are drawn (otherwise characters use blob shadows). */
  get liveShadows(): boolean {
    return this.preset.shadows === 'live';
  }

  /** Builds (or rebuilds) the world for a map. */
  loadMap(map: BuiltMap): void {
    this.unloadMap();
    this.map = map;
    const env = map.layout.environment;
    this.applyEnvironment(env);
    this.mapMeshes = buildMapMeshes(map, this.textures, {
      shadows: this.shadowsOn,
      envIntensity: 1,
      simple: this.quality === 'low',
    });
    this.scene.add(this.mapMeshes.group);
    this.fitShadowCamera(map);
    this.shadowDirty = true;
  }

  unloadMap(): void {
    if (this.mapMeshes) {
      this.scene.remove(this.mapMeshes.group);
      this.mapMeshes.dispose();
      this.mapMeshes = null;
    }
    if (this.sky) {
      this.scene.remove(this.sky.mesh);
      this.sky.dispose();
      this.sky = null;
    }
    if (this.envTexture) {
      this.envTexture.dispose();
      this.envTexture = null;
    }
    this.scene.environment = null;
    this.map = null;
  }

  private applyEnvironment(env: MapEnvironment): void {
    const p = this.preset;
    this.sunDir.set(env.sunDir[0], env.sunDir[1], env.sunDir[2]).normalize();
    this.sun.color.set(env.sunColor);
    this.sun.intensity = env.sunIntensity;
    this.hemi.color.set(env.skyTop).lerp(new THREE.Color(env.skyHorizon), 0.55);
    this.hemi.groundColor.set(env.groundColor);
    // with image-based lighting on, the sky texture supplies most of the fill light
    this.hemi.intensity = p.envIntensity > 0 ? env.ambient * 0.9 : env.ambient * 1.9;
    this.scene.fog = new THREE.FogExp2(env.fogColor, env.fogDensity);
    this.renderer.toneMappingExposure = env.exposure;

    this.sky = new Sky(env);
    this.scene.add(this.sky.mesh);
    if (p.envIntensity > 0) {
      this.envTexture = this.sky.bakeEnvironment(this.renderer);
      this.scene.environment = this.envTexture;
      this.scene.environmentIntensity = p.envIntensity;
    }
    // metal with no surroundings to reflect goes black: without image-based light, weapons are painted
    weaponMaterial().metalness = p.envIntensity > 0 ? 0.42 : 0.06;

    const s = this.sun.shadow;
    this.renderer.shadowMap.enabled = this.shadowsOn;
    this.sun.castShadow = this.shadowsOn;
    if (this.shadowsOn) {
      s.mapSize.set(p.shadowSize, p.shadowSize);
      s.bias = -0.0006;
      s.normalBias = 0.045;
      s.radius = 1.6;
      s.map?.dispose();
      s.map = null;
    }
  }

  /** One shadow map covers the whole play area, so it can be drawn once and kept. */
  private fitShadowCamera(map: BuiltMap): void {
    const [minX, minZ, maxX, maxZ] = map.layout.playArea;
    const pad = 5;
    let top = 6;
    for (const p of map.prims) {
      if (!p.render || p.noShadow) continue;
      if (p.x < minX - pad || p.x > maxX + pad || p.z < minZ - pad || p.z > maxZ + pad) continue;
      const y = p.y + p.hy;
      if (y > top) top = y;
    }
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const target = new THREE.Vector3(cx, 0, cz);
    const dist = 120;
    this.sun.position.copy(target).addScaledVector(this.sunDir, -dist);
    this.sun.target.position.copy(target);
    this.sun.updateMatrixWorld();
    this.sun.target.updateMatrixWorld();

    const cam = this.sun.shadow.camera;
    const view = new THREE.Matrix4().lookAt(this.sun.position, target, new THREE.Vector3(0, 1, 0));
    const inv = view.clone().invert();
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (const x of [minX - pad, maxX + pad])
      for (const z of [minZ - pad, maxZ + pad])
        for (const y of [-1.5, top + 1]) {
          // light space: the camera looks down its own -Z from the sun's position
          v.set(x - this.sun.position.x, y - this.sun.position.y, z - this.sun.position.z).applyMatrix4(inv);
          box.expandByPoint(v);
        }
    cam.left = box.min.x;
    cam.right = box.max.x;
    cam.bottom = box.min.y;
    cam.top = box.max.y;
    cam.near = Math.max(1, -box.max.z - 2);
    cam.far = -box.min.z + 2;
    cam.updateProjectionMatrix();
  }

  /** Switches graphics preset. Rebuilds textures, materials and the map with the new settings. */
  setQuality(q: Quality): void {
    if (q === this.quality) return;
    const map = this.map;
    this.unloadMap();
    this.textures.dispose();
    this.quality = q;
    this.preset = QUALITY[q];
    this.textures = this.makeTextures();
    this.resScale = 1;
    this.appliedRatio = 0;
    if (map) this.loadMap(map);
    this.applySize();
    this.onQualityChanged?.();
  }

  /** Ask for the frozen shadow map to be drawn again (something static changed). */
  refreshShadows(): void {
    this.shadowDirty = true;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.appliedRatio = 0;
    this.applySize();
  }

  private applySize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, this.preset.maxDpr);
    const ratio = dpr * (this.dynamicResolution ? this.resScale : 1);
    if (Math.abs(ratio - this.appliedRatio) < 0.004) return;
    this.appliedRatio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.width, this.height, false);
    const aspect = this.width / this.height;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.viewCamera.aspect = aspect;
    this.viewCamera.updateProjectionMatrix();
    this.stats.resScale = this.dynamicResolution ? this.resScale : 1;
  }

  /** Sets the main camera's vertical field of view in degrees. */
  setFov(deg: number): void {
    if (Math.abs(this.camera.fov - deg) < 0.01) return;
    this.camera.fov = deg;
    this.camera.updateProjectionMatrix();
  }

  /** Draws one frame. `dt` is the time since the last one, in seconds. */
  render(dt: number): void {
    const r = this.renderer;
    this.adaptResolution(dt);
    this.sky?.follow(this.camera);
    this.viewCamera.position.copy(this.camera.position);
    this.viewCamera.quaternion.copy(this.camera.quaternion);

    if (this.shadowsOn && (this.shadowDirty || this.liveShadows)) {
      r.shadowMap.needsUpdate = true;
      this.shadowDirty = false;
    }
    r.info.reset();
    r.clear();
    r.render(this.scene, this.camera);
    if (this.drawViewLayer) {
      r.clearDepth();
      r.render(this.scene, this.viewCamera);
    }
    this.stats.drawCalls = r.info.render.calls;
    this.stats.triangles = r.info.render.triangles;

    this.fpsTime += dt;
    this.fpsFrames++;
    if (this.fpsTime >= 0.5) {
      this.stats.fps = this.fpsFrames / this.fpsTime;
      this.stats.frameMs = (this.fpsTime / this.fpsFrames) * 1000;
      this.fpsTime = 0;
      this.fpsFrames = 0;
    }
  }

  /**
   * Dynamic resolution. A slow half-second gives pixels up at once; they are won back a little at a time,
   * and each failed attempt makes the next one wait longer, so the picture does not pump.
   */
  private adaptResolution(dt: number): void {
    if (!this.dynamicResolution) return;
    // a stall (tab switch, garbage collection) says nothing about rendering cost
    if (dt > 0.25) return;
    this.winTime += dt;
    this.winFrames++;
    if (this.winTime < RES_WINDOW_SEC) return;
    const avg = (this.winTime / this.winFrames) * 1000;
    this.winTime = 0;
    this.winFrames = 0;
    this.sinceRaise++;
    if (avg > SLOW_MS && this.resScale > RES_SCALE_MIN) {
      const drop = avg > 24 ? 0.15 : 0.08;
      this.resScale = Math.max(RES_SCALE_MIN, this.resScale - drop);
      if (this.sinceRaise <= 2) this.holdWindows = Math.min(40, this.holdWindows * 2);
      this.fastWindows = 0;
      this.applySize();
    } else if (avg < FAST_MS && this.resScale < RES_SCALE_MAX) {
      if (++this.fastWindows >= this.holdWindows) {
        this.resScale = Math.min(RES_SCALE_MAX, this.resScale + 0.05);
        this.fastWindows = 0;
        this.sinceRaise = 0;
        this.applySize();
      }
    } else {
      this.fastWindows = 0;
    }
  }

  /**
   * Measures what one frame of the current scene really costs, in ms, ignoring the display's refresh
   * rate: each sample draws the scene several times and then waits for the GPU to finish. `stop` is
   * asked before every sample; when it says yes the measurement is abandoned and the result is null.
   */
  async benchmark(durationMs: number, stop?: () => boolean): Promise<number | null> {
    const gl = this.renderer.getContext();
    const px = new Uint8Array(4);
    const samples: number[] = [];
    const repeats = 3;
    const start = performance.now();
    let frame = 0;
    while (performance.now() - start < durationMs) {
      await new Promise<void>((res) => requestAnimationFrame(() => res()));
      if (stop?.()) return null;
      const t0 = performance.now();
      for (let i = 0; i < repeats; i++) this.render(0);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const cost = (performance.now() - t0) / repeats;
      // the first frames compile shaders and upload textures
      if (frame++ >= 4) samples.push(cost);
    }
    if (samples.length === 0) return 999;
    samples.sort((a, b) => a - b);
    return samples[Math.floor(samples.length / 2)]!;
  }

  /** Compiles every shader the scene needs now, so the first firefight does not stutter. */
  warmUp(): void {
    this.renderer.compile(this.scene, this.camera);
    this.renderer.compile(this.scene, this.viewCamera);
  }
}

/** Picks a preset from a measured frame cost at Medium. */
export function qualityForCost(ms: number): Quality {
  if (ms < 6.5) return 'high';
  if (ms < 14) return 'medium';
  return 'low';
}
