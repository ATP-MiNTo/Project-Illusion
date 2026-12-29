import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PerspectiveCamera,
  Points,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
} from 'three';
import type { IUniform } from 'three';
import { MAX_INSTANCES } from '../reactions.ts';
import { DEEP_TUNNEL_SOUND_RIM, DEEP_TUNNEL_SOUND_SHEEN } from '../shaders.ts';
import { PALETTE_GLSL } from './palette.ts';
import { envelope } from './pulse.ts';
import type { RichOptions, RichScene, SceneFrame } from './scene.ts';

/** Length of one ring: a trough and a raised ridge. */
export const TUNNEL_RING = 1.6;
const RINGS = 44;
const RADIUS = 2.4;
/** Units flown a second at 1x. */
export const TUNNEL_SPEED = 1.25;
/** The bend of the path and the ring pattern repeat every this many units. */
export const TUNNEL_LOOP = TUNNEL_RING * 30;
/** Five passes of the path, so the slower movements fit too. */
const PERIOD = (TUNNEL_LOOP / TUNNEL_SPEED) * 5;
const FOV = 74;
const DUST = 420;
const SEGMENTS = 144;

/** Radians a second of `cycles` whole turns per loop. */
const rate = (cycles: number): string => ((cycles * Math.PI * 2) / PERIOD).toFixed(8);

/** The path bends as two slow waves of the distance flown, periodic, so the loop has no seam. */
const PATH = /* glsl */ `
#define TAU 6.28318530718
uniform float uScroll;
vec2 path(float s) {
  float a = s * TAU / ${TUNNEL_LOOP.toFixed(1)};
  return vec2(sin(a) * 2.3 + sin(a * 2.0 + 1.7) * 0.7, cos(a) * 1.1 + sin(a * 3.0) * 0.35);
}
vec2 bend(float ahead) {
  float e = 0.5;
  vec2 slope = (path(uScroll + e) - path(uScroll - e)) / (2.0 * e);
  return path(uScroll + ahead) - path(uScroll) - slope * ahead;
}
`;

/** How much of the theme's darkest colour the walls fog into at middle distances. */
const FOG_SHADE = 0.22;
/** The soft light at the far end, as parts of the theme's main and bright colours. */
const FAR_MAIN = 0.3;
const FAR_BRIGHT = 0.3;
/**
 * The distances over which the shade turns into the far light. The far opening shows walls up to
 * about 30 units, so the light is nearly full there and no sliver of it stands out.
 */
const FAR_FROM = 8;
const FAR_TO = 32;

const WALL_VERTEX = /* glsl */ `
attribute vec3 aProfile; // radius, distance within the ring, profile parameter
attribute vec2 aNormal; // radial (inwards positive), forward
attribute float aTheta;
attribute float aRing;
${PATH}
varying vec3 vPos;
varying vec3 vNormal;
varying float vAhead;
varying float vTheta;
varying float vProfile;
varying float vIndex;
void main() {
  float phase = mod(uScroll, ${TUNNEL_RING.toFixed(2)});
  float ahead = aRing * ${TUNNEL_RING.toFixed(2)} + aProfile.y - phase - ${TUNNEL_RING.toFixed(2)};
  vec2 dir = vec2(cos(aTheta), sin(aTheta));
  vec3 p = vec3(bend(ahead) + dir * aProfile.x, -ahead);
  vPos = p;
  vNormal = vec3(-dir * aNormal.x, -aNormal.y);
  vAhead = ahead;
  vTheta = aTheta;
  vProfile = aProfile.z;
  vIndex = aRing + floor(uScroll / ${TUNNEL_RING.toFixed(2)});
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

const WALL_FRAGMENT = /* glsl */ `
precision highp float;
#define TAU 6.28318530718
${PALETTE_GLSL}
uniform float uTime;
uniform float uScroll;
// Eased loudness: it makes the rims and the sheen brighter.
uniform float uLoud;
uniform vec2 uRes;
// Where the object is: centre (0 to 1), radius against the shorter side, and how much of it.
uniform vec4 uObject;
// Running pulses: strength and distance down the tunnel.
uniform vec2 uPulses[${MAX_INSTANCES}];
uniform int uPulseCount;
varying vec3 vPos;
varying vec3 vNormal;
varying float vAhead;
varying float vTheta;
varying float vProfile;
varying float vIndex;

float hash(float n) { return fract(sin(n * 91.345) * 47453.1); }
vec3 safeNormalize(vec3 v) { return v / max(length(v), 1e-4); }

