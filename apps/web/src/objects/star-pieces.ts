import {
  AddEquation,
  CustomBlending,
  OneFactor,
  SrcAlphaFactor,
  ZeroFactor,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';
import type { Object3D, WebGLRenderTarget } from 'three';
import { SHADOW_EXTENT } from './shadow.ts';
import type { StarFx } from './star-fx.ts';

/** Behind the object in its own units, so the strip of the Mobius object hides them. */
const BEHIND = -1.2;
const HALO_ORDER = -2;

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/**
 * What the halo reads. The mask is the blurred silhouette baked once from the object, or,
 * for an object with no fixed outline (the Mobius strip), a soft disc.
 */
const COMMON = /* glsl */ `
precision highp float;
varying vec2 vUv;
#ifdef MASK_TEX
uniform sampler2D uMask;
#endif
float maskAt(vec2 uv) {
#ifdef MASK_TEX
  return texture2D(uMask, uv).r;
#else
  float r = length(uv - 0.5) * ${(SHADOW_EXTENT * 2).toFixed(1)};
  return 1.0 - smoothstep(0.3, 0.95, r);
#endif
}
// Fades the quad out before its edge, so no edge ever shows.
float edgeFade(vec2 uv) {
  vec2 e = abs(uv - 0.5) * 2.0;
  return 1.0 - smoothstep(0.7, 1.0, max(e.x, e.y));
}
`;

/**
 * A soft bluish-white halo from the mask. The soft disc has no outline to hug, so its peak is
 * lower than the baked mask's, which keeps it as dim as the cube's glow.
 */
const HALO_FRAGMENT = /* glsl */ `
${COMMON}
uniform float uHalo;
void main() {
  float m = clamp(maskAt(vUv), 0.0, 1.0);
  float a = pow(m, 1.5) * HALO_PEAK * uHalo * edgeFade(vUv);
  gl_FragColor = vec4(vec3(0.72, 0.85, 1.0), a);
}
`;

/**
 * The white dwarf halo that sits with one object: one quad behind it, drawn additively. It goes
 * with the object it is added to, so it turns and bobs with it.
 */
export class StarPieces {
  private readonly geometry = new PlaneGeometry(SHADOW_EXTENT * 2, SHADOW_EXTENT * 2);
  private readonly halo: Mesh;
  private readonly haloMaterial: ShaderMaterial;

  /** `mask` is the baked blurred silhouette, or null for the soft disc. */
  constructor(
    parent: Object3D,
    private readonly star: StarFx,
    mask: WebGLRenderTarget | null,
  ) {
    this.haloMaterial = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: HALO_FRAGMENT,
      defines: mask ? { MASK_TEX: '1', HALO_PEAK: '0.6' } : { HALO_PEAK: '0.3' },
      uniforms: mask ? { uMask: { value: mask.texture }, uHalo: star.halo } : { uHalo: star.halo },
      transparent: true,
      // Adds the light to the colour and leaves the alpha alone (the same as additive blending
      // on the canvas, which has no alpha), so the Ultra object layer can be laid over the
      // background without this halo darkening it.
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: SrcAlphaFactor,
      blendDst: OneFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneFactor,
      // Tested against depth, so the Mobius strip stands in front of it. Never written.
      depthTest: true,
      depthWrite: false,
    });
    this.halo = new Mesh(this.geometry, this.haloMaterial);
    this.halo.frustumCulled = false;
    this.halo.renderOrder = HALO_ORDER;
    this.halo.position.z = BEHIND;
    this.halo.visible = false;
    parent.add(this.halo);
  }

  /** Draws only what shows. Nothing is drawn while the halo is faded out. */
  sync(): void {
    this.halo.visible = this.star.halo.value > 0.002;
  }

  dispose(): void {
    this.halo.removeFromParent();
    this.geometry.dispose();
    this.haloMaterial.dispose();
  }
}
