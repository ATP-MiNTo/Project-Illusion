import {
  BufferAttribute,
  BufferGeometry,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  WebGLRenderTarget,
} from 'three';
import type { Texture, Vector4, WebGLRenderer } from 'three';
import type { GravityField } from '../../viewport/gravity.ts';
import { GRAVITY_GLSL } from '../gravity-glsl.ts';

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** Half size, with a threshold on the first step: only the bright parts glow. */
const DOWN = /* glsl */ `
precision highp float;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
vec3 tap(vec2 o) { return texture2D(uTex, vUv + o * uTexel).rgb; }
void main() {
  vec3 c = tap(vec2(0.0)) * 0.5
    + (tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0))) * 0.125;
  if (uThreshold > 0.0) {
    float l = max(c.r, max(c.g, c.b));
    c *= max(l - uThreshold, 0.0) / max(l, 1e-4);
    c = min(c, vec3(8.0));
  }
  gl_FragColor = vec4(c, 1.0);
}
`;

const UP = /* glsl */ `
precision highp float;
uniform sampler2D uTex;
uniform sampler2D uBase;
uniform vec2 uTexel;
varying vec2 vUv;
vec3 tap(float x, float y) { return texture2D(uTex, vUv + vec2(x, y) * uTexel).rgb; }
void main() {
  vec3 c = tap(0.0, 0.0) * 4.0
    + (tap(-1.0, 0.0) + tap(1.0, 0.0) + tap(0.0, -1.0) + tap(0.0, 1.0)) * 2.0
    + tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0);
  gl_FragColor = vec4(texture2D(uBase, vUv).rgb + c / 16.0, 1.0);
}
`;

const LEVELS = 5;

export const FILM_GLSL = /* glsl */ `
vec3 film(vec3 x) {
  return clamp((x * (2.51 * x + 0.02)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
`;