void main() {
  vec3 n = safeNormalize(vNormal);
  vec3 toCamera = cameraPosition - vPos;
  vec3 v = safeNormalize(toCamera);
  // Profile: 0 to 1 trough floor, 1 to 2 front step, 2 to 3 ridge top, 3 to 4 back step.
  float ridge = step(1.0, vProfile) * (1.0 - step(4.0, vProfile));
  float top = step(2.0, vProfile) * (1.0 - step(3.0, vProfile));
  float front = step(1.0, vProfile) * (1.0 - step(2.0, vProfile));

  // The ring's number is whole, but interpolating it is not exact: round before using it.
  float ring = floor(vIndex + 0.5);

  // Op-art: the raised bands carry a slowly turning twist of light and dark sectors. The twist
  // repeats every 15 rings.
  float wave = sin(vTheta * 18.0 + ring * 3.14159265 + sin(ring * TAU / 15.0) * 1.5);
  float sector = smoothstep(-0.18, 0.18, wave);
  vec3 albedo = mix(uDeep * 0.04, mix(uMid * 0.05, uMain * 0.17, sector), ridge);
  albedo = mix(albedo, uMid * (0.14 + 0.2 * sector), front);

  // Light from far ahead and a soft key that circles slowly.
  vec3 core = vec3(0.0, 0.0, -34.0);
  vec3 toCore = safeNormalize(core - vPos);
  float a = uTime * ${rate(6)};
  vec3 keyDir = normalize(vec3(cos(a) * 1.3, sin(a) * 1.3, 0.0) - vec3(vPos.xy * 0.2, -0.7));
  float diffuse = max(dot(n, keyDir), 0.0);
  vec3 col = albedo * (0.3 + diffuse * 0.9 + max(dot(n, toCore), 0.0) * 1.2);

  // Wet sheen: tight highlights and streaks that run along the walls.
  vec3 h = safeNormalize(toCore + v);
  float gloss = pow(max(dot(n, h), 0.0), 26.0);
  float ripple = 0.65 + 0.35 * sin(vTheta * 7.0 + (vAhead + uScroll) * TAU * 7.0 / ${TUNNEL_LOOP.toFixed(1)});
  float sheen = 1.0 + ${DEEP_TUNNEL_SOUND_SHEEN.toFixed(2)} * uLoud;
  col += uBright * gloss * ripple * mix(0.14, 0.26, ridge) * sheen;
  float streak = pow(max(cos(vTheta - a - 0.6), 0.0), 60.0)
    + 0.6 * pow(max(cos(vTheta + a * 0.7 + 2.3), 0.0), 140.0);
  float run = 0.55 + 0.45 * sin((vAhead + uScroll) * TAU * 10.0 / ${TUNNEL_LOOP.toFixed(1)} - uTime * ${rate(61)});
  col += uMain * streak * run * mix(0.12, 0.3, top);
  float graze = pow(max(1.0 - abs(dot(n, v)), 0.0), 4.0);
  col += uMid * graze * 0.16;

  // Thin emissive rims on the two edges of each ridge. Where a rim is finer than a pixel it is
  // drawn a pixel wide and dimmer, so the far rings do not pile up into a glare.
  float w2 = fwidth(vProfile) * 1.2;
  float wide = max(0.045, w2);
  float thin = max(0.035, w2);
  float rim = (1.0 - smoothstep(0.0, wide, abs(vProfile - 2.0))) * sqrt(0.045 / wide);
  rim += 0.35 * (1.0 - smoothstep(0.0, thin, abs(vProfile - 3.0))) * sqrt(0.035 / thin);
  float dist = length(toCamera);
  // Only the nearest rims are lit fully.
  rim *= mix(1.0, 0.34, smoothstep(3.0, 11.0, dist));
  float breathe = 0.75 + 0.25 * sin(vTheta * 3.0 + hash(mod(ring, 30.0)) * TAU + uTime * ${rate(18)});
  col += mix(uBright, uHot, 0.3) * rim * breathe * 1.7
    * (1.0 + ${DEEP_TUNNEL_SOUND_RIM.toFixed(2)} * uLoud);

  // The pulses: bands of light that run down the tunnel, never brighter together than one.
  float travel = 0.0;
  for (int i = 0; i < ${MAX_INSTANCES}; i++) {
    if (i >= uPulseCount) break;
    travel += exp(-sq((vAhead - uPulses[i].y) * 0.28)) * uPulses[i].x;
  }
  col += (uBright * (0.25 + rim * 2.0 + ridge * 0.35)) * min(travel, 1.0);

  // The walls fog into a dark shade, and only far off does a soft light take over (the clear
  // colour is that same light). Both go by distance alone, so the light sits in the far opening
  // wherever the tunnel bends.
  float fog = 1.0 - exp(-pow(max(dist * 0.056, 0.0), 1.7));
  col = mix(col, uDeep * ${FOG_SHADE.toFixed(2)}, fog);
  vec3 light = uMain * ${FAR_MAIN.toFixed(2)} + uBright * ${FAR_BRIGHT.toFixed(2)};
  col = mix(col, light, smoothstep(${FAR_FROM.toFixed(1)}, ${FAR_TO.toFixed(1)}, dist));
  // The wall just past the camera stays dim, so the edges of the screen are calm.
  col *= 0.2 + 0.8 * smoothstep(0.8, 7.0, dist);
  // Dimmed behind the object, so the shape stands clear of the rings.
  vec2 centre = (gl_FragCoord.xy - uRes * uObject.xy) / min(uRes.x, uRes.y)
    * (0.3 / max(uObject.z, 0.05));
  col *= 1.0 - 0.6 * uObject.w * exp(-dot(centre, centre) * 7.0);
  gl_FragColor = vec4(col, 1.0);
}
`;

const DUST_VERTEX = /* glsl */ `
attribute vec4 aSeed;
${PATH}
uniform float uTime;
uniform float uHeight;
varying float vAlpha;
void main() {
  // Each mote passes a whole number of times per loop.
  float passes = floor(${((PERIOD * TUNNEL_SPEED) / 28).toFixed(6)} * (0.55 + aSeed.w * 0.3) + 0.5);
  float ahead = mod(aSeed.z * 28.0 - uTime * passes * ${(28 / PERIOD).toFixed(8)}, 28.0) - 1.0;
  float drift = floor((aSeed.w - 0.5) * ${((0.04 * PERIOD) / (Math.PI * 2)).toFixed(6)} + 0.5);
  float a = aSeed.x * TAU + uTime * drift * ${rate(1)};
  float r = 0.3 + sqrt(aSeed.y) * 1.8;
  vec3 p = vec3(bend(ahead) + vec2(cos(a), sin(a)) * r, -ahead);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float size = (0.012 + aSeed.w * 0.02) * uHeight / max(-mv.z, 0.4);
  float soft = clamp(abs(-mv.z - 6.0) / 6.0, 0.0, 1.0);
  gl_PointSize = min(size * (1.0 + soft * 1.6), uHeight * 0.022);
  vAlpha = smoothstep(0.3, 2.5, ahead) * (1.0 - smoothstep(14.0, 26.0, ahead)) * (1.0 - soft * 0.65);
}
`;

const DUST_FRAGMENT = /* glsl */ `
precision highp float;
${PALETTE_GLSL}
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = (1.0 - smoothstep(0.15, 1.0, d)) * vAlpha;
  gl_FragColor = vec4(uHot * a * 0.5, 1.0);
}
`;

/** One ring of the wall as a profile swept round the axis, drawn once per ring. */
function ringGeometry(): InstancedBufferGeometry {
  const h = 0.34;
  const R = RADIUS;
  // [radius, distance, parameter, normal radial, normal forward]; pairs make flat strips.
  const strips: number[][][] = [
    [
      [R, 0, 0, 1, 0],
      [R, 0.74, 1, 1, 0],
    ],
    [
      [R, 0.74, 1, 0, 1],
      [R - h + 0.04, 0.74, 1.85, 0, 1],
    ],
    [
      [R - h + 0.04, 0.74, 1.85, 0.7, 0.7],
      [R - h, 0.78, 2, 0.7, 0.7],
    ],
    [
      [R - h, 0.78, 2, 1, 0],
      [R - h, 1.52, 3, 1, 0],
    ],
    [
      [R - h, 1.52, 3, 0.2, -1],
      [R, 1.6, 4, 0.2, -1],
    ],
  ];
  const profile: number[] = [];
  const normal: number[] = [];
  const theta: number[] = [];
  const index: number[] = [];
  let base = 0;
  for (const strip of strips) {
    for (let i = 0; i <= SEGMENTS; i += 1) {
      for (const [r = 0, z = 0, u = 0, nr = 0, nz = 0] of strip) {
        profile.push(r, z, u);
        const l = Math.hypot(nr, nz);
        normal.push(nr / l, nz / l);
        theta.push((i / SEGMENTS) * Math.PI * 2);
      }
      if (i < SEGMENTS) {
        const a = base + i * 2;
        index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    base += (SEGMENTS + 1) * 2;
  }
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array((profile.length / 3) * 3), 3));
  g.setAttribute('aProfile', new BufferAttribute(new Float32Array(profile), 3));
  g.setAttribute('aNormal', new BufferAttribute(new Float32Array(normal), 2));
  g.setAttribute('aTheta', new BufferAttribute(new Float32Array(theta), 1));
  const rings = new Float32Array(RINGS);
  for (let i = 0; i < RINGS; i += 1) rings[i] = i;
  g.setAttribute('aRing', new InstancedBufferAttribute(rings, 1));
  g.setIndex(index);
  g.instanceCount = RINGS;
  return g;
}

function dustGeometry(): BufferGeometry {
  const seed = new Float32Array(DUST * 4);
  let s = 7;
  for (let i = 0; i < seed.length; i += 1) {
    s = (s * 16807) % 2147483647;
    seed[i] = s / 2147483647;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(DUST * 3), 3));
  g.setAttribute('aSeed', new BufferAttribute(seed, 4));
  return g;
}

/** A ring tunnel flown in perspective. The same geometry at every detail. */
class TunnelScene implements RichScene {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(FOV, 1, 0.1, 100);
  private readonly shared = {
    uScroll: { value: 0 },
    uTime: { value: 0 },
    uLoud: { value: 0 },
    uHeight: { value: 1 },
    uRes: { value: new Vector2(1, 1) },
    uObject: { value: new Vector4(0.5, 0.5, 0.3, 1) },
    uPulses: { value: Array.from({ length: MAX_INSTANCES }, () => new Vector2()) },
    uPulseCount: { value: 0 },
  };
  private readonly wallGeometry = ringGeometry();
  private readonly dust = dustGeometry();
  private readonly materials: readonly ShaderMaterial[];
  private readonly far = new Color();
  private readonly main: Vector3;
  private readonly bright: Vector3;

  constructor(palette: Readonly<Record<string, IUniform<Vector3>>>) {
    this.main = palette.uMain?.value ?? new Vector3();
    this.bright = palette.uBright?.value ?? new Vector3();
    this.scene.background = this.far;
    const material = (vertexShader: string, fragmentShader: string): ShaderMaterial =>
      new ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: { ...palette, ...this.shared },
        side: DoubleSide,
      });
    const wall = material(WALL_VERTEX, WALL_FRAGMENT);
    const dust = material(DUST_VERTEX, DUST_FRAGMENT);
    dust.transparent = true;
    dust.blending = AdditiveBlending;
    dust.depthWrite = false;
    this.materials = [wall, dust];
    const wallMesh = new Mesh(this.wallGeometry, wall);
    const points = new Points(this.dust, dust);
    for (const o of [wallMesh, points]) o.frustumCulled = false;
    this.scene.add(wallMesh, points);
  }

  setDetail(): void {
    // Nothing depends on the detail.
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.shared.uHeight.value = height;
    this.shared.uRes.value.set(width, height);
  }

  update(f: Readonly<SceneFrame>): void {
    const s = this.shared;
    // The palette is in step by now (it is synced before this call).
    const { main, bright } = this;
    this.far.setRGB(
      main.x * FAR_MAIN + bright.x * FAR_BRIGHT,
      main.y * FAR_MAIN + bright.y * FAR_BRIGHT,
      main.z * FAR_MAIN + bright.z * FAR_BRIGHT,
    );
    s.uTime.value = f.time;
    s.uLoud.value = f.sound;
    s.uScroll.value = (f.time * TUNNEL_SPEED) % TUNNEL_LOOP;
    s.uObject.value.set(f.u, f.v, f.size, f.strength);
    s.uPulseCount.value = f.count;
    for (let i = 0; i < f.count; i += 1) {
      const age = f.ages[i] ?? 0;
      s.uPulses.value[i]?.set(envelope(age, 0.45, 2.6), 1.5 + age * 8);
    }
    const ox = f.px * f.presence;
    const oy = f.py * f.presence;
    const camera = this.camera;
    camera.position.set(ox * 0.22, oy * 0.18, 0);
    // Look a little along the bend, so the far end sits just off centre behind the shape.
    const a = (s.uScroll.value * Math.PI * 2) / TUNNEL_LOOP;
    camera.lookAt(Math.cos(a) * 0.9 - ox * 0.5, -Math.sin(a) * 0.45 - oy * 0.4, -14);
    camera.updateMatrixWorld();
  }

  dispose(): void {
    for (const g of [this.wallGeometry, this.dust]) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}

export const TUNNEL_SCENE: RichOptions = {
  period: PERIOD,
  still: 6,
  bloom: 0.8,
  exposure: 0.95,
  depth: true,
  life: 3.05,
  create: (palette) => new TunnelScene(palette),
};
