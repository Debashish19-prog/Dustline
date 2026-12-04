/**
 * The six guns, the knife and the grenade, built from boxes and cylinders. Each is an original design
 * with its own silhouette. Gun space: -Z is the muzzle end, +Y up, +X the shooter's right, with the
 * origin where the firing hand closes round the grip.
 */
import { WeaponId } from '@dustline/shared';
import * as THREE from 'three';
import { MeshBuilder } from './shapes';

const METAL = 0x2b2e33;
const DARK = 0x17181b;
const STEEL = 0x5b6068;
const TAN = 0x9c7c50;
const OLIVE = 0x4d5338;
const WOOD = 0x6e4526;
const YELLOW = 0xffd23f;
const GLASS = 0x1c3a5c;
const BRASS = 0xb98a2c;

export type PartName = 'gun' | 'mag' | 'action';

export interface WeaponModel {
  id: WeaponId;
  /** Geometry per moving part. `gun` always exists. */
  parts: Partial<Record<PartName, THREE.BufferGeometry>>;
  /** Everything in one piece, for the gun in another player's hands. */
  whole: THREE.BufferGeometry;
  muzzle: THREE.Vector3;
  eject: THREE.Vector3;
  /** Where the supporting hand holds. */
  support: THREE.Vector3;
  /** Height of the line of sight above the origin: this is brought to the centre of the screen. */
  sightY: number;
  /** Rest pose of the origin in camera space when firing from the hip. */
  hip: THREE.Vector3;
  /** How far forward of the eye the gun sits when aimed. */
  adsZ: number;
  /** How hard the model kicks back per shot (metres) and up (radians). */
  kick: number;
  kickRot: number;
  /** Travel of the pump or bolt, along +Z. */
  actionTravel: number;
}

type Build = Record<PartName, MeshBuilder>;

interface Spec {
  muzzle: [number, number, number];
  eject: [number, number, number];
  support: [number, number, number];
  sightY: number;
  hip: [number, number, number];
  adsZ: number;
  kick: number;
  kickRot: number;
  actionTravel?: number;
  build(b: Build): void;
}

/** Iron sights: a rear notch and a front post, both topping out at `y`. */
function ironSights(g: MeshBuilder, y: number, rearZ: number, frontZ: number): void {
  g.at(-0.009, y - 0.008, rearZ).box(0.005, 0.016, 0.008, DARK);
  g.at(0.009, y - 0.008, rearZ).box(0.005, 0.016, 0.008, DARK);
  g.at(0, y - 0.016, rearZ).box(0.026, 0.006, 0.01, DARK);
  g.at(0, y - 0.011, frontZ).box(0.003, 0.022, 0.004, DARK);
  g.at(0, y - 0.004, frontZ).box(0.0035, 0.005, 0.0045, YELLOW);
}