/** Scene plus glow, vignette, filmic curve, gamma and a fixed dither. Gravity bends the read. */
const COMPOSITE = /* glsl */ `
precision highp float;
uniform sampler2D uTex;
uniform sampler2D uGlow;
uniform float uBloom;
uniform float uExposure;
uniform vec2 uRes;
// A disc the glow is kept out of: centre, radius in shorter sides, amount (0: none).
uniform vec4 uMask;
${GRAVITY_GLSL}
${FILM_GLSL}
void main() {
  vec2 uv = bendFrag(gl_FragCoord.xy) / uRes;
  float keep = 1.0;
  if (uMask.w > 0.0) {
    float d = length(uv * uRes - uMask.xy * uRes) / min(uRes.x, uRes.y);
    keep = 1.0 - uMask.w * (1.0 - smoothstep(uMask.z * 0.86, uMask.z * 1.03, d));
  }
  vec3 c = texture2D(uTex, uv).rgb + texture2D(uGlow, uv).rgb * (uBloom * keep);
  vec2 q = gl_FragCoord.xy / uRes - 0.5;
  c *= uExposure * (1.0 - smoothstep(0.18, 0.62, dot(q, q)) * 0.75);
  c = pow(film(c), vec3(1.0 / 2.2));
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  c += (n - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;

/** The last pass of a self drawn picture. ScenePost writes the uniforms of `PostUniforms`. */
export type Composite = (uniforms: PostUniforms) => ShaderMaterial;

export interface PostUniforms {
  readonly uTex: { value: Texture | null };
  readonly uGlow: { value: Texture | null };
  readonly uBloom: { value: number };
  readonly uExposure: { value: number };
  readonly uRes: { value: Vector2 };
}

/** An enchanted scene's composite: an opaque picture with a vignette, which Gravity bends. */
export function sceneComposite(gravity: GravityField, mask: { value: Vector4 }): Composite {
  return (uniforms) =>
    new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: COMPOSITE,
      uniforms: {
        ...uniforms,
        uGravTex: gravity.texture,
        uGravA: gravity.area,
        uGravRot: gravity.rotation,
        uMask: mask,
      },
      depthTest: false,
      depthWrite: false,
    });
}

interface Targets {
  readonly scene: WebGLRenderTarget;
  readonly downs: readonly WebGLRenderTarget[];
  readonly ups: readonly WebGLRenderTarget[];
}

/**
 * The HDR target an enchanted scene draws into, its glow (a small mip chain from half size) and the one
 * composite onto the output. The targets are made on the first use after `release`, so a scene that
 * is not being drawn holds no target memory.
 */
export class ScenePost {
  private targets: Targets | null = null;
  private width = 0;
  private height = 0;
  private samples = 0;
  private readonly geometry = new BufferGeometry();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quadScene = new Scene();
  private readonly down: ShaderMaterial;
  private readonly up: ShaderMaterial;
  private readonly composite: ShaderMaterial;
  private readonly quad: Mesh;
  private readonly downUniforms = {
    uTex: { value: null as Texture | null },
    uTexel: { value: new Vector2() },
    uThreshold: { value: 0 },
  };
  private readonly upUniforms = {
    uTex: { value: null as Texture | null },
    uBase: { value: null as Texture | null },
    uTexel: { value: new Vector2() },
  };
  private readonly outUniforms = {
    uTex: { value: null as Texture | null },
    uGlow: { value: null as Texture | null },
    uBloom: { value: 0.5 },
    uExposure: { value: 1 },
    uRes: { value: new Vector2(1, 1) },
  };

  /** `depth`: whether the scene hides things behind each other. */
  constructor(
    composite: Composite,
    private readonly depth: boolean,
  ) {
    this.geometry.setAttribute(
      'position',
      new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );
    const material = (fragmentShader: string, uniforms: ShaderMaterial['uniforms']) =>
      new ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader,
        uniforms,
        depthTest: false,
        depthWrite: false,
      });
    this.down = material(DOWN, this.downUniforms);
    this.up = material(UP, this.upUniforms);
    this.composite = composite(this.outUniforms);
    this.quad = new Mesh(this.geometry, this.down);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  /** The scene target of the given size and sample count, made or remade only when they change. */
  target(
    renderer: WebGLRenderer,
    width: number,
    height: number,
    samples: number,
  ): WebGLRenderTarget {
    if (
      this.targets &&
      width === this.width &&
      height === this.height &&
      samples === this.samples
    ) {
      return this.targets.scene;
    }
    this.release();
    this.width = width;
    this.height = height;
    this.samples = samples;
    const type = renderer.extensions.has('EXT_color_buffer_float')
      ? HalfFloatType
      : UnsignedByteType;
    const make = (w: number, h: number, multi = 0, depth = false): WebGLRenderTarget =>
      new WebGLRenderTarget(w, h, {
        type,
        magFilter: LinearFilter,
        minFilter: LinearFilter,
        depthBuffer: depth,
        samples: multi,
      });
    const downs: WebGLRenderTarget[] = [];
    const ups: WebGLRenderTarget[] = [];
    let w = width;
    let h = height;
    for (let i = 0; i < LEVELS; i += 1) {
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
      downs.push(make(w, h));
      if (i < LEVELS - 1) ups.push(make(w, h));
    }
    this.targets = { scene: make(width, height, samples, this.depth), downs, ups };
    return this.targets.scene;
  }

  /** Glow and composite of what is in the scene target, onto `to` of `outWidth` x `outHeight`. */
  finish(
    renderer: WebGLRenderer,
    to: WebGLRenderTarget | null,
    outWidth: number,
    outHeight: number,
    bloom: number,
    exposure: number,
  ): void {
    const t = this.targets;
    if (!t) return;
    let from = t.scene;
    for (let i = 0; i < LEVELS; i += 1) {
      const next = t.downs[i] as WebGLRenderTarget;
      this.downUniforms.uTex.value = from.texture;
      this.downUniforms.uThreshold.value = i === 0 ? 0.55 : 0;
      this.downUniforms.uTexel.value.set(1 / from.width, 1 / from.height);
      this.pass(renderer, this.down, next);
      from = next;
    }
    for (let i = LEVELS - 2; i >= 0; i -= 1) {
      const next = t.ups[i] as WebGLRenderTarget;
      this.upUniforms.uTex.value = from.texture;
      this.upUniforms.uBase.value = (t.downs[i] as WebGLRenderTarget).texture;
      this.upUniforms.uTexel.value.set(1 / from.width, 1 / from.height);
      this.pass(renderer, this.up, next);
      from = next;
    }
    this.outUniforms.uTex.value = t.scene.texture;
    this.outUniforms.uGlow.value = from.texture;
    this.outUniforms.uBloom.value = bloom / LEVELS;
    this.outUniforms.uExposure.value = exposure;
    this.outUniforms.uRes.value.set(outWidth, outHeight);
    this.pass(renderer, this.composite, to);
  }

  private pass(
    renderer: WebGLRenderer,
    material: ShaderMaterial,
    to: WebGLRenderTarget | null,
  ): void {
    this.quad.material = material;
    renderer.setRenderTarget(to);
    renderer.render(this.quadScene, this.camera);
  }

  compile(renderer: WebGLRenderer): void {
    for (const material of [this.down, this.up, this.composite]) {
      this.quad.material = material;
      renderer.compile(this.quadScene, this.camera);
    }
  }

  /** Frees the targets. */
  release(): void {
    const t = this.targets;
    if (!t) return;
    this.targets = null;
    t.scene.dispose();
    for (const d of t.downs) d.dispose();
    for (const u of t.ups) u.dispose();
  }

  dispose(): void {
    this.release();
    this.down.dispose();
    this.up.dispose();
    this.composite.dispose();
    this.geometry.dispose();
  }
}
