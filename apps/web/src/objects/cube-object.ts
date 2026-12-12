import {
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  ShaderMaterial,
  Vector3,
} from 'three';
import type { Texture, WebGLRenderTarget } from 'three';
import { buildFrameBox, frameBoxRoutePoint } from '@pi/geometry';
import { FX_GLSL } from '../viewport/fx-glsl.ts';
import { createShadowQuad } from './shadow.ts';
import type { StarFx } from './star-fx.ts';
import { StarPieces } from './star-pieces.ts';
import type { ObjectEnv, ObjectFrame, ObjectInstance, ObjectPose } from './types.ts';

const TAU = Math.PI * 2;
/**
 * Rest pose, set once from the owner's reference drawing. In the drawing the front-left edges fall
 * to the right at about 29.8 degrees and the front-right edges rise at about 15.9 degrees. An
 * orthographic view of the box (squashed vertically, see `FRAME_BOX_SQUASH`) gives that outline at
 * a tilt of 24.2 degrees and a turn of 36 degrees, fitted to the drawing's corners (about 4 px
 * rms at its scale). Only the model is tilted and turned; the camera is shared.
 * Spin adds to the turn from this pose, so it starts without a jump.
 */
const ELEVATION = (24.2 * Math.PI) / 180;
const REST_YAW = (36 * Math.PI) / 180;
const SPIN_SECONDS = 45;
const GLOW_SECONDS = 7;
const BOB_SECONDS = 9;
const BOB_AMPLITUDE = 0.035;
const FLOAT_EASE = 8;
const SHADOW_OFFSET_X = 0.07;
const SHADOW_OFFSET_Y = -0.1;
const SHADOW_OPACITY = 0.5;
/** Behind the box in its own units, so the depth test keeps the shadow under it. */
const SHADOW_Z = -1.1;
/** While the box turns its outline changes all the time, so the shadow is this soft round disc. */
const ROUND_RADIUS = 0.8;

