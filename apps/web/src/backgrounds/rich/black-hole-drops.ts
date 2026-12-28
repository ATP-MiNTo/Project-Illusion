/**
 * "Water falls upward": drops of light that lift off the water and fade into the foot of the ring,
 * and the soft embers that circle it at Ultra. Points with all motion in the vertex shader, a pure
 * function of the time, with a whole number of lives in a loop.
 */
import { AdditiveBlending, BufferAttribute, BufferGeometry, Points, ShaderMaterial } from 'three';
import type { IUniform } from 'three';
import { PERIOD, RADIUS, WATERLINE } from './black-hole-glsl.ts';
import { PALETTE_GLSL } from './palette.ts';

/** Drops by level. */
export const DROP_COUNT = { high: 47, max: 120, ultra: 280 } as const;
const EMBERS = 42;
const MOST = DROP_COUNT.ultra;

const VERTEX = /* glsl */ `
precision highp float;
#define TAU 6.28318530718
#define PERIOD ${PERIOD.toFixed(1)}
#define RADIUS ${RADIUS.toFixed(2)}
#define HORIZON (-(0.5 - ${WATERLINE.toFixed(2)}))
${PALETTE_GLSL}
attribute vec4 aSeed;
attribute float aKind; // 0 a drop, 1 the ring it leaves on the water, 2 an ember
uniform float uTime;
uniform vec2 uRes;
uniform vec2 uCentre;
varying vec3 vColour;
varying vec2 vDir;
varying float vKind;
varying float vStretch;

vec2 bezier(vec2 a, vec2 b, vec2 c, float s) {
  return mix(mix(a, b, s), mix(b, c, s), s);
}

void main() {
  float unit = min(uRes.x, uRes.y);
  float yw = HORIZON;
  float side = aSeed.x < 0.5 ? -1.0 : 1.0;
  float size = 1.0;
  float alpha = 1.0;
  vec2 at = vec2(0.0);
  vec2 dir = vec2(0.0, 1.0);
  float stretch = 1.0;
  vec3 colour = vec3(0.0);
  if (aKind < 1.5) {
    // 9 to 18 seconds a life.
    float cycles = floor(13.0 + aSeed.w * 14.0);
    float life = fract(uTime * cycles / PERIOD + aSeed.y);
    float leg = sqrt(max(RADIUS * RADIUS - yw * yw, 0.0004));
    float spread = fract(aSeed.z * 5.31);
    float reach = fract(aSeed.x * 13.7);
    // From all along the water in front of the ring, out to a little past the legs.
    vec2 from = vec2(side * leg * (0.04 + 1.55 * reach), yw - 0.035 - spread * 0.19);
    // Where it goes: the foot of the ring from inside it, a little higher from outside.
    float high = smoothstep(0.45, 0.8, reach);
    float angle = fract(aSeed.y * 7.31) * 0.6;
    vec2 to = mix(vec2(side * leg * 1.02, yw - 0.004),
      vec2(side * cos(angle), sin(angle) - 0.25) * RADIUS * 1.12, high);
    vec2 lift = vec2(mix(from.x, to.x, 0.35), mix(yw + 0.004, to.y + 0.05, high));
    float s = life * life * (0.35 + 0.65 * life);
    at = bezier(from, lift, to, s);
    dir = bezier(from, lift, to, min(s + 0.02, 1.02)) - at;
    float speed = length(dir) / 0.02 * (0.35 * 2.0 * life + 0.65 * 3.0 * life * life);
    dir = normalize(dir + vec2(0.0, 1e-4));
    stretch = 1.0 + clamp(speed * 0.7 - 0.15, 0.0, 0.8) * smoothstep(0.35, 0.9, life);
    alpha = smoothstep(0.0, 0.08, life) * (1.0 - smoothstep(0.75, 1.0, s));
    // Thinned out at the legs, where many paths meet.
    alpha *= 1.0 - 0.8 * exp(-sq((abs(at.x) - leg + 0.02) / 0.11));
    // Nothing over the dark disc.
    if (at.y > yw) alpha *= smoothstep(RADIUS * 0.99, RADIUS * 1.05, length(at));
    size = (0.0028 + 0.009 * aSeed.w * aSeed.w * aSeed.w) * (1.0 - 0.3 * s);
    // The big ones are the soft, faint ones.
    alpha *= 0.95 - 0.55 * aSeed.w * aSeed.w;
    colour = mix(uMain, uHot, 0.3 + 0.6 * aSeed.z) * (0.4 + 0.65 * s);
    if (aKind > 0.5) {
      // The ring on the water, for the first moment of the life.
      float young = life / 0.12;
      at = from;
      dir = vec2(1.0, 0.0);
      stretch = 1.0;
      size = 0.008 + 0.028 * young;
      alpha = young < 1.0 ? (1.0 - young) * smoothstep(0.0, 0.15, young) * 0.15 : 0.0;
      colour = uBright;
    }
  } else {
    // Embers circling the ring and slowly falling in.
    float cycles = floor(3.0 + aSeed.w * 4.0);
    float life = fract(uTime * cycles / PERIOD + aSeed.y);
    float rho = RADIUS * mix(1.25 + aSeed.z * 0.75, 1.05, life * life);
    float a = aSeed.x * TAU + life * (1.6 + aSeed.z);
    at = vec2(cos(a), sin(a)) * rho;
    alpha = smoothstep(0.0, 0.25, life) * (1.0 - smoothstep(0.75, 1.0, life));
    alpha *= smoothstep(yw + 0.06, yw + 0.26, at.y);
    size = 0.0042 + 0.0058 * aSeed.w * aSeed.w;
    colour = mix(uBright, uHot, life) * (0.45 + 0.8 * aSeed.z);
  }
  vDir = dir;
  vKind = aKind;
  vStretch = stretch;
  vColour = colour * alpha;
  vec2 frag = at * unit + uRes * uCentre;
  gl_Position = vec4(frag / uRes * 2.0 - 1.0, 0.0, 1.0);
  float px = size * unit * stretch * 2.0;
  gl_PointSize = alpha > 0.0 ? clamp(px, 2.0, 64.0) : 0.0;
  if (alpha <= 0.0) gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vColour;
varying vec2 vDir;
varying float vKind;
varying float vStretch;
void main() {
  vec2 p = (gl_PointCoord - 0.5) * 2.0;
  p.y = -p.y;
  float light;
  if (vKind > 0.5 && vKind < 1.5) {
    // A flat ring, seen at a low angle.
    float d = length(vec2(p.x, p.y * 3.2));
    light = exp(-pow(abs(d - 0.8) * 8.0, 2.0));
  } else {
    float along = dot(p, vDir);
    float across = dot(p, vec2(-vDir.y, vDir.x)) * vStretch;
    float d2 = along * along + across * across;
    light = 0.85 * exp(-d2 * 3.2) + 0.25 * exp(-d2 * 10.0);
    light *= 1.0 - smoothstep(0.7, 1.0, d2);
    light /= 0.6 + 0.4 * vStretch;
  }
  gl_FragColor = vec4(vColour * light, 1.0);
}
`;

