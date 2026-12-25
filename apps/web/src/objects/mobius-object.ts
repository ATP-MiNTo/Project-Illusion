import {
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  CircleGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  ShaderMaterial,
  SphereGeometry,
} from 'three';
import type { Matrix4, Texture, WebGLRenderTarget } from 'three';
import {
  MOBIUS_LAP,
  buildMobius,
  mobiusEdgeDistances,
  mobiusSurfacePoint,
  sampleMobiusDust,
} from '@pi/geometry';
import type { DustSource } from './finish/dust-layer.ts';
import type { FinishFx } from './finish/finish-fx.ts';
import { createLiquidMaterial } from './finish/liquid.ts';
import { FX_GLSL } from '../viewport/fx-glsl.ts';
import type { StarFx } from './star-fx.ts';
import { StarPieces } from './star-pieces.ts';
import type { ObjectEnv, ObjectFrame, ObjectInstance, ObjectPose } from './types.ts';

const TAU = Math.PI * 2;
/** About 8 percent of the radius of the whole shape. */
const BALL_RADIUS = 0.08;
/** Seconds for the ball to go twice round the strip, which is back to where it began. */
const BALL_SECONDS = 28;
const TURN_SECONDS = 36;
const SCALE = 0.93;
/** How much of the ball shows through the strip when the strip is in front of it. */
const GHOST_OPACITY = 0.55;
/**
 * Gravity bends the background round a disc of this radius, in object units. The strip tumbles in
 * 3D, so its outline changes all the time and a baked silhouette would be wrong a moment later.
 */
const GRAVITY_DISC_RADIUS = 0.9;

