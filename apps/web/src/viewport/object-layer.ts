import {
  AddEquation,
  CustomBlending,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector4,
  WebGLRenderTarget,
} from 'three';
import type { IUniform, Object3D, Texture, WebGLRenderer } from 'three';

/** A rectangle of the drawing buffer in pixels, from the top left. The stage writes it each frame. */
export class PixelBox {
  x = 0;
  y = 0;
  w = 0;
  h = 0;
}

/** Targets are made in steps of this many pixels, so a small change of the box never reallocates. */
const ALLOC_STEP = 64;
/** Extra room given when the targets have to grow, so a size change does not reallocate each frame. */
const ALLOC_HEADROOM = 64;

/** Bloom strength with no sound, and the most the mid band adds on top of it. */
export const BLOOM_BASE = 0.6;
export const BLOOM_MID_GAIN = 0.5;
/** Seconds the strength takes to follow its target, up and down. Slow, so nothing flashes. */
export const BLOOM_EASE_S = 0.6;
/** Luma where the glow starts, and the width of the soft knee below it. */
const THRESHOLD = 0.6;
/** A finish shades in display values: only its creases and highlights glow. */
const FINISH_THRESHOLD = 0.78;
const FINISH_BASE = 0.75;
const KNEE = 0.25;
const LEVELS = 3;

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/**
 * The composite quad covers only the box: `uRect` is its corners in clip space (left, bottom,
 * right, top) and `uUv` the part of the layer textures it shows (u0, v0, u1, v1).
 */
const COMPOSITE_VERTEX = /* glsl */ `
uniform vec4 uRect;
uniform vec4 uUv;
varying vec2 vUv;
void main() {
  vec2 t = position.xy * 0.5 + 0.5;
  vUv = mix(uUv.xy, uUv.zw, t);
  gl_Position = vec4(mix(uRect.xy, uRect.zw, t), 0.0, 1.0);
}
`;

/** Soft-knee bright pass on the premultiplied colour of the object layer, to half size. */
const BRIGHT_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D uTex;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(uTex, vUv).rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float soft = clamp(l - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-5);
  float w = max(soft, l - uThreshold) / max(l, 1e-4);
  gl_FragColor = vec4(c * w, 1.0);
}
`;

/** One direction of a 9 tap gaussian, in 5 taps with linear filtering. */
const BLUR_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D uTex;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  vec3 sum = texture2D(uTex, vUv).rgb * 0.2270270270;
  sum += texture2D(uTex, vUv + uStep * 1.3846153846).rgb * 0.3162162162;
  sum += texture2D(uTex, vUv - uStep * 1.3846153846).rgb * 0.3162162162;
  sum += texture2D(uTex, vUv + uStep * 3.2307692308).rgb * 0.0702702703;
  sum += texture2D(uTex, vUv - uStep * 3.2307692308).rgb * 0.0702702703;
  gl_FragColor = vec4(sum, 1.0);
}
`;

/**
 * The object layer (premultiplied: colour already times coverage) over the canvas, plus the
 * glow. Blending is `ONE, ONE_MINUS_SRC_ALPHA`, so the result is `obj + bg * (1 - obj.a)`.
 * The dither is fixed per pixel and about half a step of 8 bit.
 */