const VERTEX = /* glsl */ `
varying vec3 vNormal;
varying vec3 vPos;
void main() {
  vNormal = normalize(normalMatrix * normal);
  vPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/**
 * Flat theme tones picked by where a face points on screen: up is `top`, the left and right
 * sides take `left` and `right`, faces that look down take
 * `dark`. Every face, inside the bars or out, is lit by its true normal. So the turn re-lights every face by itself.
 */
const FRAGMENT = /* glsl */ `
precision highp float;
uniform vec3 uShade[4];
uniform vec3 uHighlight;
uniform vec3 uHead;
uniform vec3 uUp;
uniform float uFxStrength;
uniform float uFxHue;
uniform float uFxRainbow;
uniform float uFxSoundHue;
uniform float uStar;
varying vec3 vNormal;
varying vec3 vPos;
${FX_GLSL}
void main() {
  vec3 n = normalize(vNormal);
  // The rainbow flows through the box along its own position, so it turns with the box.
  float hue = uFxHue + (vPos.x + 0.8 * vPos.y + vPos.z) * 0.35;
  vec3 top = fxApply(uShade[0], hue, uFxRainbow, uFxSoundHue, uFxStrength, uStar, 0.97, 0.75);
  vec3 left = fxApply(uShade[1], hue, uFxRainbow, uFxSoundHue, uFxStrength, uStar, 0.9, 0.75);
  vec3 right = fxApply(uShade[2], hue, uFxRainbow, uFxSoundHue, uFxStrength, uStar, 0.8, 0.75);
  vec3 dark = fxApply(uShade[3], hue, uFxRainbow, uFxSoundHue, uFxStrength, uStar, 0.66, 0.75);
  float up = dot(n, uUp);
  vec3 c = mix(left, right, smoothstep(-0.3, 0.3, n.x));
  c = mix(c, top, smoothstep(0.55, 0.85, up));
  c = mix(c, dark, (1.0 - smoothstep(-0.5, 0.1, up)) * 0.8);
  float g = (1.0 - smoothstep(0.0, 0.28, distance(vPos, uHead))) * 0.7;
  if (g > 0.001) {
    vec3 hl = fxApply(uHighlight, hue, uFxRainbow, uFxSoundHue, uFxStrength, 0.0, 0.0, 1.0);
    c = mix(c, hl, g);
  }
  gl_FragColor = vec4(c, 1.0);
}
`;

/**
 * The cube: a real 3D open box of twelve solid square bars, depth tested, seen at the rest pose of the owner's reference.
 * Spin turns it about the vertical axis like a turntable.
 */
export class CubeObject implements ObjectInstance {
  readonly root = new Group();
  private readonly body = new Group();
  private readonly tilt = new Group();
  private readonly spinner = new Group();
  private readonly shadowOffset = new Group();
  private readonly geometry = new BufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly mesh: Mesh;
  /** The same box drawn white, for the baked silhouette, with the same tilt and turn. */
  private readonly silTilt = new Group();
  private readonly silSpinner = new Group();
  private readonly silMaterial = new MeshBasicMaterial({ color: 0xffffff, depthTest: false });
  private readonly silhouette: Mesh;
  private readonly disc: Mesh;
  private readonly shadowTarget: WebGLRenderTarget;
  private readonly shadowQuad: Mesh;
  private wideTarget: WebGLRenderTarget | null = null;
  private star: StarPieces | null = null;
  private readonly head = new Vector3();
  private readonly scratch = new Float64Array(3);
  private angle = 0;
  private lap = 0;
  private float = 0;
  private floatAmount = 1;
  /** Whether the baked fields are the round fallback (turning) or the box outline (at rest). */
  private round = false;

  constructor(private readonly env: ObjectEnv) {
    const box = buildFrameBox();
    this.geometry.setAttribute('position', new BufferAttribute(box.positions, 3));
    this.geometry.setAttribute('normal', new BufferAttribute(box.normals, 3));
    this.geometry.setIndex(new BufferAttribute(box.indices, 1));
    this.material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uShade: { value: env.theme.shades },
        uHighlight: { value: env.theme.highlight },
        uHead: { value: this.head },
        uUp: { value: new Vector3(0, Math.cos(ELEVATION), Math.sin(ELEVATION)) },
        uFxStrength: env.fx.strengthObject,
        uFxHue: env.fx.hueObject,
        uFxRainbow: env.fx.rainbowObject,
        uFxSoundHue: env.fx.soundHueObject,
        uStar: env.star.face,
      },
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.spinner.add(this.mesh);
    this.tilt.add(this.spinner);
    this.tilt.rotation.x = ELEVATION;
    this.spinner.rotation.y = REST_YAW;
    this.body.add(this.tilt);

    this.silhouette = new Mesh(this.geometry, this.silMaterial);
    this.silhouette.frustumCulled = false;
    this.silSpinner.add(this.silhouette);
    this.silTilt.add(this.silSpinner);
    this.silTilt.rotation.x = ELEVATION;
    this.silSpinner.rotation.y = REST_YAW;
    this.disc = new Mesh(new CircleGeometry(ROUND_RADIUS, 48), this.silMaterial);
    this.disc.frustumCulled = false;

    this.shadowTarget = env.shadow.makeTarget();
    this.shadowQuad = createShadowQuad(this.shadowTarget, SHADOW_OPACITY);
    (this.shadowQuad.material as ShaderMaterial).depthTest = true;
    this.shadowQuad.position.z = SHADOW_Z;
    this.shadowQuad.renderOrder = 0;
    this.shadowOffset.add(this.shadowQuad);
    this.shadowOffset.position.set(SHADOW_OFFSET_X, SHADOW_OFFSET_Y, 0);

    this.root.add(this.shadowOffset, this.body);
    this.placeHead();
    this.rebake();
  }

  /** Draws the shadow, and the wide field if it exists, from the box as it stands or the disc. */
  rebake(): void {
    const source = this.round ? this.disc : this.silTilt;
    this.env.shadow.bake(source, this.shadowTarget);
    if (this.wideTarget) this.env.shadow.bakeWide(source, this.wideTarget);
  }

  private wide(): WebGLRenderTarget {
    if (!this.wideTarget) {
      this.wideTarget = this.env.shadow.makeWideTarget();
      this.env.shadow.bakeWide(this.round ? this.disc : this.silTilt, this.wideTarget);
    }
    return this.wideTarget;
  }

  private placeHead(): void {
    frameBoxRoutePoint(this.lap, this.scratch);
    this.head.set(this.scratch[0] ?? 0, this.scratch[1] ?? 0, this.scratch[2] ?? 0);
  }

  syncEffects(star: StarFx): void {
    if (!this.star) {
      if (!star.whiteDwarf) return;
      this.star = new StarPieces(this.body, star, this.wide());
    }
    this.star.sync();
  }

  gravityTexture(): Texture {
    return this.wide().texture;
  }

  pose(out: ObjectPose): void {
    // The baked field already holds the turn, so the field itself is never rotated.
    out.angle = 0;
    out.offsetY = this.body.position.y;
  }

  restPose(): void {
    this.angle = 0;
    this.lap = 0;
    this.float = 0;
    this.floatAmount = 1;
    this.spinner.rotation.y = REST_YAW;
    this.body.position.y = 0;
    if (this.round) {
      this.round = false;
      this.silSpinner.rotation.y = REST_YAW;
      this.rebake();
    }
    this.placeHead();
  }

  update(dt: number, frame: ObjectFrame): void {
    const turning = frame.canSpin && dt > 0;
    if (turning) {
      // Left to right (spin 1) turns the near side towards +x. The angle is integrated, so a
      // change of direction or speed never jumps, and a stop leaves the box where it is.
      this.angle = (this.angle + (dt * TAU * frame.spin) / SPIN_SECONDS) % TAU;
      this.spinner.rotation.y = REST_YAW + this.angle;
    }
    if (turning !== this.round) {
      this.round = turning;
      this.silSpinner.rotation.y = REST_YAW + this.angle;
      this.rebake();
    }
    const follow = 1 - Math.exp(-dt * FLOAT_EASE);
    const target = frame.floating ? 1 : 0;
    this.floatAmount += (target - this.floatAmount) * follow;
    if (Math.abs(target - this.floatAmount) < 0.0005) this.floatAmount = target;
    if (this.floatAmount > 0) {
      this.float = (this.float + (dt * TAU) / BOB_SECONDS) % TAU;
      this.body.position.y = Math.sin(this.float) * BOB_AMPLITUDE * this.floatAmount;
    } else {
      this.body.position.y = 0;
    }
    this.lap = (this.lap + dt / GLOW_SECONDS) % 1;
    this.placeHead();
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.silMaterial.dispose();
    this.disc.geometry.dispose();
    this.shadowQuad.geometry.dispose();
    (this.shadowQuad.material as ShaderMaterial).dispose();
    this.shadowTarget.dispose();
    this.star?.dispose();
    this.wideTarget?.dispose();
    this.root.clear();
  }
}