const STRIP_VERTEX = /* glsl */ `
varying vec3 vNormal;
varying vec2 vLocal;
void main() {
  vNormal = normalize(normalMatrix * normal);
  // The strip is built round the origin, so this angle is its own running parameter.
  vLocal = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** Flat theme tones picked by how much a surface faces the light: dark, left, right, then top. */
const STRIP_FRAGMENT = /* glsl */ `
precision highp float;
#define TAU 6.28318530718
uniform vec3 uShade[4];
uniform float uFxStrength;
uniform float uFxHue;
uniform float uFxRainbow;
uniform float uFxSoundHue;
uniform float uStar;
varying vec3 vNormal;
varying vec2 vLocal;
${FX_GLSL}
void main() {
  vec3 n = normalize(vNormal);
  if (n.z < 0.0) n = -n;
  // The rainbow runs once round the strip, along its length.
  float hue = uFxHue + atan(vLocal.y, vLocal.x) / TAU;
  vec3 top = fxApply(uShade[0], hue, uFxRainbow, uFxSoundHue, uFxStrength, uStar, 0.97, 0.75);
  vec3 left = fxApply(uShade[1], hue, uFxRainbow, uFxSoundHue, uFxStrength, uStar, 0.9, 0.75);
  vec3 right = fxApply(uShade[2], hue, uFxRainbow, uFxSoundHue, uFxStrength, uStar, 0.8, 0.75);
  vec3 dark = fxApply(uShade[3], hue, uFxRainbow, uFxSoundHue, uFxStrength, uStar, 0.66, 0.75);
  float k = dot(n, normalize(vec3(-0.45, 0.6, 0.66))) * 0.5 + 0.5;
  vec3 c = mix(left, right, smoothstep(0.3, 0.6, k));
  c = mix(c, top, smoothstep(0.62, 0.92, k));
  float edge = 1.0 - abs(n.z);
  c = mix(c, dark, edge * edge * 0.4);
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
uniform float uFade;
varying vec2 vUv;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.1, d) * 0.4 * (1.0 - uFade);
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
  private ballHue = -1;
  private baseBallHue = 0;
  private star: StarPieces | null = null;
  private discTarget: WebGLRenderTarget | null = null;
  private disc: Mesh | null = null;

  constructor(private readonly env: ObjectEnv) {
    const mesh = buildMobius(env.mobiusSegments[0], env.mobiusSegments[1]);
    this.geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
    this.geometry.setAttribute('normal', new BufferAttribute(mesh.normals, 3));
    this.geometry.setIndex(new BufferAttribute(mesh.indices, 1));
    this.material = new ShaderMaterial({
      vertexShader: STRIP_VERTEX,
      fragmentShader: STRIP_FRAGMENT,
      // The shade colours are changed in place by the theme, so the strip follows it.
      uniforms: {
        uShade: { value: env.theme.shades },
        uFxStrength: env.fx.strengthObject,
        uFxHue: env.fx.hueObject,
        uFxRainbow: env.fx.rainbowObject,
        uFxSoundHue: env.fx.soundHueObject,
        uStar: env.star.face,
      },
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
        // The white dwarf halo value: a star casts no dark shadow. Shared, never written here.
        uniforms: { uFade: env.star.halo },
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
    this.baseBallHue = (this.hsl.h + 0.5) % 1;
    this.lastTheme = t.version;
    this.ballHue = -1;
    this.colourBall();
  }

  /** The ball follows the rainbow. It repaints only when the hue has moved a visible amount. */
  private colourBall(): void {
    const fx = this.env.fx;
    const turn =
      fx.hueObject.value * fx.rainbowObject.value +
      fx.soundHueObject.value * (1 - fx.rainbowObject.value);
    const hue = (((this.baseBallHue + turn) % 1) + 1) % 1;
    if (Math.abs(hue - this.ballHue) < 0.002) return;
    this.ballHue = hue;
    this.ballMaterial.color.setHSL(hue, 1, 0.55);
    this.ballMaterial.emissive.copy(this.ballMaterial.color).multiplyScalar(0.4);
    this.ghostMaterial.color.copy(this.ballMaterial.color);
  }

  private placeBall(): void {
    mobiusSurfacePoint(this.travel, 0, BALL_RADIUS, this.point, this.scratch);
    this.ball.position.set(this.point[0] ?? 0, this.point[1] ?? 0, this.point[2] ?? 0);
    this.ghost.position.copy(this.ball.position);
  }

  setLiquid(fx: FinishFx | null): void {
    const current = this.strip.material as ShaderMaterial;
    if (current !== this.material) current.dispose();
    if (fx && !this.geometry.hasAttribute('aEdge')) {
      const [along, across] = this.env.mobiusSegments;
      this.geometry.setAttribute(
        'aEdge',
        new BufferAttribute(mobiusEdgeDistances(along, across), 4),
      );
    }
    this.strip.material = fx ? createLiquidMaterial(fx, 'strip') : this.material;
  }

  setDust(on: boolean): DustSource | null {
    this.strip.visible = !on;
    this.shadow.visible = !on;
    this.setAway(0);
    return on ? { kind: 'strip', sample: (count) => sampleMobiusDust(count) } : null;
  }

  dustPose(out: Matrix4): void {
    this.spinner.updateMatrix();
    out.copy(this.spinner.matrix);
  }

  setAway(away: number): void {
    this.ball.scale.setScalar(1 - away);
    this.ghost.scale.setScalar(1 - away);
  }

  syncEffects(star: StarFx): void {
    if (this.lastTheme !== this.env.theme.version) this.applyTheme();
    else this.colourBall();
    if (!this.star) {
      if (!star.whiteDwarf) return;
      // The strip has no fixed outline, so its halo is a soft disc and needs no baking.
      this.star = new StarPieces(this.root, star, null);
    }
    this.star.sync();
  }

  gravityTexture(): Texture {
    if (!this.discTarget) {
      this.disc = new Mesh(
        new CircleGeometry(GRAVITY_DISC_RADIUS, 48),
        new MeshBasicMaterial({ color: 0xffffff, depthTest: false }),
      );
      this.disc.frustumCulled = false;
      this.discTarget = this.env.shadow.makeWideTarget();
      this.env.shadow.bakeWide(this.disc, this.discTarget);
    }
    return this.discTarget.texture;
  }

  pose(out: ObjectPose): void {
    out.angle = 0;
    out.offsetY = 0;
  }

  restPose(): void {
    this.turn = 0;
    this.travel = 0;
    this.spinner.rotation.set(0.6, 0.5, 0);
    this.placeBall();
  }

  update(dt: number, _frame: ObjectFrame): void {
    this.turn = (this.turn + (dt * TAU) / TURN_SECONDS) % (TAU * 100);
    this.spinner.rotation.y = 0.5 + this.turn;
    this.spinner.rotation.x = 0.6 + 0.45 * Math.sin(this.turn * 0.37);
    this.spinner.rotation.z = 0.25 * Math.sin(this.turn * 0.23);
    this.travel = (this.travel + (dt * MOBIUS_LAP) / BALL_SECONDS) % MOBIUS_LAP;
    this.placeBall();
  }

  rebake(): void {
    if (this.discTarget && this.disc) this.env.shadow.bakeWide(this.disc, this.discTarget);
  }

  dispose(): void {
    this.geometry.dispose();
    this.setLiquid(null);
    this.material.dispose();
    this.ballGeometry.dispose();
    this.ballMaterial.dispose();
    this.ghostMaterial.dispose();
    this.shadow.geometry.dispose();
    (this.shadow.material as ShaderMaterial).dispose();
    this.star?.dispose();
    this.discTarget?.dispose();
    this.disc?.geometry.dispose();
    (this.disc?.material as MeshBasicMaterial | undefined)?.dispose();
    this.sun.dispose();
    this.ambient.dispose();
    this.root.clear();
  }
}