const SPECS: Record<number, Spec> = {
  [WeaponId.Ranger]: {
    muzzle: [0, 0.04, -0.69],
    eject: [0.03, 0.05, -0.05],
    support: [0, 0.0, -0.33],
    sightY: 0.108,
    hip: [0.155, -0.165, -0.34],
    adsZ: -0.2,
    kick: 0.035,
    kickRot: 0.03,
    build({ gun: g, mag: m }) {
      g.at(0, 0.036, -0.04).box(0.046, 0.076, 0.25, METAL);
      g.at(0, 0.08, -0.14).box(0.022, 0.012, 0.42, DARK);
      g.at(0, 0.036, -0.31).box(0.05, 0.058, 0.28, TAN);
      g.at(0, 0.008, -0.31).box(0.034, 0.012, 0.2, DARK);
      g.at(0, 0.04, -0.54).cyl(0.0095, 0.2, STEEL, 8);
      g.at(0, 0.04, -0.665).cyl(0.015, 0.05, DARK, 8);
      g.at(0, 0.058, -0.44).box(0.016, 0.03, 0.02, DARK);
      g.at(0, 0.042, 0.17).cyl(0.014, 0.18, METAL, 8);
      g.at(0, 0.024, 0.275).box(0.04, 0.1, 0.15, TAN, 1, 0.8);
      g.at(0, 0.02, 0.356).box(0.044, 0.118, 0.018, DARK);
      g.at(0, -0.05, 0.035, 0.3).box(0.036, 0.105, 0.046, DARK);
      g.at(0, -0.014, -0.03).box(0.008, 0.006, 0.075, DARK);
      g.at(0.024, 0.05, -0.05).box(0.004, 0.022, 0.07, STEEL);
      g.at(0, 0.078, 0.07).box(0.03, 0.01, 0.04, DARK);
      ironSights(g, 0.108, 0.04, -0.44);
      m.at(0, -0.075, -0.09, -0.2).box(0.03, 0.15, 0.062, DARK);
      m.at(0, -0.1, -0.096, -0.2).box(0.032, 0.014, 0.064, YELLOW);
    },
  },
  [WeaponId.Wasp]: {
    muzzle: [0, 0.035, -0.4],
    eject: [0.03, 0.045, -0.02],
    support: [0, -0.03, -0.2],
    sightY: 0.1,
    hip: [0.15, -0.16, -0.36],
    adsZ: -0.22,
    kick: 0.022,
    kickRot: 0.02,
    build({ gun: g, mag: m }) {
      g.at(0, 0.032, -0.06).box(0.044, 0.078, 0.3, DARK);
      g.at(0, 0.074, -0.08).box(0.02, 0.01, 0.26, METAL);
      g.at(0, 0.034, -0.27).cyl(0.02, 0.14, METAL, 8);
      g.at(0, 0.034, -0.37).cyl(0.011, 0.07, STEEL, 8);
      // skeleton stock: two thin rails and a pad
      g.at(-0.016, 0.05, 0.19).box(0.006, 0.008, 0.2, STEEL);
      g.at(0.016, 0.05, 0.19).box(0.006, 0.008, 0.2, STEEL);
      g.at(0, 0.03, 0.295).box(0.044, 0.09, 0.014, DARK);
      g.at(0, -0.048, 0.03, 0.26).box(0.034, 0.1, 0.044, DARK);
      g.at(0, -0.035, -0.2, -0.1).box(0.03, 0.06, 0.034, OLIVE);
      g.at(0, 0.076, -0.19).box(0.05, 0.004, 0.03, YELLOW);
      ironSights(g, 0.1, 0.05, -0.2);
      m.at(0, -0.09, -0.075).box(0.026, 0.19, 0.036, METAL);
      m.at(0, -0.18, -0.075).box(0.03, 0.012, 0.04, DARK);
    },
  },
  [WeaponId.Longbow]: {
    muzzle: [0, 0.03, -0.92],
    eject: [0.03, 0.045, -0.02],
    support: [0, -0.01, -0.34],
    sightY: 0.105,
    hip: [0.16, -0.17, -0.3],
    adsZ: -0.16,
    kick: 0.09,
    kickRot: 0.09,
    actionTravel: 0.07,
    build({ gun: g, mag: m, action: a }) {
      // one long stock from butt to fore-end
      g.at(0, 0.0, -0.2).box(0.046, 0.05, 0.44, WOOD);
      g.at(0, -0.005, 0.2, -0.1).box(0.042, 0.085, 0.3, WOOD, 0.8, 1);
      g.at(0, 0.03, 0.335).box(0.044, 0.11, 0.02, DARK);
      g.at(0, 0.075, 0.2).box(0.03, 0.02, 0.14, DARK);
      g.at(0, -0.055, 0.045, 0.45).box(0.034, 0.09, 0.044, WOOD);
      g.at(0, 0.035, -0.08).box(0.04, 0.04, 0.26, METAL);
      g.at(0, 0.032, -0.55).cyl(0.011, 0.68, STEEL, 8, 0.009);
      g.at(0, 0.032, -0.9).cyl(0.015, 0.05, DARK, 8);
      // scope: tube, two bells, mounts, a blue lens at each end
      g.at(0, 0.105, -0.1).cyl(0.017, 0.24, DARK, 10);
      g.at(0, 0.105, -0.255).cyl(0.025, 0.07, DARK, 10, 0.027);
      g.at(0, 0.105, 0.045).cyl(0.021, 0.05, DARK, 10);
      g.at(0, 0.105, -0.291).cyl(0.023, 0.002, GLASS, 10);
      g.at(0, 0.105, 0.071).cyl(0.018, 0.002, GLASS, 10);
      g.at(0, 0.07, -0.16).box(0.014, 0.036, 0.02, METAL);
      g.at(0, 0.07, -0.02).box(0.014, 0.036, 0.02, METAL);
      g.at(0, 0.128, -0.1).cyl(0.008, 0.02, YELLOW, 6);
      a.at(0.03, 0.04, 0.03, 0, 0, -0.5).box(0.05, 0.01, 0.012, STEEL);
      a.at(0.056, 0.028, 0.03).ball(0.011, 0.011, 0.011, DARK, 6, 4);
      a.at(0, 0.036, 0.06).cyl(0.011, 0.08, STEEL, 8);
      m.at(0, -0.04, -0.08).box(0.03, 0.04, 0.08, DARK);
    },
  },
  [WeaponId.Breacher]: {
    muzzle: [0, 0.042, -0.68],
    eject: [0.03, 0.04, -0.04],
    support: [0, -0.002, -0.36],
    sightY: 0.078,
    hip: [0.155, -0.16, -0.32],
    adsZ: -0.2,
    kick: 0.08,
    kickRot: 0.08,
    actionTravel: 0.08,
    build({ gun: g, action: a }) {
      g.at(0, 0.03, -0.03).box(0.046, 0.07, 0.24, METAL);
      g.at(0, 0.042, -0.41).cyl(0.012, 0.54, STEEL, 8);
      g.at(0, 0.008, -0.38).cyl(0.012, 0.46, METAL, 8);
      g.at(0, 0.008, -0.615).cyl(0.014, 0.014, DARK, 8);
      g.at(0, 0.025, -0.6).box(0.012, 0.05, 0.016, DARK);
      g.at(0, 0.005, 0.22, -0.16).box(0.04, 0.08, 0.26, WOOD, 0.85, 1);
      g.at(0, 0.03, 0.345).box(0.044, 0.105, 0.02, DARK);
      g.at(0, -0.045, 0.06, 0.5).box(0.034, 0.08, 0.044, WOOD);
      g.at(0, -0.012, -0.02).box(0.008, 0.006, 0.07, DARK);
      g.at(0, 0.069, -0.03).box(0.016, 0.008, 0.2, DARK);
      g.at(0, 0.058, -0.67).box(0.004, 0.012, 0.004, YELLOW);
      g.at(0, 0.074, 0.05).box(0.02, 0.008, 0.01, DARK);
      // the pump: ribbed fore-end that slides back
      a.at(0, 0.006, -0.36).box(0.05, 0.046, 0.17, WOOD);
      for (let i = 0; i < 4; i++) a.at(0, 0.006, -0.42 + i * 0.04).box(0.053, 0.05, 0.012, DARK);
    },
  },
  [WeaponId.Anvil]: {
    muzzle: [0, 0.04, -0.78],
    eject: [0.035, 0.05, -0.06],
    support: [0, -0.02, -0.3],
    sightY: 0.112,
    hip: [0.165, -0.18, -0.32],
    adsZ: -0.18,
    kick: 0.04,
    kickRot: 0.028,
    build({ gun: g, mag: m }) {
      g.at(0, 0.04, -0.06).box(0.058, 0.09, 0.34, METAL);
      g.at(0, 0.09, -0.06).box(0.05, 0.012, 0.22, DARK);
      g.at(0, 0.04, -0.36).box(0.05, 0.05, 0.26, OLIVE);
      // perforated barrel shroud, suggested by raised bands
      for (let i = 0; i < 5; i++) g.at(0, 0.04, -0.27 - i * 0.045).box(0.054, 0.054, 0.012, DARK);
      g.at(0, 0.04, -0.62).cyl(0.013, 0.28, STEEL, 8);
      g.at(0, 0.04, -0.765).cyl(0.019, 0.05, DARK, 8, 0.016);
      // carrying handle
      g.at(0, 0.122, -0.2).box(0.012, 0.012, 0.12, DARK);
      g.at(0, 0.106, -0.145).box(0.012, 0.03, 0.012, DARK);
      g.at(0, 0.106, -0.255).box(0.012, 0.03, 0.012, DARK);
      // folded bipod
      g.at(-0.02, 0.004, -0.42, 0.06).cyl(0.005, 0.22, STEEL, 6);
      g.at(0.02, 0.004, -0.42, 0.06).cyl(0.005, 0.22, STEEL, 6);
      g.at(0, 0.03, 0.2).box(0.03, 0.03, 0.16, METAL);
      g.at(0, 0.02, 0.31).box(0.046, 0.12, 0.07, OLIVE, 1, 0.7);
      g.at(0, 0.02, 0.352).box(0.05, 0.126, 0.016, DARK);
      g.at(0, -0.05, 0.05, 0.28).box(0.038, 0.105, 0.048, DARK);
      g.at(0, -0.014, -0.02).box(0.008, 0.006, 0.08, DARK);
      ironSights(g, 0.112, 0.03, -0.46);
      // box magazine with its belt
      m.at(-0.012, -0.07, -0.1).box(0.09, 0.12, 0.13, OLIVE);
      m.at(-0.012, -0.005, -0.1).box(0.086, 0.012, 0.126, DARK);
      m.at(0.012, 0.005, -0.1).box(0.03, 0.012, 0.03, BRASS);
      m.at(-0.012, -0.07, -0.166).box(0.05, 0.03, 0.004, YELLOW);
    },
  },
  [WeaponId.P9]: {
    muzzle: [0, 0.045, -0.2],
    eject: [0.02, 0.055, -0.02],
    support: [0, -0.06, 0.02],
    sightY: 0.078,
    hip: [0.14, -0.15, -0.4],
    adsZ: -0.32,
    kick: 0.03,
    kickRot: 0.07,
    actionTravel: 0.035,
    build({ gun: g, mag: m, action: a }) {
      g.at(0, 0.02, -0.05).box(0.028, 0.03, 0.17, DARK);
      g.at(0, -0.05, 0.035, 0.22).box(0.03, 0.11, 0.048, DARK, 0.95, 0.95);
      g.at(0, -0.008, -0.045).box(0.008, 0.006, 0.06, DARK);
      g.at(0, -0.022, -0.073).box(0.008, 0.032, 0.006, DARK);
      g.at(0, 0.01, -0.118).box(0.02, 0.012, 0.03, METAL);
      g.at(0.016, -0.05, 0.035, 0.22).box(0.002, 0.06, 0.03, OLIVE);
      g.at(-0.016, -0.05, 0.035, 0.22).box(0.002, 0.06, 0.03, OLIVE);
      // the slide travels back on each shot
      a.at(0, 0.05, -0.05).box(0.03, 0.034, 0.19, METAL);
      a.at(0, 0.045, -0.15).cyl(0.007, 0.012, STEEL, 8);
      for (let i = 0; i < 4; i++) a.at(0, 0.05, 0.015 + i * 0.008).box(0.032, 0.026, 0.003, DARK);
      a.at(-0.008, 0.072, 0.035).box(0.004, 0.012, 0.006, DARK);
      a.at(0.008, 0.072, 0.035).box(0.004, 0.012, 0.006, DARK);
      a.at(0, 0.072, -0.135).box(0.003, 0.012, 0.004, YELLOW);
      m.at(0, -0.1, 0.045, 0.22).box(0.024, 0.02, 0.04, METAL);
    },
  },
};

