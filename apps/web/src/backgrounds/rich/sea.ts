import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  PerspectiveCamera,
  Points,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector4,
} from 'three';
import type { IUniform, Vector3 } from 'three';
import { MAX_INSTANCES } from '../reactions.ts';
import { SEA_SOUND_CREST, SEA_SOUND_HEIGHT } from '../shaders.ts';
import { PALETTE_GLSL } from './palette.ts';
import { envelope } from './pulse.ts';
import type { RichOptions, RichScene, SceneDetail, SceneFrame } from './scene.ts';

const PERIOD = 240;
const FOV = 32;
/** Particles of each detail. */
const COUNTS: Readonly<Record<SceneDetail, number>> = { tile: 7000, light: 18_000, full: 54_000 };
/** Where the key ripples start, towards the back. */
const RIPPLE_Z = -2;
/** The distance of that place from the camera. */
const RIPPLE_DEPTH = 7.3;

/** Radians a second of `cycles` whole turns per loop. */
const rate = (cycles: number): string => ((cycles * Math.PI * 2) / PERIOD).toFixed(8);

const VERTEX = /* glsl */ `
attribute vec4 aData; // across, depth, height jitter, row jitter
uniform float uTime;
// Eased loudness: taller waves and brighter crests. It never touches the time.
uniform float uLoud;
uniform float uSize;
uniform vec2 uPointer;
uniform float uPresence;
uniform float uAspect;
// Where the object is: centre (0 to 1), radius against the shorter side, and how much of it.
uniform vec4 uObject;
uniform vec2 uRipples[${MAX_INSTANCES}]; // radius, strength
uniform int uRippleCount;
uniform float uRippleX;
uniform float uBright_;
${PALETTE_GLSL}
varying vec3 vColour;
varying float vSoft;

void main() {
  // The sea: rows of light rolling away to the horizon.
  float depth = aData.y * aData.y;
  float x = (aData.x - 0.5) * (9.0 + depth * 26.0);
  float row = floor(aData.y * 72.0) / 72.0;
  float z = 2.4 - row * row * 22.0 - aData.w * 0.03;
  float wave = sin(x * 1.05 + z * 0.5 + uTime * ${rate(21)}) * 0.2
    + sin(x * 0.4 - z * 1.15 + uTime * ${rate(31)}) * 0.16
    + sin(x * 2.4 + z * 1.9 - uTime * ${rate(13)}) * 0.04;
  // Rings from the presses, never more together than one.
  float ring = 0.0;
  float away = length(vec2(x - uRippleX, z - ${RIPPLE_Z.toFixed(1)}));
  for (int i = 0; i < ${MAX_INSTANCES}; i++) {
    if (i >= uRippleCount) break;
    ring += exp(-sq((away - uRipples[i].x) * 1.3)) * uRipples[i].y;
  }
  ring = min(ring, 1.0);
  float tall = wave * (1.0 + ${SEA_SOUND_HEIGHT.toFixed(2)} * uLoud);
  vec3 p = vec3(x, -1.22 + tall + (aData.z - 0.5) * 0.015 + ring * 0.2, z);
  // The colour follows the height before loudness, so the crests keep their share of the sea.
  float crest = smoothstep(-0.1, 0.3, wave);
  float shine = 0.8 + ${SEA_SOUND_CREST.toFixed(2)} * uLoud;
  vec3 colour = (mix(uMid, uMain, crest) + uBright * pow(crest, 3.0) * shine) * 5.5;
  colour += uHot * ring * 2.6;
  float alpha = 0.85 * smoothstep(-20.0, -8.0, z) * (1.0 - smoothstep(4.0, 9.0, abs(x) - depth * 9.0));

  vec4 mv = viewMatrix * vec4(p, 1.0);
  vec4 clip = projectionMatrix * mv;
  // The pointer pushes what is under it aside.
  vec2 push = (clip.xy / clip.w - uPointer) * vec2(uAspect, 1.0);
  float force = exp(-dot(push, push) * 26.0) * uPresence;
  clip.xy += push / max(length(push), 1e-4) * force * 0.085 / vec2(uAspect, 1.0) * clip.w;
  gl_Position = clip;

  // Calmer behind the object, so it stands clear.
  vec2 centre = (clip.xy / clip.w * 0.5 + 0.5 - uObject.xy) * vec2(uAspect, 1.0)
    / min(uAspect, 1.0) * (0.3 / max(uObject.z, 0.05));
  alpha *= 1.0 - 0.45 * uObject.w * exp(-dot(centre, centre) * 7.0);

  float dist = -mv.z;
  // The sea stays nearly sharp, so its rows read.
  float blur = clamp(abs(dist - 5.2) * 0.5 - 0.25, 0.0, 2.2) * 0.3;
  float px = uSize * 1.35 * (5.2 / max(dist, 0.1)) * (0.8 + aData.z * 0.5);
  float wide = px * (1.0 + blur);
  gl_PointSize = max(wide, 1.0);
  // The same light over a bigger disc.
  alpha *= (px * px) / max(wide * wide, 1.0);
  vSoft = clamp(blur, 0.0, 1.0);
  vColour = colour * alpha * uBright_;
}
`;

const FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vColour;
varying float vSoft;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = 1.0 - smoothstep(mix(0.45, 0.05, vSoft), 1.0, d);
  gl_FragColor = vec4(vColour * a, 1.0);
}
`;

function geometry(count: number): BufferGeometry {
  let s = 12345;
  const data = new Float32Array(count * 4);
  for (let i = 0; i < data.length; i += 1) {
    s = (s * 16807) % 2147483647;
    data[i] = (s - 1) / 2147483646;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute('aData', new BufferAttribute(data, 4));
  return g;
}

/** A sea of light particles. */
class SeaScene implements RichScene {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(FOV, 1, 0.1, 60);
  private readonly uniforms = {
    uTime: { value: 0 },
    uLoud: { value: 0 },
    uSize: { value: 2 },
    uPointer: { value: new Vector2() },
    uPresence: { value: 0 },
    uAspect: { value: 1 },
    uObject: { value: new Vector4(0.5, 0.5, 0.3, 1) },
    uRipples: { value: Array.from({ length: MAX_INSTANCES }, () => new Vector2()) },
    uRippleCount: { value: 0 },
    uRippleX: { value: 0 },
    uBright_: { value: 0.5 },
  };
  private readonly material: ShaderMaterial;
  private readonly points: Points;
  private detail: SceneDetail;

  constructor(palette: Readonly<Record<string, IUniform<Vector3>>>, detail: SceneDetail) {
    this.detail = detail;
    this.material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { ...palette, ...this.uniforms },
      blending: AdditiveBlending,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.points = new Points(geometry(COUNTS[detail]), this.material);
    this.points.frustumCulled = false;
    this.scene.add(this.points);
    this.camera.position.set(0, 0.45, 5.2);
    this.camera.lookAt(0, -0.05, 0);
    this.camera.updateMatrixWorld();
  }

  setDetail(detail: SceneDetail): void {
    if (detail === this.detail) return;
    this.detail = detail;
    this.points.geometry.dispose();
    this.points.geometry = geometry(COUNTS[detail]);
  }

  resize(width: number, height: number): void {
    const aspect = width / height;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.uniforms.uAspect.value = aspect;
    const full = this.detail === 'full';
    const tile = this.detail === 'tile';
    // Fewer particles need more light each: a third of them three times as much. A tile gets far
    // more, so the sea still reads at that size.
    const boost = full ? 1 : tile ? 26 : 3;
    const short = Math.min(width, height);
    const scale = Math.min(1.22, aspect * 1.3);
    this.uniforms.uSize.value = Math.max(1.2, short / 400) * (full ? 1 : 1.25);
    // Fewer or smaller points per pixel need more light each, so the picture keeps its level.
    const size = this.uniforms.uSize.value * scale;
    const share = (short * short * scale) / (800 * 800 * 1.22) / (size / 2.4) ** 2;
    this.uniforms.uBright_.value = Math.min(tile ? 4 : 1.6, 0.55 * boost * share ** 0.8);
  }

  update(f: Readonly<SceneFrame>): void {
    const u = this.uniforms;
    u.uTime.value = f.time;
    u.uLoud.value = f.sound;
    u.uPointer.value.set(f.px, f.py);
    u.uPresence.value = f.presence;
    u.uObject.value.set(f.u, f.v, f.size, f.strength);
    u.uRippleX.value =
      (f.u * 2 - 1) * RIPPLE_DEPTH * Math.tan((FOV * Math.PI) / 360) * this.camera.aspect;
    u.uRippleCount.value = f.count;
    for (let i = 0; i < f.count; i += 1) {
      const age = f.ages[i] ?? 0;
      u.uRipples.value[i]?.set(0.6 + age * 3.2, envelope(age, 0.35, 3.15));
    }
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}

export const SEA_SCENE: RichOptions = {
  period: PERIOD,
  still: 5,
  bloom: 0.8,
  exposure: 1,
  depth: false,
  life: 3.5,
  create: (palette, detail) => new SeaScene(palette, detail),
};
