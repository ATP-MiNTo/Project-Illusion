import {
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  ShaderMaterial,
  SphereGeometry,
} from 'three';
import { MOBIUS_LAP, buildMobius, mobiusSurfacePoint } from '@pi/geometry';
import type { ObjectEnv, ObjectFrame, ObjectInstance } from './types.ts';

const TAU = Math.PI * 2;
/** About 8 percent of the radius of the whole shape. */
const BALL_RADIUS = 0.08;
/** Seconds for the ball to go twice round the strip, which is back to where it began. */
const BALL_SECONDS = 28;
const TURN_SECONDS = 36;
const SCALE = 0.93;
/** How much of the ball shows through the strip when the strip is in front of it. */
const GHOST_OPACITY = 0.55;

const STRIP_VERTEX = /* glsl */ `
varying vec3 vNormal;
void main() {
  vNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** Flat theme tones picked by how much a surface faces the light: dark, left, right, then top. */
const STRIP_FRAGMENT = /* glsl */ `
precision highp float;
uniform vec3 uShade[4];
varying vec3 vNormal;
void main() {
  vec3 n = normalize(vNormal);
  if (n.z < 0.0) n = -n;
  float k = dot(n, normalize(vec3(-0.45, 0.6, 0.66))) * 0.5 + 0.5;
  vec3 c = mix(uShade[1], uShade[2], smoothstep(0.3, 0.6, k));
  c = mix(c, uShade[0], smoothstep(0.62, 0.92, k));
  float edge = 1.0 - abs(n.z);
  c = mix(c, uShade[3], edge * edge * 0.4);
  gl_FragColor = vec4(c, 1.0);
}
`;

const SHADOW_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SHADOW_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUv;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.1, d) * 0.4;
  gl_FragColor = vec4(0.0, 0.0, 0.0, a);
}
`;

/** The Mobius strip: real 3D geometry that turns freely, with a ball travelling its surface. */
export class MobiusObject implements ObjectInstance {
  readonly root = new Group();
  private readonly spinner = new Group();
  private readonly geometry = new BufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly strip: Mesh;
  private readonly ballGeometry = new SphereGeometry(BALL_RADIUS, 20, 14);
  private readonly ballMaterial: MeshLambertMaterial;
  private readonly ghostMaterial: MeshBasicMaterial;
  private readonly ball: Mesh;
  private readonly ghost: Mesh;
  private readonly shadow: Mesh;
  private readonly ambient = new AmbientLight(0xffffff, 0.9);
  private readonly sun = new DirectionalLight(0xffffff, 1.3);
  private readonly hsl = { h: 0, s: 0, l: 0 };
  private readonly point = new Float64Array(3);
  private readonly scratch = new Float64Array(3);
  private turn = 0;
  private travel = 0;
  private lastTheme = -1;

  constructor(private readonly env: ObjectEnv) {
    const mesh = buildMobius();
    this.geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
    this.geometry.setAttribute('normal', new BufferAttribute(mesh.normals, 3));
    this.geometry.setIndex(new BufferAttribute(mesh.indices, 1));
    this.material = new ShaderMaterial({
      vertexShader: STRIP_VERTEX,
      fragmentShader: STRIP_FRAGMENT,
      // The shade colours are changed in place by the theme, so the strip follows it.
      uniforms: { uShade: { value: env.theme.shades } },
      side: DoubleSide,
    });
    this.strip = new Mesh(this.geometry, this.material);
    this.strip.frustumCulled = false;
    this.ballMaterial = new MeshLambertMaterial();
    this.ball = new Mesh(this.ballGeometry, this.ballMaterial);
    // A faint copy that ignores depth, so the ball never vanishes behind the strip.
    this.ghostMaterial = new MeshBasicMaterial({
      transparent: true,
      opacity: GHOST_OPACITY,
      depthTest: false,
      depthWrite: false,
    });
    this.ghost = new Mesh(this.ballGeometry, this.ghostMaterial);
    this.ghost.renderOrder = 3;
    this.ball.frustumCulled = false;
    this.ghost.frustumCulled = false;

    this.shadow = new Mesh(
      new PlaneGeometry(2.2, 2.2),
      new ShaderMaterial({
        vertexShader: SHADOW_VERTEX,
        fragmentShader: SHADOW_FRAGMENT,
        transparent: true,
        depthTest: true,
        depthWrite: false,
      }),
    );
    this.shadow.position.set(0.1, -0.12, -1);
    this.shadow.frustumCulled = false;

    this.sun.position.set(-1.2, 1.8, 2.5);
    this.spinner.add(this.strip, this.ball, this.ghost);
    this.spinner.scale.setScalar(SCALE);
    this.spinner.rotation.set(0.6, 0.5, 0);
    this.root.add(this.shadow, this.ambient, this.sun, this.spinner);
    this.applyTheme();
    this.placeBall();
  }

  private applyTheme(): void {
    const t = this.env.theme;
    // The ball takes the opposite hue of the strip, bright and saturated, so it stands out.
    t.left.getHSL(this.hsl);
    this.ballMaterial.color.setHSL((this.hsl.h + 0.5) % 1, 1, 0.55);
    this.ballMaterial.emissive.copy(this.ballMaterial.color).multiplyScalar(0.4);
    this.ghostMaterial.color.copy(this.ballMaterial.color);
    this.lastTheme = t.version;
  }

  private placeBall(): void {
    mobiusSurfacePoint(this.travel, 0, BALL_RADIUS, this.point, this.scratch);
    this.ball.position.set(this.point[0] ?? 0, this.point[1] ?? 0, this.point[2] ?? 0);
    this.ghost.position.copy(this.ball.position);
  }

  update(dt: number, _frame: ObjectFrame): void {
    if (this.lastTheme !== this.env.theme.version) this.applyTheme();
    this.turn = (this.turn + (dt * TAU) / TURN_SECONDS) % (TAU * 100);
    this.spinner.rotation.y = 0.5 + this.turn;
    this.spinner.rotation.x = 0.6 + 0.45 * Math.sin(this.turn * 0.37);
    this.spinner.rotation.z = 0.25 * Math.sin(this.turn * 0.23);
    this.travel = (this.travel + (dt * MOBIUS_LAP) / BALL_SECONDS) % MOBIUS_LAP;
    this.placeBall();
  }

  rebake(): void {
    // Nothing lives in a render target.
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.ballGeometry.dispose();
    this.ballMaterial.dispose();
    this.ghostMaterial.dispose();
    this.shadow.geometry.dispose();
    (this.shadow.material as ShaderMaterial).dispose();
    this.sun.dispose();
    this.ambient.dispose();
    this.root.clear();
  }
}