function buildParts(spec: Spec): Build {
  const b: Build = { gun: new MeshBuilder(), mag: new MeshBuilder(), action: new MeshBuilder() };
  spec.build(b);
  return b;
}

function buildWhole(spec: Spec): THREE.BufferGeometry {
  // the same recipe again with all three parts sharing one builder
  const one = new MeshBuilder();
  spec.build({ gun: one, mag: one, action: one });
  return one.build();
}

const models = new Map<number, WeaponModel>();

export function weaponModel(id: number): WeaponModel {
  let m = models.get(id);
  if (m) return m;
  const spec = SPECS[id] ?? SPECS[WeaponId.Ranger]!;
  const b = buildParts(spec);
  const parts: WeaponModel['parts'] = { gun: b.gun.build() };
  if (b.mag.vertexCount) parts.mag = b.mag.build();
  if (b.action.vertexCount) parts.action = b.action.build();
  m = {
    id: id as WeaponId,
    parts,
    whole: buildWhole(spec),
    muzzle: new THREE.Vector3(...spec.muzzle),
    eject: new THREE.Vector3(...spec.eject),
    support: new THREE.Vector3(...spec.support),
    sightY: spec.sightY,
    hip: new THREE.Vector3(...spec.hip),
    adsZ: spec.adsZ,
    kick: spec.kick,
    kickRot: spec.kickRot,
    actionTravel: spec.actionTravel ?? 0,
  };
  models.set(id, m);
  return m;
}

