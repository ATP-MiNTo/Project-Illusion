import { Group, Mesh } from 'three';
import type { BufferGeometry, Matrix4, ShaderMaterial, Texture, WebGLRenderTarget } from 'three';
import { flatDustShape, sampleDust } from '@pi/geometry';
import type { Shape } from '@pi/geometry';
import type { DustSource } from './finish/dust-layer.ts';
import type { FinishFx } from './finish/finish-fx.ts';
import { createLiquidMaterial } from './finish/liquid.ts';
import { createShadowQuad } from './shadow.ts';
import type { StarFx } from './star-fx.ts';
import { StarPieces } from './star-pieces.ts';
import { buildShapeGeometry, createShapeMaterial, createSilhouette } from './shape-mesh.ts';
import type { ShapeMaterial } from './shape-mesh.ts';
import type { ObjectEnv, ObjectFrame, ObjectInstance, ObjectPose } from './types.ts';

export interface ShapeObjectOptions {
  /** Seconds for one full spin at 1x. Used when the shape spins. */
  readonly spinSeconds: number;
  /** Seconds for one trip of the travelling light. */
  readonly glowSeconds: number;
}

const TAU = Math.PI * 2;
const BOB_SECONDS = 9;
const BOB_AMPLITUDE = 0.035;
/** How fast the bob eases away when Floating goes off, and back when it comes on, per second. */
const FLOAT_EASE = 8;
const SHADOW_OFFSET_X = 0.07;
const SHADOW_OFFSET_Y = -0.1;
const SHADOW_OPACITY = 0.5;

/** An impossible shape from `packages/geometry`, drawn as one flat-shaded mesh with a shadow. */
export class ShapeObject implements ObjectInstance {
  readonly root = new Group();
  private readonly body = new Group();
  private readonly shadowOffset = new Group();
  private readonly shadowPivot = new Group();
  private readonly geometry: BufferGeometry;
  private readonly shapeMaterial: ShapeMaterial;
  private readonly mesh: Mesh;
  private readonly silhouette: Mesh;
  private readonly shadowTarget: WebGLRenderTarget;
  private readonly shadowQuad: Mesh;
  /** The wide blur of the silhouette, for the halo and for Gravity. Baked when first needed. */
  private wideTarget: WebGLRenderTarget | null = null;
  private star: StarPieces | null = null;
  private angle = 0;
  private float = 0;
  /** 1 while the bob runs, eased to 0 when Floating goes off. */
  private floatAmount = 1;

  constructor(
    private readonly shape: Shape,
    private readonly env: ObjectEnv,
    private readonly options: ShapeObjectOptions,
  ) {
    this.geometry = buildShapeGeometry(shape);
    this.shapeMaterial = createShapeMaterial(env, shape.hasPath);
    this.mesh = new Mesh(this.geometry, this.shapeMaterial.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.body.add(this.mesh);

    this.silhouette = createSilhouette(this.geometry);
    this.shadowTarget = env.shadow.makeTarget();
    this.shadowQuad = createShadowQuad(this.shadowTarget, SHADOW_OPACITY, env.star.halo);
    this.shadowQuad.renderOrder = 0;
    this.shadowPivot.add(this.shadowQuad);
    this.shadowOffset.add(this.shadowPivot);
    this.shadowOffset.position.set(SHADOW_OFFSET_X, SHADOW_OFFSET_Y, 0);

    this.root.add(this.shadowOffset, this.body);
    this.rebake();
  }

  rebake(): void {
    this.env.shadow.bake(this.silhouette, this.shadowTarget);
    if (this.wideTarget) this.env.shadow.bakeWide(this.silhouette, this.wideTarget);
  }

  /** The wide blur, baked once from the silhouette the first time it is needed. */
  private wide(): WebGLRenderTarget {
    if (!this.wideTarget) {
      this.wideTarget = this.env.shadow.makeWideTarget();
      this.env.shadow.bakeWide(this.silhouette, this.wideTarget);
    }
    return this.wideTarget;
  }

  setLiquid(fx: FinishFx | null): void {
    const current = this.mesh.material as ShaderMaterial;
    if (current !== this.shapeMaterial.material) current.dispose();
    this.mesh.material = fx
      ? createLiquidMaterial(fx, 'flat', { shape: this.shape })
      : this.shapeMaterial.material;
  }

  setDust(on: boolean): DustSource | null {
    this.mesh.visible = !on;
    this.shadowQuad.visible = !on;
    if (!on) return null;
    const source = flatDustShape(this.shape);
    return { kind: 'flat', sample: (count) => sampleDust(source, count) };
  }

  dustPose(out: Matrix4): void {
    this.body.updateMatrix();
    out.copy(this.body.matrix);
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
    out.angle = this.angle;
    out.offsetY = this.body.position.y;
    out.lift = Math.cos(this.float) * this.floatAmount;
  }

  restPose(): void {
    this.angle = 0;
    this.float = 0;
    this.floatAmount = 1;
    this.body.rotation.z = 0;
    this.shadowPivot.rotation.z = 0;
    this.body.position.y = 0;
    if (this.shape.hasPath) this.shapeMaterial.head.value = 0;
  }

  update(dt: number, frame: ObjectFrame): void {
    const { shape, options } = this;
    // The shape keeps its angle when it stops turning: it does not jump back.
    if (frame.canSpin) {
      this.angle = (this.angle - (dt * TAU * frame.spin) / options.spinSeconds) % TAU;
      this.body.rotation.z = this.angle;
      this.shadowPivot.rotation.z = this.angle;
    }
    // The bob eases in and out with Floating, and its phase carries on where it was.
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
    if (shape.hasPath) {
      const head = this.shapeMaterial.head;
      head.value = (head.value + dt / options.glowSeconds) % 1;
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.setLiquid(null);
    this.shapeMaterial.material.dispose();
    (this.silhouette.material as ShaderMaterial).dispose();
    this.shadowQuad.geometry.dispose();
    (this.shadowQuad.material as ShaderMaterial).dispose();
    this.shadowTarget.dispose();
    this.star?.dispose();
    this.wideTarget?.dispose();
    this.root.clear();
  }
}
