/** The sky dome, and the environment lighting baked from it. No HDRI file: the sky is a small shader. */
import type { MapEnvironment } from '@dustline/shared';
import * as THREE from 'three';

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
  gl_Position.z = gl_Position.w; // always at the far plane
}`;

const FRAG = /* glsl */ `
uniform vec3 top;
uniform vec3 horizon;
uniform vec3 ground;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform float sunSize;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  // a wide warm band at the horizon, deepening quickly overhead
  vec3 col = mix(horizon, top, pow(clamp(h, 0.0, 1.0), 0.42));
  col = mix(col, ground, smoothstep(0.0, -0.18, h));
  float s = max(dot(d, sunDir), 0.0);
  col += sunColor * (pow(s, 6.0) * 0.22 + pow(s, 64.0) * 0.45);
  col += sunColor * smoothstep(sunSize, sunSize + 0.0012, s) * 6.0;
  // thin streaks of haze just above the horizon
  float band = smoothstep(0.0, 0.05, h) * (1.0 - smoothstep(0.05, 0.3, h));
  col = mix(col, horizon * 1.08, band * 0.35);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export class Sky {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;

  constructor(env: MapEnvironment) {
    const sun = new THREE.Vector3(-env.sunDir[0], -env.sunDir[1], -env.sunDir[2]).normalize();
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
      toneMapped: false,
      uniforms: {
        top: { value: new THREE.Color(env.skyTop) },
        horizon: { value: new THREE.Color(env.skyHorizon) },
        ground: { value: new THREE.Color(env.groundColor).multiplyScalar(0.6) },
        sunDir: { value: sun },
        sunColor: { value: new THREE.Color(env.sunColor) },
        sunSize: { value: 0.9992 },
      },
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), this.material);
    this.mesh.scale.setScalar(500);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
    this.mesh.name = 'sky';
  }

  /** Keeps the dome centred on the viewer, so it never appears to move. */
  follow(camera: THREE.Camera): void {
    this.mesh.position.copy(camera.position);
  }

  /** Bakes the sky into a prefiltered environment map for image-based lighting. */
  bakeEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
    const scene = new THREE.Scene();
    const dome = new THREE.Mesh(this.mesh.geometry, this.material);
    dome.scale.setScalar(50);
    scene.add(dome);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const target = pmrem.fromScene(scene, 0.04, 0.1, 100);
    pmrem.dispose();
    return target.texture;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
