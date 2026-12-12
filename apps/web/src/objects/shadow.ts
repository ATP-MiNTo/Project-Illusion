import {
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  LinearFilter,
  HalfFloatType,
  UnsignedByteType,
} from 'three';
import type { Object3D, Texture, WebGLRenderer } from 'three';

/** The blur reaches the same distance in object units at any texture size: steps are in UV. */
const FINE_STEP = 1.6 / 256;
const COARSE_STEP = 4 / 256;
/** The shadow texture covers this many object units each side of the centre. */
export const SHADOW_EXTENT = 1.4;

const BLUR_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BLUR_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D uTex;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  float sum = 0.0;
  float total = 0.0;
  for (int i = -8; i <= 8; i++) {
    float w = exp(-float(i * i) / 32.0);
    sum += texture2D(uTex, vUv + uStep * float(i)).r * w;
    total += w;
  }
  gl_FragColor = vec4(vec3(sum / total), 1.0);
}
`;

/** Bakes a soft shadow texture from a silhouette: draw it antialiased, then blur. */
export class ShadowBaker {
  private readonly camera = new OrthographicCamera(
    -SHADOW_EXTENT,
    SHADOW_EXTENT,
    SHADOW_EXTENT,
    -SHADOW_EXTENT,
    -10,
    10,
  );
  private readonly silhouetteScene = new Scene();
  private readonly blurScene = new Scene();
  private readonly blurCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly blurMaterial: ShaderMaterial;
  private readonly texUniform: { value: Texture | null } = { value: null };
  private readonly stepUniform: { value: Vector2 } = { value: new Vector2() };
  private readonly blurQuad: Mesh;
  private readonly temp: WebGLRenderTarget;
  /** The wide blur works in half floats where it can, so its slope has no 8-bit steps. */
  private readonly wideTemp: WebGLRenderTarget;
  /** The silhouette is drawn here antialiased at twice the size, so an edge moves by sub-texels. */
  private readonly silhouetteTarget: WebGLRenderTarget;
  private readonly precise: boolean;

  /** `size` is the side of the textures in texels: 256, or 512 at Ultra. */
  constructor(
    private readonly renderer: WebGLRenderer,
    readonly size = 256,
  ) {
    this.blurMaterial = new ShaderMaterial({
      vertexShader: BLUR_VERTEX,
      fragmentShader: BLUR_FRAGMENT,
      uniforms: { uTex: this.texUniform, uStep: this.stepUniform },
      depthTest: false,
      depthWrite: false,
    });
    this.blurQuad = new Mesh(new PlaneGeometry(2, 2), this.blurMaterial);
    this.blurQuad.frustumCulled = false;
    this.blurScene.add(this.blurQuad);
    const ext = renderer.extensions;
    this.precise = ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float');
    this.temp = this.makeTarget();
    this.wideTemp = this.makeWideTarget();
    this.silhouetteTarget = new WebGLRenderTarget(size * 2, size * 2, {
      depthBuffer: false,
      samples: Math.min(4, renderer.capabilities.maxSamples),
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      type: UnsignedByteType,
    });
  }

  makeTarget(): WebGLRenderTarget {
    return new WebGLRenderTarget(this.size, this.size, {
      depthBuffer: false,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
    });
  }

  /** A target for `bakeWide`: half floats when the graphics card can draw to them. */
  makeWideTarget(): WebGLRenderTarget {
    return new WebGLRenderTarget(this.size, this.size, {
      depthBuffer: false,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      type: this.precise ? HalfFloatType : UnsignedByteType,
    });
  }

  /** Draws `silhouette` into `out` and blurs it. `out` belongs to the caller. */
  bake(silhouette: Object3D, out: WebGLRenderTarget): void {
    const r = this.renderer;
    this.drawSilhouette(silhouette);

    const step = FINE_STEP;
    this.pass(this.silhouetteTarget.texture, out, step, 0);
    this.pass(out.texture, this.temp, 0, step);
    this.pass(this.temp.texture, out, step * 0.6, 0);
    r.setRenderTarget(null);
  }

  /**
   * Draws `silhouette` into `out` with a much wider blur, for the white dwarf halo and for the
   * gravity field. The blur has a spread of about 0.2 object units, so the field reaches about
   * half a radius beyond the outline. The taps spread out pass by pass, so the result stays
   * smooth. `out` must come from `makeWideTarget` and belongs to the caller.
   */
  bakeWide(silhouette: Object3D, out: WebGLRenderTarget): void {
    const r = this.renderer;
    const temp = this.wideTemp;
    this.drawSilhouette(silhouette);

    const fine = FINE_STEP;
    const coarse = COARSE_STEP;
    this.pass(this.silhouetteTarget.texture, out, fine, 0);
    this.pass(out.texture, temp, 0, fine);
    this.pass(temp.texture, out, coarse, 0);
    this.pass(out.texture, temp, 0, coarse);
    this.pass(temp.texture, out, coarse * 0.5, 0);
    r.setRenderTarget(null);
  }

  /** Draws the white silhouette into the antialiased target; the blur chain starts from it. */
  private drawSilhouette(silhouette: Object3D): void {
    const r = this.renderer;
    this.silhouetteScene.add(silhouette);
    r.setRenderTarget(this.silhouetteTarget);
    r.setClearColor(0x000000, 1);
    r.clear();
    r.render(this.silhouetteScene, this.camera);
    this.silhouetteScene.remove(silhouette);
  }

  private pass(src: Texture, dst: WebGLRenderTarget, sx: number, sy: number): void {
    this.texUniform.value = src;
    this.stepUniform.value.set(sx, sy);
    this.renderer.setRenderTarget(dst);
    this.renderer.render(this.blurScene, this.blurCamera);
  }

  dispose(): void {
    this.temp.dispose();
    this.wideTemp.dispose();
    this.silhouetteTarget.dispose();
    this.blurMaterial.dispose();
    this.blurQuad.geometry.dispose();
  }
}

const SHADOW_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D uTex;
uniform float uOpacity;
uniform float uFade;
varying vec2 vUv;
void main() {
  float a = texture2D(uTex, vUv).r * uOpacity * (1.0 - uFade);
  gl_FragColor = vec4(0.0, 0.0, 0.0, a);
}
`;

const SHADOW_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** Never fades the shadow: the default for `createShadowQuad`. */
const NO_FADE: { value: number } = { value: 0 };

/**
 * A quad that shows a baked shadow. `fade` (0..1, shared by reference, never written here) takes
 * the shadow away as it rises: pass the white dwarf `halo`, since a star casts no dark shadow.
 */
export function createShadowQuad(
  target: WebGLRenderTarget,
  opacity: number,
  fade: { value: number } = NO_FADE,
): Mesh {
  const mesh = new Mesh(
    new PlaneGeometry(SHADOW_EXTENT * 2, SHADOW_EXTENT * 2),
    new ShaderMaterial({
      vertexShader: SHADOW_VERTEX,
      fragmentShader: SHADOW_FRAGMENT,
      uniforms: { uTex: { value: target.texture }, uOpacity: { value: opacity }, uFade: fade },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    }),
  );
  mesh.frustumCulled = false;
  return mesh;
}