let knife: THREE.BufferGeometry | null = null;
/** A fixed-blade knife, pointing along -Z, held at the origin. */
export function knifeGeometry(): THREE.BufferGeometry {
  if (!knife) {
    const b = new MeshBuilder();
    b.at(0, 0, 0.04).box(0.024, 0.03, 0.11, DARK);
    b.at(0, 0, -0.02).box(0.012, 0.06, 0.012, STEEL);
    b.at(0, 0.004, -0.12, 0, 0, 0).box(0.004, 0.034, 0.19, 0xa9b0b8, 1, 0.9);
    b.at(0, 0.012, -0.235, 0.5).box(0.004, 0.022, 0.05, 0xa9b0b8);
    knife = b.build();
  }
  return knife;
}

let grenade: THREE.BufferGeometry | null = null;
/** A round fragmentation grenade about 9 cm across, centred on the origin. */
export function grenadeGeometry(): THREE.BufferGeometry {
  if (!grenade) {
    const b = new MeshBuilder();
    b.at(0, 0, 0).ball(0.042, 0.048, 0.042, OLIVE, 8, 6);
    b.at(0, 0, 0).box(0.086, 0.008, 0.02, DARK);
    b.at(0, 0.052, 0, Math.PI / 2).cyl(0.014, 0.022, STEEL, 6);
    b.at(0.02, 0.05, 0, 0, 0, -0.5).box(0.012, 0.06, 0.016, STEEL);
    b.at(-0.018, 0.064, 0).box(0.02, 0.004, 0.02, YELLOW);
    grenade = b.build();
  }
  return grenade;
}

