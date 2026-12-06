import {
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  LinearFilter,
} from 'three';
import type { Object3D, Texture, WebGLRenderer } from 'three';

const SIZE = 256;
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

/** Bakes a soft shadow texture from a silhouette: draw, then blur in two passes. */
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

  constructor(private readonly renderer: WebGLRenderer) {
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
    this.temp = this.makeTarget();
  }

  makeTarget(): WebGLRenderTarget {
    return new WebGLRenderTarget(SIZE, SIZE, {
      depthBuffer: false,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
    });
  }

  /** Draws `silhouette` into `out` and blurs it. `out` belongs to the caller. */
  bake(silhouette: Object3D, out: WebGLRenderTarget): void {
    const r = this.renderer;
    this.silhouetteScene.add(silhouette);
    r.setRenderTarget(this.temp);
    r.setClearColor(0x000000, 1);
    r.clear();
    r.render(this.silhouetteScene, this.camera);
    this.silhouetteScene.remove(silhouette);

    const step = 1.6 / SIZE;
    this.pass(this.temp.texture, out, step, 0);
    this.pass(out.texture, this.temp, 0, step);
    this.pass(this.temp.texture, out, step * 0.6, 0);
    r.setRenderTarget(null);
  }

  private pass(src: Texture, dst: WebGLRenderTarget, sx: number, sy: number): void {
    this.texUniform.value = src;
    this.stepUniform.value.set(sx, sy);
    this.renderer.setRenderTarget(dst);
    this.renderer.render(this.blurScene, this.blurCamera);
  }

  dispose(): void {
    this.temp.dispose();
    this.blurMaterial.dispose();
    this.blurQuad.geometry.dispose();
  }
}

const SHADOW_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D uTex;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  float a = texture2D(uTex, vUv).r * uOpacity;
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

/** A quad that shows a baked shadow. */
export function createShadowQuad(target: WebGLRenderTarget, opacity: number): Mesh {
  const mesh = new Mesh(
    new PlaneGeometry(SHADOW_EXTENT * 2, SHADOW_EXTENT * 2),
    new ShaderMaterial({
      vertexShader: SHADOW_VERTEX,
      fragmentShader: SHADOW_FRAGMENT,
      uniforms: { uTex: { value: target.texture }, uOpacity: { value: opacity } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    }),
  );
  mesh.frustumCulled = false;
  return mesh;
}