const COMPOSITE_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D uObj;
uniform sampler2D uGlow0;
uniform sampler2D uGlow1;
uniform sampler2D uGlow2;
uniform float uBloom;
uniform float uDither;
varying vec2 vUv;
void main() {
  vec4 o = texture2D(uObj, vUv);
  vec3 glow = texture2D(uGlow0, vUv).rgb * 0.5 + texture2D(uGlow1, vUv).rgb * 0.35 +
    texture2D(uGlow2, vUv).rgb * 0.25;
  vec3 rgb = o.rgb + glow * uBloom;
  if (uDither > 0.5) {
    float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    rgb += (n - 0.5) / 255.0;
  }
  gl_FragColor = vec4(rgb, o.a);
}
`;

function makeTarget(w: number, h: number, half: boolean): WebGLRenderTarget {
  return new WebGLRenderTarget(w, h, {
    depthBuffer: false,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    type: half ? HalfFloatType : UnsignedByteType,
  });
}

/**
 * The multisampled path for the object (Max with 4 samples, Ultra with 8 and the glow): only the box round the object is drawn into a multisampled
 * RGBA8 target cleared to transparent, a soft glow is made from its bright parts, and one quad
 * over the box lays both on the canvas, where the background is already drawn. The glow never
 * touches the background. The targets are sized to the box (in steps of 64 px, with the box
 * counted in drawing pixels) and are only made again when the box outgrows them or falls under
 * half of them, so a frame allocates nothing. A 1000 x 1000 px box at 8 samples is about 64 MB
 * (RGBA8 plus 32 bit depth, 8 bytes a sample), not the whole screen.
 */
export class ObjectLayer {
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly geometry = new PlaneGeometry(2, 2);
  private readonly quad: Mesh;
  private readonly half: boolean;
  private readonly object: WebGLRenderTarget;
  private readonly rect: IUniform<Vector4> = { value: new Vector4(-1, -1, 1, 1) };
  private readonly uvRect: IUniform<Vector4> = { value: new Vector4(0, 0, 1, 1) };
  private fullW = 1;
  private fullH = 1;
  private allocW = 0;
  private allocH = 0;
  private bloom = true;
  private readonly bright: WebGLRenderTarget;
  private readonly temps: WebGLRenderTarget[] = [];
  private readonly blurs: WebGLRenderTarget[] = [];

  private readonly brightTex: IUniform<Texture | null> = { value: null };
  private readonly blurTex: IUniform<Texture | null> = { value: null };
  private readonly blurStep: IUniform<Vector2> = { value: new Vector2() };
  private readonly bloomUniform: IUniform<number> = { value: BLOOM_BASE };
  private readonly ditherUniform: IUniform<number> = { value: 0 };
  private readonly threshold: IUniform<number> = { value: THRESHOLD };
  private base = BLOOM_BASE;
  private readonly brightMaterial: ShaderMaterial;
  private readonly blurMaterial: ShaderMaterial;
  private readonly compositeMaterial: ShaderMaterial;

  private strength = BLOOM_BASE;
  private target = BLOOM_BASE;

  /** The sample count the layer really uses: the request clamped to the card's `maxSamples`. */
  readonly samples: number;

  /** The sample count a layer made for `samples` would use on this renderer. */
  static samplesFor(renderer: WebGLRenderer, samples: number): number {
    return Math.max(0, Math.min(samples, renderer.capabilities.maxSamples));
  }

  /**
   * `samples` is clamped to what the graphics card offers and is fixed for the life of the layer:
   * a level with another count makes a new layer. `bloom` can change at any time (`setBloom`).
   */
  constructor(
    private readonly renderer: WebGLRenderer,
    samples: number,
    width: number,
    height: number,
    bloom: boolean,
  ) {
    this.bloom = bloom;
    const ext = renderer.extensions;
    this.half = ext.has('EXT_color_buffer_float');
    // The object's colours are 0 to 1, so 8 bit is enough; only the glow targets may be half float.
    this.samples = ObjectLayer.samplesFor(renderer, samples);
    this.object = new WebGLRenderTarget(1, 1, {
      depthBuffer: true,
      samples: this.samples,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      type: UnsignedByteType,
    });
    this.bright = makeTarget(1, 1, this.half);
    for (let i = 0; i < LEVELS; i += 1) {
      this.temps.push(makeTarget(1, 1, this.half));
      this.blurs.push(makeTarget(1, 1, this.half));
    }

    this.brightMaterial = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: BRIGHT_FRAGMENT,
      uniforms: {
        uTex: this.brightTex,
        uThreshold: this.threshold,
        uKnee: { value: KNEE },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.blurMaterial = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: BLUR_FRAGMENT,
      uniforms: { uTex: this.blurTex, uStep: this.blurStep },
      depthTest: false,
      depthWrite: false,
    });
    this.compositeMaterial = new ShaderMaterial({
      vertexShader: COMPOSITE_VERTEX,
      fragmentShader: COMPOSITE_FRAGMENT,
      uniforms: {
        uRect: this.rect,
        uUv: this.uvRect,
        uObj: { value: this.object.texture },
        uGlow0: { value: this.blurs[0]?.texture ?? null },
        uGlow1: { value: this.blurs[1]?.texture ?? null },
        uGlow2: { value: this.blurs[2]?.texture ?? null },
        uBloom: this.bloomUniform,
        uDither: this.ditherUniform,
      },
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: OneFactor,
      blendDstAlpha: OneMinusSrcAlphaFactor,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new Mesh(this.geometry, this.brightMaterial);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.resize(width, height);
  }

  /** The drawing buffer size, in pixels. The targets follow the box, not this. */
  resize(width: number, height: number): void {
    this.fullW = Math.max(1, Math.floor(width));
    this.fullH = Math.max(1, Math.floor(height));
  }

  /** The glow tuned for a finish's shader (true) or for the plain shape. */
  setFinishGlow(on: boolean): void {
    this.threshold.value = on ? FINISH_THRESHOLD : THRESHOLD;
    this.base = on ? FINISH_BASE : BLOOM_BASE;
    this.strength = this.base;
    this.target = this.base;
    this.bloomUniform.value = this.bloom ? this.base : 0;
  }

  /** Glow on or off (a level without it skips the bright and blur passes). */
  setBloom(on: boolean): void {
    this.bloom = on;
  }

  /**
   * Makes the targets at least `w` x `h` (rounded up to 64) when the box outgrew them, or is
   * under half of them in either axis. Otherwise it does nothing, and never allocates.
   */
  private fit(w: number, h: number): void {
    const maxW = this.roundUp(this.fullW);
    const maxH = this.roundUp(this.fullH);
    const grow = w > this.allocW || h > this.allocH;
    const shrink = w * 2 < this.allocW || h * 2 < this.allocH;
    if (!grow && !shrink) return;
    const headroom = grow ? ALLOC_HEADROOM : 0;
    this.allocW = Math.min(maxW, this.roundUp(w + headroom));
    this.allocH = Math.min(maxH, this.roundUp(h + headroom));
    let tw = this.allocW;
    let th = this.allocH;
    this.object.setSize(tw, th);
    // Half size first, then each level halves again. The sizes are multiples of 64: they halve cleanly.
    tw = Math.max(1, Math.ceil(tw / 2));
    th = Math.max(1, Math.ceil(th / 2));
    this.bright.setSize(tw, th);
    for (let i = 0; i < LEVELS; i += 1) {
      if (i > 0) {
        tw = Math.max(1, Math.ceil(tw / 2));
        th = Math.max(1, Math.ceil(th / 2));
      }
      this.temps[i]?.setSize(tw, th);
      this.blurs[i]?.setSize(tw, th);
    }
  }

  private roundUp(n: number): number {
    return Math.max(ALLOC_STEP, Math.ceil(n / ALLOC_STEP) * ALLOC_STEP);
  }

  setDither(on: boolean): void {
    this.ditherUniform.value = on ? 1 : 0;
  }

  /** The strength the glow eases towards: the base plus the mid band (0 to 1, 0 when none). */
  setMid(mid: number): void {
    this.target = this.base + BLOOM_MID_GAIN * (mid < 0 ? 0 : mid > 1 ? 1 : mid);
  }

  /** Eases the strength by `dt` real seconds, time based, so rising and falling both take about 0.6 s. */
  step(dt: number): void {
    this.strength += (this.target - this.strength) * (1 - Math.exp(-dt / BLOOM_EASE_S));
    this.bloomUniform.value = this.bloom ? this.strength : 0;
  }

  /** True while the strength is still moving, so the loop keeps drawing. */
  get settling(): boolean {
    return this.bloom && Math.abs(this.target - this.strength) > 0.002;
  }

  /**
   * Draws `scene` for `box` only, makes the glow and lays both over what is on the canvas. The
   * camera looks through a window of the full frame that starts at the box's top left, so every
   * pixel lands where it would have if the scene were drawn straight to the canvas.
   */
  render(scene: Object3D, camera: OrthographicCamera, box: PixelBox): void {
    if (box.w < 1 || box.h < 1) return;
    this.fit(box.w, box.h);
    const r = this.renderer;
    camera.setViewOffset(this.fullW, this.fullH, box.x, box.y, this.allocW, this.allocH);
    r.setRenderTarget(this.object);
    r.setClearAlpha(0);
    r.clear();
    r.setClearAlpha(1);
    r.render(scene, camera);
    camera.clearViewOffset();

    if (this.bloom) {
      // Bright pass into the half size target, then a blur at each of 1/2, 1/4 and 1/8.
      this.brightTex.value = this.object.texture;
      this.pass(this.brightMaterial, this.bright);
      let source: Texture = this.bright.texture;
      for (let i = 0; i < LEVELS; i += 1) {
        const temp = this.temps[i];
        const blur = this.blurs[i];
        if (!temp || !blur) continue;
        this.blurTex.value = source;
        this.blurStep.value.set(1 / temp.width, 0);
        this.pass(this.blurMaterial, temp);
        this.blurTex.value = temp.texture;
        this.blurStep.value.set(0, 1 / temp.height);
        this.pass(this.blurMaterial, blur);
        source = blur.texture;
      }
    }

    // The quad covers the box: clip space has y up, the box is counted from the top. The box sits
    // at the top left of the targets, and texture v runs up from the bottom.
    const fw = this.fullW;
    const fh = this.fullH;
    this.rect.value.set(
      (box.x / fw) * 2 - 1,
      1 - ((box.y + box.h) / fh) * 2,
      ((box.x + box.w) / fw) * 2 - 1,
      1 - (box.y / fh) * 2,
    );
    this.uvRect.value.set(0, 1 - box.h / this.allocH, box.w / this.allocW, 1);
    this.pass(this.compositeMaterial, null);
  }

  private pass(material: ShaderMaterial, target: WebGLRenderTarget | null): void {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.object.dispose();
    this.bright.dispose();
    for (const t of this.temps) t.dispose();
    for (const t of this.blurs) t.dispose();
    this.brightMaterial.dispose();
    this.blurMaterial.dispose();
    this.compositeMaterial.dispose();
    this.geometry.dispose();
  }
}
