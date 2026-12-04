export type Quality = 'low' | 'medium' | 'high';

export interface QualityPreset {
  /** Cap on the device pixel ratio before dynamic resolution is applied. */
  maxDpr: number;
  /** off: baked contact shading only. frozen: static shadows drawn once. live: redrawn every frame, with characters. */
  shadows: 'off' | 'frozen' | 'live';
  shadowSize: number;
  normalMaps: boolean;
  /** Strength of the sky's image-based lighting. 0 turns it off. */
  envIntensity: number;
  anisotropy: number;
  /** Largest texture edge. */
  maxTexture: number;
  /** Multiplier on particle counts. */
  particles: number;
  decals: number;
  shells: boolean;
  /** Muzzle flashes and explosions cast a brief light. */
  flashLights: boolean;
  /** Draw distance for remote characters' full-detail model. */
  lodDistance: number;
}

export const QUALITY: Record<Quality, QualityPreset> = {
  low: {
    maxDpr: 1,
    shadows: 'frozen',
    shadowSize: 1024,
    normalMaps: false,
    envIntensity: 0,
    anisotropy: 1,
    maxTexture: 256,
    particles: 0.5,
    decals: 24,
    shells: false,
    flashLights: false,
    lodDistance: 14,
  },
  medium: {
    maxDpr: 1.5,
    shadows: 'frozen',
    shadowSize: 2048,
    normalMaps: true,
    envIntensity: 0.55,
    anisotropy: 2,
    maxTexture: 512,
    particles: 1,
    decals: 48,
    shells: false,
    flashLights: true,
    lodDistance: 22,
  },
  high: {
    maxDpr: 2,
    shadows: 'live',
    shadowSize: 2048,
    normalMaps: true,
    envIntensity: 0.6,
    anisotropy: 4,
    maxTexture: 1024,
    particles: 1.5,
    decals: 64,
    shells: true,
    flashLights: true,
    lodDistance: 32,
  },
};

export const QUALITY_NAMES: Record<Quality, string> = { low: 'Low', medium: 'Medium', high: 'High' };

/** Dynamic resolution keeps the frame rate by trading pixels: these are its limits. */
export const RES_SCALE_MIN = 0.6;
export const RES_SCALE_MAX = 1;
