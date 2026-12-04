/** The round minimap: a top-down drawing of the map that turns with the player. */
import type { BuiltMap } from '@dustline/shared';

/** Pixels per metre in the pre-drawn map image. */
const PPM = 4;
/** Metres from the centre to the rim. */
const RADIUS_M = 30;

export interface Blip {
  x: number;
  z: number;
  yaw: number;
  /** 0 team-mate, 1 enemy. */
  kind: number;
}

export class Minimap {
  private readonly ctx: CanvasRenderingContext2D;
  private base: HTMLCanvasElement | null = null;
  private minX = 0;
  private minZ = 0;
  private readonly size: number;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.size = Math.round(92 * dpr);
    canvas.width = canvas.height = this.size;
    this.ctx = canvas.getContext('2d')!;
  }

  /** Draws the map once into an off-screen image. Higher things are drawn lighter and on top. */
  setMap(map: BuiltMap): void {
    const [x0, z0, x1, z1] = map.layout.playArea;
    const pad = 4;
    this.minX = x0 - pad;
    this.minZ = z0 - pad;
    const c = document.createElement('canvas');
    c.width = Math.ceil((x1 - x0 + pad * 2) * PPM);
    c.height = Math.ceil((z1 - z0 + pad * 2) * PPM);
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(190,170,130,0.16)';
    g.fillRect(pad * PPM, pad * PPM, (x1 - x0) * PPM, (z1 - z0) * PPM);
    const solids = map.prims
      .filter((p) => p.collide && p.render && p.y + p.hy > 0.9 && p.hy > 0.3)
      .sort((a, b) => a.y + a.hy - (b.y + b.hy));
    for (const p of solids) {
      const top = p.y + p.hy;
      const shade = top > 3 ? 0.62 : top > 1.6 ? 0.46 : 0.32;
      g.fillStyle = `rgba(255,255,255,${shade})`;
      g.save();
      g.translate((p.x - this.minX) * PPM, (p.z - this.minZ) * PPM);
      if (p.shape === 'cyl') {
        g.beginPath();
        g.arc(0, 0, p.hx * PPM, 0, Math.PI * 2);
        g.fill();
      } else {
        // a positive rotation about Y turns +X toward -Z, which is anticlockwise on this drawing
        g.rotate(-p.rotY);
        g.fillRect(-p.hx * PPM, -p.hz * PPM, p.hx * 2 * PPM, p.hz * 2 * PPM);
      }
      g.restore();
    }
    this.base = c;
  }

  draw(x: number, z: number, yaw: number, blips: readonly Blip[], count: number): void {
    const g = this.ctx;
    const s = this.size;
    const half = s / 2;
    const scale = half / RADIUS_M;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, s, s);
    g.translate(half, half);
    // turn the world so that the way the player faces is up
    g.rotate(yaw);
    if (this.base) {
      const k = scale / PPM;
      g.drawImage(
        this.base,
        (this.minX - x) * scale,
        (this.minZ - z) * scale,
        this.base.width * k,
        this.base.height * k,
      );
    }
    for (let i = 0; i < count; i++) {
      const b = blips[i]!;
      let bx = (b.x - x) * scale;
      let bz = (b.z - z) * scale;
      const d = Math.sqrt(bx * bx + bz * bz);
      const rim = half - 6;
      // things beyond the rim are pinned to it, so their direction is still readable
      if (d > rim) {
        bx *= rim / d;
        bz *= rim / d;
      }
      g.save();
      g.translate(bx, bz);
      if (b.kind === 1) {
        g.fillStyle = '#ff4545';
        g.beginPath();
        g.arc(0, 0, s * 0.045, 0, Math.PI * 2);
        g.fill();
      } else {
        g.rotate(-b.yaw);
        this.arrow(g, s * 0.085, '#7cb8ff');
      }
      g.restore();
    }
    g.setTransform(1, 0, 0, 1, half, half);
    this.arrow(g, s * 0.11, '#ffd23f');
  }

  /** An arrowhead pointing up, centred on the origin. */
  private arrow(g: CanvasRenderingContext2D, r: number, color: string): void {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, -r);
    g.lineTo(r * 0.72, r * 0.8);
    g.lineTo(0, r * 0.42);
    g.lineTo(-r * 0.72, r * 0.8);
    g.closePath();
    g.fill();
  }
}
