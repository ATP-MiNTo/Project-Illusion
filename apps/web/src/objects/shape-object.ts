import { Group, Mesh } from 'three';
import type { BufferGeometry, ShaderMaterial, WebGLRenderTarget } from 'three';
import type { Shape } from '@pi/geometry';
import { createShadowQuad } from './shadow.ts';
import { buildShapeGeometry, createShapeMaterial, createSilhouette } from './shape-mesh.ts';
import type { ShapeMaterial } from './shape-mesh.ts';
import type { ObjectEnv, ObjectFrame, ObjectInstance } from './types.ts';

export type FloatMode = 'none' | 'bob' | 'tilt';

export interface ShapeObjectOptions {
  readonly float: FloatMode;
  /** Seconds for one full spin at 1x. Used when the shape spins. */
  readonly spinSeconds: number;
  /** Seconds for one trip of the travelling light. */
  readonly glowSeconds: number;
}

const TAU = Math.PI * 2;
const BOB_SECONDS = 9;
const BOB_AMPLITUDE = 0.035;
const TILT_AMPLITUDE = 0.045;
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
  private angle = 0;
  private float = 0;

  constructor(
    private readonly shape: Shape,
    private readonly env: ObjectEnv,
    private readonly options: ShapeObjectOptions,
  ) {
    this.geometry = buildShapeGeometry(shape);
    this.shapeMaterial = createShapeMaterial(env.theme, shape.hasPath);
    this.mesh = new Mesh(this.geometry, this.shapeMaterial.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.body.add(this.mesh);

    this.silhouette = createSilhouette(this.geometry);
    this.shadowTarget = env.shadow.makeTarget();
    this.shadowQuad = createShadowQuad(this.shadowTarget, SHADOW_OPACITY);
    this.shadowQuad.renderOrder = 0;
    this.shadowPivot.add(this.shadowQuad);
    this.shadowOffset.add(this.shadowPivot);
    this.shadowOffset.position.set(SHADOW_OFFSET_X, SHADOW_OFFSET_Y, 0);

    this.root.add(this.shadowOffset, this.body);
    this.rebake();
  }

  rebake(): void {
    this.env.shadow.bake(this.silhouette, this.shadowTarget);
  }

  update(dt: number, frame: ObjectFrame): void {
    const { shape, options } = this;
    if (shape.spins) {
      this.angle = (this.angle - (dt * TAU * frame.spin) / options.spinSeconds) % TAU;
      this.body.rotation.z = this.angle;
      this.shadowPivot.rotation.z = this.angle;
    }
    if (options.float !== 'none') {
      this.float = (this.float + (dt * TAU) / BOB_SECONDS) % TAU;
      const s = Math.sin(this.float);
      if (options.float === 'bob') {
        this.body.position.y = s * BOB_AMPLITUDE;
      } else {
        this.body.rotation.z = s * TILT_AMPLITUDE;
        this.shadowPivot.rotation.z = s * TILT_AMPLITUDE;
      }
    }
    if (shape.hasPath) {
      const head = this.shapeMaterial.head;
      head.value = (head.value + dt / options.glowSeconds) % 1;
    }
  }

  dispose(): void {
    this.geometry.dispose();
    (this.mesh.material as ShaderMaterial).dispose();
    (this.silhouette.material as ShaderMaterial).dispose();
    this.shadowQuad.geometry.dispose();
    (this.shadowQuad.material as ShaderMaterial).dispose();
    this.shadowTarget.dispose();
    this.root.clear();
  }
}
