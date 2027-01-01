import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  ShaderMaterial,
  Vector3,
} from 'three';
import type { Matrix4, Texture, WebGLRenderTarget } from 'three';
import {
  FRAME_BOX_HALF,
  FRAME_BOX_SQUASH,
  boxDustShape,
  boxEdgeDistances,
  buildFrameBox,
  frameBoxRoutePoint,
  sampleDust,
} from '@pi/geometry';
import type { FrameBoxMesh } from '@pi/geometry';
import type { DustSource } from './finish/dust-layer.ts';
import type { FinishFx } from './finish/finish-fx.ts';
import { createLiquidMaterial } from './finish/liquid.ts';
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
export const ELEVATION = (24.2 * Math.PI) / 180;
export const REST_YAW = (36 * Math.PI) / 180;
export const SPIN_SECONDS = 45;
const GLOW_SECONDS = 7;
export const BOB_SECONDS = 9;
export const BOB_AMPLITUDE = 0.035;
export const FLOAT_EASE = 8;
export const SHADOW_OFFSET_X = 0.07;
export const SHADOW_OFFSET_Y = -0.1;
export const SHADOW_OPACITY = 0.5;
/** Behind the box in its own units, so the depth test keeps the shadow under it. */
export const SHADOW_Z = -1.1;
/**
 * While the box turns, the shadow is baked again from the box at its current angle, so it is the
 * real bar outline as at rest. A bake is one silhouette render and a few blur passes, so it waits
 * until the angle has moved this far since the last bake. At 1x (45 s a turn) that is about five
 * small bakes a second, and at the fastest speed at most one per frame. The White dwarf halo field
 * uses the same step, but only while the halo is showing.
 */
export const BAKE_STEP = (1.5 * Math.PI) / 180;