export class Drops {
  readonly points: Points;
  private readonly geometry = new BufferGeometry();
  private readonly material: ShaderMaterial;

  constructor(uniforms: Readonly<Record<string, IUniform>>) {
    const total = MOST * 2 + EMBERS;
    const seed = new Float32Array(total * 4);
    const kind = new Float32Array(total);
    let state = 88675123;
    const random = (): number => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 4294967296;
    };
    // Pairs of a drop and its ring, so that any first part is a thinner sample; embers last.
    for (let i = 0; i < MOST; i += 1) {
      const four = [random(), random(), random(), random()];
      seed.set(four, i * 8);
      seed.set(four, i * 8 + 4);
      kind[i * 2 + 1] = 1;
    }
    for (let i = MOST * 2; i < total; i += 1) {
      seed.set([random(), random(), random(), random()], i * 4);
      kind[i] = 2;
    }
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(total * 3), 3));
    this.geometry.setAttribute('aSeed', new BufferAttribute(seed, 4));
    this.geometry.setAttribute('aKind', new BufferAttribute(kind, 1));
    this.material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { ...uniforms },
      blending: AdditiveBlending,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.points = new Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 1;
  }

  /** Draws the drops of a level, with the embers at Ultra; nothing for null. Allocation free. */
  set(grade: keyof typeof DROP_COUNT | null): void {
    this.points.visible = grade !== null;
    if (grade === null) return;
    const count = DROP_COUNT[grade] * 2 + (grade === 'ultra' ? EMBERS : 0);
    this.geometry.setDrawRange(0, count);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
