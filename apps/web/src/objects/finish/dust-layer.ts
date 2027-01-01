import {
  AddEquation,
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DoubleSide,
  FrontSide,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  Points,
  Scene,
  ShaderMaterial,
  Vector4,
} from 'three';
import type { Vector3, WebGLRenderer } from 'three';
import type { DustParticles } from '@pi/geometry';
import type { DustAmount } from '@pi/quality';
import { ScenePost } from '../../backgrounds/rich/post.ts';
import {
  DUST_COMPOSITE,
  DUST_COMPOSITE_VERTEX,
  DUST_FRAGMENT,
  DUST_VERTEX,
} from './dust-shaders.ts';
import type { FinishFx } from './finish-fx.ts';

/** How an object hands itself to the dust. */
export interface DustSource {
  readonly kind: 'flat' | 'solid' | 'strip' | 'model';
  /** Scatters `count` particles; any first part is a thinner sample. */
  sample(count: number): DustParticles;
  /** The surface that hides particles behind it (solids and the strip), and a solid's up. */
  readonly occluder?: BufferGeometry;
  readonly up?: Vector3;
}

/** Half the side of the box the dust is drawn in, in object radii: the swirl and wisps fit. */
export const DUST_REACH = 1.9;
/** The target's side is made in steps of this many pixels, so a small change never reallocates. */
const STEP = 64;
/** A particle's size at the fixed amount, against the object's radius in pixels. */
const POINT_SHARE = 0.0068;
/** The light of one particle at the fixed amount. */
const LIGHT = 0.55;
const BLOOM = 0.8;
const EXPOSURE = 1;

function buildGeometry(source: DustSource, data: DustParticles): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(data.position, 3));
  g.setAttribute('aInfo', new BufferAttribute(data.info, 4));
  if (data.flow) g.setAttribute('aFlow', new BufferAttribute(data.flow, 3));
  if (data.normal) g.setAttribute('aNormal', new BufferAttribute(data.normal, 4, true));
  return g;
}

/**
 * The Stardust finish on screen: particles added up in an HDR target over a square round the
 * object, with their own glow, then laid over the picture. The particle buffers are made once, for
 * the most the level may ask for; the amount only moves the draw range and two uniforms.
 */
export class DustLayer {
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(
    -DUST_REACH,
    DUST_REACH,
    DUST_REACH,
    -DUST_REACH,
    -10,
    10,
  );
  private readonly geometry: BufferGeometry;
  private readonly material: ShaderMaterial;
  private readonly occluder: Mesh | null = null;
  private readonly post: ScenePost;
  private readonly pose = { value: new Matrix4() };
  private readonly rect = { value: new Vector4() };
  private readonly size = { value: 1 };
  private readonly light = { value: LIGHT };
  private readonly sense = { value: 1 };
  private amount: DustAmount;
  private side = 0;
  private radius = 1;

  constructor(source: DustSource, fx: FinishFx, amount: DustAmount) {
    this.amount = amount;
    this.geometry = buildGeometry(source, source.sample(amount.capacity));
    this.geometry.setDrawRange(0, amount.count);
    this.material = new ShaderMaterial({
      vertexShader: DUST_VERTEX,
      fragmentShader: DUST_FRAGMENT,
      defines: {
        flat: {},
        solid: { SOLID: '' },
        strip: { STRIP: '' },
        model: { SOLID: '', MODEL: '' },
      }[source.kind],
      uniforms: {
        ...fx.palette.uniforms,
        uPose: this.pose,
        uTime: fx.time,
        uPhase: fx.phase,
        uStar: fx.star,
        uSize: this.size,
        uLight: this.light,
        uSense: this.sense,
        ...(source.up ? { uUp: { value: source.up } } : {}),
      },
      blending: AdditiveBlending,
      transparent: true,
      depthTest: source.occluder !== undefined,
      depthWrite: false,
    });
    const points = new Points(this.geometry, this.material);
    points.frustumCulled = false;
    this.scene.add(points);
    if (source.occluder) {
      // The strip is one sheet, and a file may wind its faces inwards.
      const side = source.kind === 'solid' ? FrontSide : DoubleSide;
      this.occluder = new Mesh(source.occluder, new MeshBasicMaterial({ colorWrite: false, side }));
      this.occluder.frustumCulled = false;
      this.occluder.matrixAutoUpdate = false;
      this.scene.add(this.occluder);
    }
    this.post = new ScenePost(
      (uniforms) =>
        new ShaderMaterial({
          vertexShader: DUST_COMPOSITE_VERTEX,
          fragmentShader: DUST_COMPOSITE,
          uniforms: { ...uniforms, uRect: this.rect },
          blending: CustomBlending,
          blendEquation: AddEquation,
          blendSrc: OneFactor,
          blendDst: OneMinusSrcAlphaFactor,
          depthTest: false,
          depthWrite: false,
        }),
      source.occluder !== undefined,
    );
  }

  /** The level or the slider asks for another amount that the buffers already hold. */
  setAmount(amount: DustAmount): void {
    this.amount = amount;
    this.geometry.setDrawRange(0, amount.count);
  }

  get capacity(): number {
    return this.amount.capacity;
  }

  /**
   * Where the object is this frame: its centre as an offset from the window centre and its radius
   * (CSS pixels), the window's size, the pixel ratio, its pose and its turn's sense (1 or -1).
   */
  place(
    x: number,
    y: number,
    radius: number,
    width: number,
    height: number,
    pixelRatio: number,
    pose: Matrix4,
    sense: number,
  ): void {
    const rx = (radius * DUST_REACH * 2) / width;
    const ry = (radius * DUST_REACH * 2) / height;
    const cx = (x * 2) / width;
    const cy = (y * 2) / height;
    this.rect.value.set(cx - rx, cy - ry, cx + rx, cy + ry);
    this.radius = radius * pixelRatio;
    this.side = this.radius * DUST_REACH * 2;
    this.pose.value.copy(pose);
    this.occluder?.matrix.copy(pose);
    this.sense.value = sense;
  }

  compile(renderer: WebGLRenderer): void {
    renderer.compile(this.scene, this.camera);
    this.post.compile(renderer);
  }

  draw(renderer: WebGLRenderer): void {
    if (this.side < 1) return;
    const side = Math.min(renderer.capabilities.maxTextureSize, Math.ceil(this.side / STEP) * STEP);
    const target = this.post.target(renderer, side, side, 0);
    // Point size in target pixels: the target is a little larger than the box it covers.
    const scale = side / this.side;
    this.size.value = Math.max(this.radius * POINT_SHARE, 1.15) * this.amount.size * scale;
    this.light.value = LIGHT * this.amount.light;

    const alpha = renderer.getClearAlpha();
    renderer.setClearAlpha(1);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    renderer.setClearAlpha(alpha);
    this.post.finish(renderer, null, side, side, BLOOM, EXPOSURE);
  }

  /** Frees the targets; the next draw makes them again. */
  release(): void {
    this.post.release();
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    (this.occluder?.material as MeshBasicMaterial | undefined)?.dispose();
    this.post.dispose();
  }
}