/** The shortest angle between two turns, in radians, from 0 to half a turn. */
export function turnApart(a: number, b: number): number {
  const d = Math.abs(a - b) % TAU;
  return d > Math.PI ? TAU - d : d;
}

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
  private readonly box: FrameBoxMesh;
  private readonly up = new Vector3(0, Math.cos(ELEVATION), Math.sin(ELEVATION));
  /** The same box drawn white, for the baked silhouette, with the same tilt and turn. */
  private readonly silTilt = new Group();
  private readonly silSpinner = new Group();
  private readonly silMaterial = new MeshBasicMaterial({ color: 0xffffff, depthTest: false });
  private readonly silhouette: Mesh;
  private readonly shadowTarget: WebGLRenderTarget;
  private readonly shadowQuad: Mesh;
  /** The bar-outline wide field, for Gravity. Made the first time Gravity needs it. */
  private wideTarget: WebGLRenderTarget | null = null;
  /** The solid box wide field, for the White dwarf halo, so the glow fills the openings. */
  private haloTarget: WebGLRenderTarget | null = null;
  private haloBox: Mesh | null = null;
  private star: StarPieces | null = null;
  private readonly head = new Vector3();
  private readonly scratch = new Float64Array(3);
  private angle = 0;
  private lap = 0;
  private float = 0;
  private floatAmount = 1;
  /** The turn the shadow field and the wide field were last baked at. */
  private bakedAngle = 0;
  private bakedWideAngle = 0;
  private bakedHaloAngle = 0;

  constructor(private readonly env: ObjectEnv) {
    const box = buildFrameBox();
    this.box = box;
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
        uUp: { value: this.up },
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

    this.shadowTarget = env.shadow.makeTarget();
    this.shadowQuad = createShadowQuad(this.shadowTarget, SHADOW_OPACITY, env.star.halo);
    (this.shadowQuad.material as ShaderMaterial).depthTest = true;
    this.shadowQuad.position.z = SHADOW_Z;
    this.shadowQuad.renderOrder = 0;
    this.shadowOffset.add(this.shadowQuad);
    this.shadowOffset.position.set(SHADOW_OFFSET_X, SHADOW_OFFSET_Y, 0);

    this.root.add(this.shadowOffset, this.body);
    this.placeHead();
    this.bakeShadow();
  }

  /** Draws the shadow, and the wide fields that exist, again at the current angle, for a lost graphics context. A field that is not showing is baked once more when it is next needed. */
  rebake(): void {
    this.bakeShadow();
    if (this.wideTarget) this.bakeWideField(this.wideTarget);
    if (this.haloTarget) this.bakeHaloField(this.haloTarget);
  }

  /** Draws the shadow from the box at the current angle. */
  private bakeShadow(): void {
    this.silSpinner.rotation.y = REST_YAW + this.angle;
    this.env.shadow.bake(this.silTilt, this.shadowTarget);
    this.bakedAngle = this.angle;
  }

  /** Draws the Gravity field (the bar outline) from the box at the current angle. */
  private bakeWideField(target: WebGLRenderTarget): void {
    this.silSpinner.rotation.y = REST_YAW + this.angle;
    this.env.shadow.bakeWide(this.silTilt, target);
    this.bakedWideAngle = this.angle;
  }

  /** Draws the halo field from the solid box, the same size as the frame, at the current angle. */
  private bakeHaloField(target: WebGLRenderTarget): void {
    const solid = this.haloBox;
    if (!solid) return;
    this.silSpinner.rotation.y = REST_YAW + this.angle;
    this.silhouette.visible = false;
    solid.visible = true;
    this.env.shadow.bakeWide(this.silTilt, target);
    solid.visible = false;
    this.silhouette.visible = true;
    this.bakedHaloAngle = this.angle;
  }

  /**
   * Bakes what has moved, each at most once. The shadow waits for `step` radians. The halo field
   * waits for `step` too, but only while the halo shows (`star.halo`). The Gravity field is baked
   * at every change of angle, so the bend turns smoothly with the box, but only while the bend
   * shows (`star.bend`) or the black hole mirrors the box (`star.mirror`): one 256 px silhouette
   * render and five blur passes per frame, only then and while the box turns. A field that is not
   * showing is left alone, and since its baked angle then differs from the box's, it is baked once
   * when it is next needed.
   */
  private bakeMoved(step: number): void {
    if (turnApart(this.angle, this.bakedAngle) > step) this.bakeShadow();
    const star = this.env.star;
    const wanted = star.bend.value > 0 || star.mirror.value > 0;
    if (this.wideTarget && wanted && this.angle !== this.bakedWideAngle) {
      this.bakeWideField(this.wideTarget);
    }
    if (
      this.haloTarget &&
      star.halo.value > 0 &&
      turnApart(this.angle, this.bakedHaloAngle) > step
    ) {
      this.bakeHaloField(this.haloTarget);
    }
  }

  /** The bar-outline wide field, made and baked the first time Gravity needs it. */
  private wide(): WebGLRenderTarget {
    if (!this.wideTarget) {
      this.wideTarget = this.env.shadow.makeWideTarget();
      this.bakeWideField(this.wideTarget);
    }
    return this.wideTarget;
  }

  /** The solid-box halo field, made and baked the first time White dwarf needs it. */
  private halo(): WebGLRenderTarget {
    if (!this.haloTarget) {
      const h = FRAME_BOX_HALF * 2;
      this.haloBox = new Mesh(new BoxGeometry(h, h * FRAME_BOX_SQUASH, h), this.silMaterial);
      this.haloBox.frustumCulled = false;
      this.haloBox.visible = false;
      this.silSpinner.add(this.haloBox);
      this.haloTarget = this.env.shadow.makeWideTarget();
      this.bakeHaloField(this.haloTarget);
    }
    return this.haloTarget;
  }

  private placeHead(): void {
    frameBoxRoutePoint(this.lap, this.scratch);
    this.head.set(this.scratch[0] ?? 0, this.scratch[1] ?? 0, this.scratch[2] ?? 0);
  }

  setLiquid(fx: FinishFx | null): void {
    const current = this.mesh.material as ShaderMaterial;
    if (current !== this.material) current.dispose();
    if (fx && !this.geometry.hasAttribute('aEdge')) {
      this.geometry.setAttribute('aEdge', new BufferAttribute(boxEdgeDistances(this.box), 4));
    }
    this.mesh.material = fx
      ? createLiquidMaterial(fx, 'cube', { up: this.up, head: this.head })
      : this.material;
  }

  setDust(on: boolean): DustSource | null {
    this.mesh.visible = !on;
    this.shadowQuad.visible = !on;
    if (!on) return null;
    const source = boxDustShape(this.box);
    return {
      kind: 'solid',
      sample: (count) => sampleDust(source, count),
      occluder: this.geometry,
      up: this.up,
    };
  }

  dustPose(out: Matrix4): void {
    this.body.updateMatrix();
    this.tilt.updateMatrix();
    this.spinner.updateMatrix();
    out.copy(this.body.matrix).multiply(this.tilt.matrix).multiply(this.spinner.matrix);
  }

  syncEffects(star: StarFx): void {
    if (!this.star) {
      if (!star.whiteDwarf) return;
      this.star = new StarPieces(this.body, star, this.halo());
    }
    this.star.sync();
  }

  gravityTexture(): Texture {
    const target = this.wide();
    // Left alone while the bend was off, so catch up once before it is read again.
    if (this.angle !== this.bakedWideAngle) this.bakeWideField(target);
    return target.texture;
  }

  pose(out: ObjectPose): void {
    // The baked field already holds the turn, so the field itself is never rotated.
    out.angle = 0;
    out.offsetY = this.body.position.y;
    out.lift = Math.cos(this.float) * this.floatAmount;
  }

  restPose(): void {
    this.angle = 0;
    this.lap = 0;
    this.float = 0;
    this.floatAmount = 1;
    this.spinner.rotation.y = REST_YAW;
    this.body.position.y = 0;
    this.bakeMoved(0);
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
    // Turning: bake after a step of angle. Stopped: one last bake where the box stands.
    this.bakeMoved(turning ? BAKE_STEP : 0);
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
    this.setLiquid(null);
    this.material.dispose();
    this.silMaterial.dispose();
    this.shadowQuad.geometry.dispose();
    (this.shadowQuad.material as ShaderMaterial).dispose();
    this.shadowTarget.dispose();
    this.star?.dispose();
    this.wideTarget?.dispose();
    this.haloTarget?.dispose();
    this.haloBox?.geometry.dispose();
    this.root.clear();
  }
}
