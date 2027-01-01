import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  ShaderMaterial,
  Vector3,
} from 'three';
import type { Matrix4, Texture, WebGLRenderTarget } from 'three';
import { sampleModelDust } from '@pi/geometry';
import type { ModelMesh } from '@pi/geometry';
import {
  BAKE_STEP,
  BOB_AMPLITUDE,
  BOB_SECONDS,
  ELEVATION,
  FLOAT_EASE,
  REST_YAW,
  SHADOW_OFFSET_X,
  SHADOW_OFFSET_Y,
  SHADOW_OPACITY,
  SHADOW_Z,
  SPIN_SECONDS,
  turnApart,
} from './cube-object.ts';
import { FX_GLSL } from '../viewport/fx-glsl.ts';
import type { DustSource } from './finish/dust-layer.ts';
import type { FinishFx } from './finish/finish-fx.ts';
import { createLiquidMaterial } from './finish/liquid.ts';
import { createShadowQuad } from './shadow.ts';
import type { StarFx } from './star-fx.ts';
import { StarPieces } from './star-pieces.ts';
import type { ObjectEnv, ObjectFrame, ObjectInstance, ObjectPose } from './types.ts';

const TAU = Math.PI * 2;

const VERTEX = /* glsl */ `
attribute float tone;
varying vec3 vNormal;
varying vec3 vPos;
varying float vTone;
void main() {
  vNormal = normalize(normalMatrix * normal);
  vPos = position;
  vTone = tone;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/**
 * The cube's flat theme tones by where a surface points on screen. The file's own colours are not
 * used: a part it drew dark takes the dark shade, and a glowing one the highlight.
 */
const FRAGMENT = /* glsl */ `
precision highp float;
uniform vec3 uShade[4];
uniform vec3 uHighlight;
uniform vec3 uUp;
uniform float uFxStrength;
uniform float uFxHue;
uniform float uFxRainbow;
uniform float uFxSoundHue;
uniform float uStar;
varying vec3 vNormal;
varying vec3 vPos;
varying float vTone;
${FX_GLSL}
void main() {
  vec3 n = normalize(vNormal);
  // A file may wind a face inwards: light whichever side is seen.
  if (n.z < 0.0) n = -n;
  float hue = uFxHue + (vPos.x + 0.8 * vPos.y + vPos.z) * 0.35;
  vec3 c;
  if (vTone > 1.5) {
    c = fxApply(uHighlight, hue, uFxRainbow, uFxSoundHue, uFxStrength, 0.0, 0.0, 1.0);
  } else {
    vec3 dark = fxApply(uShade[3], hue, uFxRainbow, uFxSoundHue, uFxStrength, uStar, 0.66, 0.75);
    if (vTone > 0.5) {
      c = dark;
    } else {
      vec3 top = fxApply(uShade[0], hue, uFxRainbow, uFxSoundHue, uFxStrength, uStar, 0.97, 0.75);
      vec3 left = fxApply(uShade[1], hue, uFxRainbow, uFxSoundHue, uFxStrength, uStar, 0.9, 0.75);
      vec3 right = fxApply(uShade[2], hue, uFxRainbow, uFxSoundHue, uFxStrength, uStar, 0.8, 0.75);
      float up = dot(n, uUp);
      c = mix(left, right, smoothstep(-0.3, 0.3, n.x));
      c = mix(c, top, smoothstep(0.55, 0.85, up));
      c = mix(c, dark, (1.0 - smoothstep(-0.5, 0.1, up)) * 0.8);
    }
  }
  gl_FragColor = vec4(c, 1.0);
}
`;

/**
 * The person's own model: depth tested, at the cube's rest pose and turntable spin. It has no
 * travelling light. Its shadow, halo and Gravity field are its own outline.
 */
export class ModelObject implements ObjectInstance {
  readonly root = new Group();
  private readonly body = new Group();
  private readonly tilt = new Group();
  private readonly spinner = new Group();
  private readonly shadowOffset = new Group();
  private readonly geometry = new BufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly mesh: Mesh;
  /** Up in view space, for the shades by where a surface points. */
  private readonly up = new Vector3(0, Math.cos(ELEVATION), Math.sin(ELEVATION));
  /** The same mesh drawn white, for the baked silhouette, with the same tilt and turn. */
  private readonly silTilt = new Group();
  private readonly silSpinner = new Group();
  private readonly silMaterial = new MeshBasicMaterial({
    color: 0xffffff,
    depthTest: false,
    side: DoubleSide,
  });
  private readonly shadowTarget: WebGLRenderTarget;
  private readonly shadowQuad: Mesh;
  /** The wide field, for the halo and for Gravity. Made when first needed. */
  private wideTarget: WebGLRenderTarget | null = null;
  private star: StarPieces | null = null;
  private angle = 0;
  private float = 0;
  private floatAmount = 1;
  /** The turn each field was last baked at. */
  private bakedAngle = 0;
  private bakedWideAngle = 0;

  constructor(
    private readonly model: ModelMesh,
    private readonly env: ObjectEnv,
  ) {
    this.geometry.setAttribute('position', new BufferAttribute(model.positions, 3));
    this.geometry.setAttribute('normal', new BufferAttribute(model.normals, 3));
    this.geometry.setAttribute('tone', new BufferAttribute(model.tones, 1));
    this.geometry.setIndex(new BufferAttribute(model.indices, 1));
    this.material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uShade: { value: env.theme.shades },
        uHighlight: { value: env.theme.highlight },
        uUp: { value: this.up },
        uFxStrength: env.fx.strengthObject,
        uFxHue: env.fx.hueObject,
        uFxRainbow: env.fx.rainbowObject,
        uFxSoundHue: env.fx.soundHueObject,
        uStar: env.star.face,
      },
      side: DoubleSide,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.spinner.add(this.mesh);
    this.tilt.add(this.spinner);
    this.tilt.rotation.x = ELEVATION;
    this.spinner.rotation.y = REST_YAW;
    this.body.add(this.tilt);

    const silhouette = new Mesh(this.geometry, this.silMaterial);
    silhouette.frustumCulled = false;
    this.silSpinner.add(silhouette);
    this.silTilt.add(this.silSpinner);
    this.silTilt.rotation.x = ELEVATION;

    this.shadowTarget = env.shadow.makeTarget();
    this.shadowQuad = createShadowQuad(this.shadowTarget, SHADOW_OPACITY, env.star.halo);
    (this.shadowQuad.material as ShaderMaterial).depthTest = true;
    this.shadowQuad.position.z = SHADOW_Z;
    this.shadowQuad.renderOrder = 0;
    this.shadowOffset.add(this.shadowQuad);
    this.shadowOffset.position.set(SHADOW_OFFSET_X, SHADOW_OFFSET_Y, 0);

    this.root.add(this.shadowOffset, this.body);
    this.bakeShadow();
  }

  rebake(): void {
    this.bakeShadow();
    if (this.wideTarget) this.bakeWideField(this.wideTarget);
  }

  private bakeShadow(): void {
    this.silSpinner.rotation.y = REST_YAW + this.angle;
    this.env.shadow.bake(this.silTilt, this.shadowTarget);
    this.bakedAngle = this.angle;
  }

  private bakeWideField(target: WebGLRenderTarget): void {
    this.silSpinner.rotation.y = REST_YAW + this.angle;
    this.env.shadow.bakeWide(this.silTilt, target);
    this.bakedWideAngle = this.angle;
  }

  /**
   * Bakes what has moved, as the cube does: the shadow after `step` radians, the wide field at
   * every change while Gravity or the black hole reads it, else after `step` while the halo shows.
   */
  private bakeMoved(step: number): void {
    if (turnApart(this.angle, this.bakedAngle) > step) this.bakeShadow();
    const target = this.wideTarget;
    if (!target) return;
    const star = this.env.star;
    const bent = star.bend.value > 0 || star.mirror.value > 0;
    if (
      (bent && this.angle !== this.bakedWideAngle) ||
      (star.halo.value > 0 && turnApart(this.angle, this.bakedWideAngle) > step)
    ) {
      this.bakeWideField(target);
    }
  }

  private wide(): WebGLRenderTarget {
    if (!this.wideTarget) {
      this.wideTarget = this.env.shadow.makeWideTarget();
      this.bakeWideField(this.wideTarget);
    }
    return this.wideTarget;
  }

  setLiquid(fx: FinishFx | null): void {
    this.dropLiquid();
    this.mesh.material = fx ? createLiquidMaterial(fx, 'model', { up: this.up }) : this.material;
  }

  private dropLiquid(): void {
    const current = this.mesh.material as ShaderMaterial;
    if (current !== this.material) current.dispose();
  }

  setDust(on: boolean): DustSource | null {
    this.mesh.visible = !on;
    this.shadowQuad.visible = !on;
    if (!on) return null;
    const model = this.model;
    return {
      kind: 'model',
      sample: (count) => sampleModelDust(model, count),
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
      this.star = new StarPieces(this.body, star, this.wide());
    }
    this.star.sync();
  }

  gravityTexture(): Texture {
    const target = this.wide();
    if (this.angle !== this.bakedWideAngle) this.bakeWideField(target);
    return target.texture;
  }

  pose(out: ObjectPose): void {
    // The baked field already holds the turn.
    out.angle = 0;
    out.offsetY = this.body.position.y;
    out.lift = Math.cos(this.float) * this.floatAmount;
  }

  restPose(): void {
    this.angle = 0;
    this.float = 0;
    this.floatAmount = 1;
    this.spinner.rotation.y = REST_YAW;
    this.body.position.y = 0;
    this.bakeMoved(0);
  }

  update(dt: number, frame: ObjectFrame): void {
    const turning = frame.canSpin && dt > 0;
    if (turning) {
      this.angle = (this.angle + (dt * TAU * frame.spin) / SPIN_SECONDS) % TAU;
      this.spinner.rotation.y = REST_YAW + this.angle;
    }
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
  }

  dispose(): void {
    this.dropLiquid();
    this.geometry.dispose();
    this.material.dispose();
    this.silMaterial.dispose();
    this.shadowQuad.geometry.dispose();
    (this.shadowQuad.material as ShaderMaterial).dispose();
    this.shadowTarget.dispose();
    this.star?.dispose();
    this.wideTarget?.dispose();
    this.root.clear();
  }
}