let arm: THREE.BufferGeometry | null = null;
/**
 * A gloved hand and forearm for the first-person view. The fist is at the origin and the forearm runs
 * back along +Z and down toward the elbow.
 */
export function armGeometry(): THREE.BufferGeometry {
  if (!arm) {
    const b = new MeshBuilder();
    b.at(0, 0, 0).box(0.07, 0.08, 0.09, 0x1d1e21);
    b.at(0, 0.004, -0.04).box(0.066, 0.05, 0.03, 0x26282c);
    b.at(0, -0.01, 0.075).box(0.064, 0.066, 0.05, 0x2a2c30);
    b.at(0, -0.02, 0.3, 0, 0, 0).box(0.078, 0.082, 0.42, 0x8a744e, 1.15, 1);
    b.at(0, -0.016, 0.12).box(0.084, 0.086, 0.03, 0x6d5a3c);
    arm = b.build();
  }
  return arm;
}

let gunMaterial: THREE.MeshStandardMaterial | null = null;
/** One material for every weapon: the colours are in the vertices. */
export function weaponMaterial(): THREE.MeshStandardMaterial {
  if (!gunMaterial)
    gunMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.42 });
  return gunMaterial;
}

let softMaterial: THREE.MeshStandardMaterial | null = null;
/** Cloth and skin: no metal, quite rough. */
export function clothMaterial(): THREE.MeshStandardMaterial {
  if (!softMaterial)
    softMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  return softMaterial;
}
