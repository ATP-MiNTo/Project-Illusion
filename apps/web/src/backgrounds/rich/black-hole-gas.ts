/**
 * The "Whirlpool" (level Very high) and "Storm" (Ultra) pictures of the black hole: one quad at full scene
 * resolution. A ring of flowing gas drawn in screen polar coordinates, stars and nebula moved by a
 * radial lens mapping, and a whirlpool of light lying flat on the water.
 */
import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
} from 'three';
import { BLACK_HOLE_SOUND_RING, BLACK_HOLE_SOUND_WATER } from '../shaders.ts';
import { HEAD_GLSL, LENS_GLSL, SHAPE_GLSL, VEIL_GLSL, WAVES_GLSL } from './black-hole-glsl.ts';

const SIZE = 256;

/** A tileable fractal value noise in one channel, stretched to the full range. */
function fillNoise(data: Uint8Array, channel: number, cells: number, octaves: number): void {
  let state = 2463534242 + channel * 7919;
  const random = (): number => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  const sum = new Float32Array(SIZE * SIZE);
  const smooth = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
  let weight = 1;
  for (let o = 0; o < octaves; o += 1) {
    const n = cells << o;
    const lattice = Float32Array.from({ length: n * n }, random);
    const at = (x: number, y: number): number => lattice[(y % n) * n + (x % n)] ?? 0;
    for (let y = 0; y < SIZE; y += 1) {
      const gy = (y * n) / SIZE;
      const iy = Math.floor(gy);
      const fy = smooth(gy - iy);
      for (let x = 0; x < SIZE; x += 1) {
        const gx = (x * n) / SIZE;
        const ix = Math.floor(gx);
        const fx = smooth(gx - ix);
        const low = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * fx;
        const high = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * fx;
        sum[y * SIZE + x] = (sum[y * SIZE + x] ?? 0) + (low + (high - low) * fy) * weight;
      }
    }
    weight *= 0.5;
  }
  let min = Infinity;
  let max = -Infinity;
  for (const v of sum) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  for (let i = 0; i < sum.length; i += 1) {
    data[i * 4 + channel] = Math.round((((sum[i] ?? 0) - min) / (max - min)) * 255);
  }
}

/** Four noises in one mipmapped texture: large, streaky, middle and fine. */
export function noiseTexture(): DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4);
  fillNoise(data, 0, 4, 2);
  fillNoise(data, 1, 8, 3);
  fillNoise(data, 2, 8, 2);
  fillNoise(data, 3, 32, 1);
  const t = new DataTexture(data, SIZE, SIZE, RGBAFormat, UnsignedByteType);
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export const GAS_FRAGMENT = /* glsl */ `
${HEAD_GLSL}
${LENS_GLSL}
${WAVES_GLSL}
${SHAPE_GLSL}
${VEIL_GLSL}
// Each of the two flow phases lives this long; a whole number of them fits the loop.
#define PHASE 24.0

uniform highp sampler2D uNoise;

/** Weights of the two flow phases and their clocks, so that no shear winds up and no reset shows. */
vec4 flowClock() {
  float t0 = mod(uTime, PHASE);
  float t1 = mod(uTime + PHASE * 0.5, PHASE);
  float w0 = 1.0 - abs(t0 / PHASE * 2.0 - 1.0);
  return vec4(t0 - PHASE * 0.5, t1 - PHASE * 0.5, w0, 1.0 - w0);
}

/** A cross fade of two noises that keeps their contrast. */
vec4 blend(vec4 one, vec4 two, vec4 c) {
  return clamp((one * c.z + two * c.w - 0.5) / sqrt(c.z * c.z + c.w * c.w) + 0.5, 0.0, 1.0);
}

// Noise laid round a centre: n tiles round the circle (a whole number, so no seam) and k tiles a
// unit of v. The gradients are given, so that the jump of the angle does not pick a wrong mip.
vec4 polar(float turn, float v, float n, float k, vec2 off, float dTurn, float dV) {
  return textureGrad(uNoise, vec2(turn * n, v * k) + off, vec2(dTurn * n, 0.0), vec2(0.0, dV * k));
}

/** A soft line where the noise passes its middle. */
float ridge(float n) {
  float a = 1.0 - min(abs(n - 0.5) * 3.2, 1.0);
  return a * a * (3.0 - 2.0 * a);
}

vec3 ramp(float light, float heat) {
  vec3 c = mix(uMid, uMain, smoothstep(0.02, 0.3, light));
  c = mix(c, uBright, smoothstep(0.25, 0.95, light * (0.6 + heat)));
  c = mix(c, uHot, smoothstep(0.55, 1.7, light * (0.3 + 1.2 * heat)));
  return c * light;
}

#ifdef STORM
/**
 * Torn wisps of gas off the shoulders of the ring: two layers of noise stretched along it, warped by
 * a third and eaten by a fourth, so that nothing has an edge or one width.
 */
vec3 wisps(float turn, float x, float lr, vec2 dir, float dTurn, float dV) {
  float shoulder = smoothstep(-0.05, 0.35, dir.y) * smoothstep(0.02, 0.45, abs(dir.x));
  float reach = smoothstep(0.015, 0.13, x) * (1.0 - smoothstep(0.22, 0.72, x));
  float amount = shoulder * reach;
  if (amount < 0.004) return vec3(0.0);
  // They lean away from the top and lift slowly off the ring.
  float lean = turn - sign(dir.x) * x * 0.3;
  float rise = lr - uTime * (5.0 / 240.0);
  float warp = polar(lean, rise, 2.0, 1.2, vec2(0.37, 0.11), dTurn, dV).r - 0.5;
  float a = lean + warp * 0.07;
  float v = rise + warp * 0.16;
  // Long soft swathes, broken along their length, with fainter hair drawn through them.
  float one = polar(a, v, 2.0, 2.0, vec2(0.05, 0.62), dTurn, dV).r;
  float two = polar(a - warp * 0.05, v, 1.0, 3.4, vec2(0.58, 0.27), dTurn, dV).b;
  float hair = polar(a + warp * 0.03, v, 1.0, 6.0, vec2(0.83, 0.4), dTurn, dV).g;
  float body = sq(smoothstep(0.3, 0.92, one * 0.6 + two * 0.4));
  float light = body * (0.45 + 0.9 * smoothstep(0.25, 0.85, hair)) * amount;
  return mix(uMain, uBright, clamp(light * 1.3, 0.0, 1.0)) * light * 0.75;
}
#endif

// The ring of gas at q (screen units from the hole's centre). px is one pixel, or more for a blur.
vec3 ring(vec2 q, float px, float yw) {
  float r = max(length(q), 1e-4);
  float x = r / RADIUS - 1.0;
  float height = max(q.y - yw, 0.0);
  // Near the water the light widens, softens and pours into the surface.
  float foot = exp(-height / 0.075);
  float widen = 1.0 + 1.8 * foot;
  // Inwards it widens far less, so that the hole stays black down to the water.
  float inner = -0.042 * (1.0 + 0.3 * foot);
  if (x < inner || x > 1.2) return vec3(0.0);
#ifdef STORM
  float w = 1.18;
#else
  float w = 1.0;
#endif
  float turn = atan(q.y, q.x) / TAU;
  float lr = log(r / RADIUS);
  float dTurn = px / (r * TAU);
  float dV = px / r;
  vec4 clock = flowClock();
  // The inner gas goes round faster.
  float omega = 0.014 / (1.0 + 2.6 * max(x, 0.0));
  float a = turn + lr * 0.3;
  float a0 = a - omega * clock.x;
  float a1 = a - omega * clock.y + 0.37;
  vec4 big = blend(polar(a0, lr, 2.0, 0.9, vec2(0.0), dTurn, dV), polar(a1, lr, 2.0, 0.9, vec2(0.0), dTurn, dV), clock);
  float peel = smoothstep(0.03, 0.4, x);
#ifdef STORM
  vec2 warp = big.rb - 0.5;
  float v = lr + warp.x * (0.025 + 0.15 * peel);
  float sway = warp.y * (0.035 + 0.05 * peel);
#else
  float v = lr + (big.r - 0.5) * (0.02 + 0.17 * peel);
  float sway = (big.b - 0.5) * 0.05;
#endif
  vec4 fine = blend(
    polar(a0 + sway, v, 1.0, 2.1, vec2(0.13, 0.31), dTurn, dV),
    polar(a1 + sway, v, 1.0, 2.1, vec2(0.13, 0.31), dTurn, dV), clock);
  vec4 wide = blend(
    polar(a0 - sway, v, 1.0, 2.7, vec2(0.7, 0.55), dTurn, dV),
    polar(a1 - sway, v, 1.0, 2.7, vec2(0.7, 0.55), dTurn, dV), clock);
  vec4 hair = blend(
    polar(a0 - sway * 0.6, v, 1.0, 4.3, vec2(0.41, 0.77), dTurn, dV),
    polar(a1 - sway * 0.6, v, 1.0, 4.3, vec2(0.41, 0.77), dTurn, dV), clock);
  float fibre = sq(ridge(hair.g)) * (1.0 - foot);
  float silk = ridge(fine.g);
  float silk2 = ridge(wide.b);
  float strand = silk * 0.6 + silk2 * 0.4;
  strand = mix(strand, 0.45, foot * 0.8);

  float body = smoothstep(0.004, 0.05 * widen, x);
  float core = exp(-sq(max(x - 0.025, 0.0) / (0.085 * w * widen)));
  float mid = exp(-max(x, 0.0) / (0.16 * w * widen));
  float far = exp(-max(x, 0.0) / (0.34 * w));
#ifdef STORM
  float mass = mix(1.0, smoothstep(0.2, 0.75, big.g) * 1.75, 0.75);
  // Torn outward: the further out, the less of the gas holds together.
  float torn = smoothstep(0.42 + 0.22 * peel, 0.82 + 0.12 * peel, wide.r * 0.5 + big.r * 0.5);
  float light = core * (0.5 + 0.8 * strand + 0.9 * fibre + 0.35 * mass * silk2)
    + mid * mass * (0.025 + 0.55 * strand * strand + 0.75 * fibre * silk2 + 0.16 * torn)
    + far * (0.003 + 0.2 * torn * fibre + 0.08 * torn * silk * silk);
  // A few broad dark lanes of dust.
  float lane = smoothstep(0.55, 0.82, big.a * 0.4 + big.g * 0.6) * smoothstep(0.035, 0.12, x) * (1.0 - foot);
  light *= 1.0 - 0.75 * lane;
#else
  float light = core * (0.72 + 0.7 * strand + 0.4 * fibre)
    + mid * (0.05 + 0.42 * silk * silk + 0.14 * silk2 + 0.2 * fibre)
    + far * (0.006 + 0.07 * silk * silk2 + 0.07 * fibre * silk);
#endif
  light *= body * (0.82 + 0.36 * big.r) * (1.0 - smoothstep(0.85, 1.2, x));
  // The soft edge into the black, and the fine photon line in it.
  float skirt = smoothstep(inner, 0.014, x);
  light += skirt * skirt * exp(-max(x, 0.0) / (0.03 * widen)) * 0.9;
  // The bright side is rolled off well under white, so that the gas and its colour stay in it.
  float side = 1.0 + 0.5 * dot(q / r, vec2(-0.98, -0.19));
  light *= side;
  if (light > 0.5) light = 0.5 + (light - 0.5) / (1.0 + (light - 0.5) * 1.15);
  float thick = max(0.0058, 1.15 * px / RADIUS);
  float line = exp(-sq((x - 0.004) / thick)) * smoothstep(0.0, 0.11, height);
  light += line * 0.85;
  light *= 1.0 + ${BLACK_HOLE_SOUND_RING.toFixed(2)} * uLoud;
  float heat = 0.45 * exp(-max(x, 0.0) / 0.14) + line;
  vec3 col = ramp(light, heat);

#ifdef STORM
  if (q.y > 0.0) col += wisps(turn, x, lr, q / r, dTurn, dV) * smoothstep(0.0, 0.12, q.y) * side;
  // Smoke curling off the shoulders: large soft tongues that lean away and rise.
  vec2 dir = q / r;
  float shoulder = exp(-sq((abs(dir.x) - 0.72) / 0.3)) * smoothstep(-0.05, 0.3, dir.y);
  float reach = smoothstep(0.02, 0.16, x) * (1.0 - smoothstep(0.25, 0.8, x));
  float amount = shoulder * smoothstep(0.08, 0.32, abs(dir.x)) * reach;
  if (amount > 0.002) {
    float lean = turn - sign(q.x) * (x * 0.2 + (big.r - 0.5) * 0.09);
    float rise = lr - uTime * (5.0 / 240.0);
    float puff = polar(lean, rise, 2.0, 1.2, vec2(0.21, 0.0), dTurn, dV).r;
    float fibre = polar(lean + (puff - 0.5) * 0.07, rise, 1.0, 2.4, vec2(0.5, 0.2), dTurn, dV).b;
    float veil = sq(smoothstep(0.42, 0.9, puff)) * (0.35 + 1.1 * sq(fibre));
    col += mix(uMain, uBright, clamp(veil, 0.0, 1.0)) * veil * amount * 0.42 * side;
  }
#endif
  return col;
}

float starField(vec2 p, float px, float cell, float share, float salt) {
  vec2 g = p / cell;
  vec2 id = floor(g);
  float h = hash(id + salt);
  if (h > share) return 0.0;
  vec2 at = vec2(hash(id + salt + 17.0), hash(id + salt + 41.0)) * 0.6 + 0.2;
  float big = hash(id + salt + 5.0);
  float size = max(px * (0.75 + 0.7 * big * big * big), 0.0008);
  float d = length(g - id - at) * cell;
  float twinkle = 0.75 + 0.25 * sin(phase(24.0 + floor(hash(id + salt + 9.0) * 90.0)) + h * 90.0);
  return exp(-sq(d / size)) * (0.12 + 0.88 * big * big) * twinkle;
}

#ifdef STORM
// The colour a little way round the wheel: grey stays grey.
vec3 turnHue(vec3 c, float a) {
  vec3 k = vec3(0.57735);
  return max(c * cos(a) + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - cos(a)), 0.0);
}
#endif

// The deep cloud behind everything, at a point of the unbent sky.
vec3 nebula(vec2 s) {
  vec2 drift = vec2(cos(phase(1.0)), sin(phase(1.0)));
#ifdef STORM
  vec2 warp = vec2(texture2D(uNoise, s * 0.31 + drift * 0.012).r, texture2D(uNoise, s * 0.31 + 0.5 - drift.yx * 0.012).r) - 0.5;
  vec2 w = s + warp * 0.16;
  // Three sizes of cloud, so that it billows and never looks like poured paint.
  float body = texture2D(uNoise, w * 0.31 + 0.17).r * 0.5 + texture2D(uNoise, w * 0.83 + 0.61 + drift * 0.006).g * 0.33
    + texture2D(uNoise, w * 2.3 + 0.29).g * 0.17;
  float cloud = smoothstep(0.34, 0.84, body);
  float dark = smoothstep(0.4, 0.85, texture2D(uNoise, w * 0.59 + 0.05).g);
  float hue = texture2D(uNoise, s * 0.21 + 0.4).r;
  // Two more hues beside the theme's own, kept at the theme's strength.
  vec3 cool = turnHue(uMain, -0.7);
  vec3 warm = turnHue(uMain, 0.75);
  vec3 tone = mix(mix(cool, uMain, smoothstep(0.3, 0.48, hue)), warm, smoothstep(0.52, 0.72, hue));
  vec3 neb = tone * (sq(cloud) * 0.11) + mix(tone, uBright, 0.5) * sq(sq(cloud)) * 0.06;
  neb *= 1.0 - 0.75 * dark;
  return neb + uDeep * 0.02;
#else
  float body = texture2D(uNoise, s * 0.27 + drift * 0.008).r * 0.7 + texture2D(uNoise, s * 0.6 + 0.3).b * 0.3;
  return uMid * sq(smoothstep(0.48, 0.9, body)) * 0.035;
#endif
}

vec3 sky(vec2 q, float px, float yw) {
  float r = max(length(q), 1e-4);
  vec3 col = ring(q, px, yw);
  float outside = smoothstep(RADIUS * 0.99, RADIUS * 1.09, r);
  if (outside > 0.0) {
    // The lens: what is seen at r comes from further in, so the sky stretches round the hole.
    vec2 p = q * (1.0 - 0.8 * sq(RADIUS) / max(r * r, sq(RADIUS)));
    vec2 drift = uPointer.xy * uPointer.z * 0.004;
    float stars = starField(p + drift, px, 0.05, 0.14, 0.0) + starField(p + drift, px, 0.125, 0.26, 61.0) * 1.4;
    col += (uHot * stars * smoothstep(0.02, 0.2, r - RADIUS) * 0.85 + nebula(p)) * outside;
  }
  return col;
}

// Light lying flat on the water round the foot of the ring, seen at a low angle.
vec3 whirlpool(vec2 q, float px, float depth, float leg, Waves wv) {
  // The squeeze towards the horizon turns circles on the water into these ellipses.
  const float SQUEEZE = 3.0;
  // The swell and the ripples bend the currents; the finest chop would make them jagged.
  float chop = (wv.fine - 0.5) * 0.026 * (0.25 + 3.0 * depth) * wv.calm;
  // The wake bends them a little more than the swell does.
  vec2 e = vec2(q.x + (wv.dx - chop) * 0.45 + wv.wakeX * 0.3,
    max(depth + wv.dy * 0.28 + wv.wakeY * 0.3, 0.0) * SQUEEZE + 1e-4);
  float rho = max(length(e), 0.03);
  float turn = atan(e.y, e.x) / TAU;
  float lr = log(rho / leg);
  float dV = px * length(vec2(e.x, e.y * SQUEEZE)) / (rho * rho);
  float dTurn = px * length(vec2(e.y, e.x * SQUEEZE)) / (rho * rho * TAU);
  vec4 clock = flowClock();
  float omega = 0.018 / max(rho / leg, 0.7);
#ifdef STORM
  // Spiral arms, wound tighter in the storm.
  float a = turn + lr * 0.62;
#else
  float a = turn + lr * 0.34;
#endif
  float a0 = a - omega * clock.x;
  float a1 = a - omega * clock.y + 0.41;
  vec4 big = blend(polar(a0, lr, 2.0, 0.8, vec2(0.3, 0.1), dTurn, dV), polar(a1, lr, 2.0, 0.8, vec2(0.3, 0.1), dTurn, dV), clock);
#ifdef STORM
  float wild = 0.07 + 0.2 * smoothstep(-0.1, 0.6, lr);
#else
  float wild = 0.07;
#endif
  // The currents spiral: a whole turn carries them in by one tile pair, so there is no seam.
  float v = lr + 2.0 * turn + (big.r - 0.5) * wild;
  vec4 fine = blend(
    polar(a0, v, 1.0, 2.0, vec2(0.6, 0.2), dTurn, dV),
    polar(a1, v, 1.0, 2.0, vec2(0.6, 0.2), dTurn, dV), clock);
  vec4 wide = blend(
    polar(a0 + (big.b - 0.5) * 0.06, v, 1.0, 3.0, vec2(0.15, 0.8), dTurn, dV),
    polar(a1 + (big.b - 0.5) * 0.06, v, 1.0, 3.0, vec2(0.15, 0.8), dTurn, dV), clock);
  float silk = ridge(fine.g);
  float silk2 = ridge(wide.b);
  float hold = smoothstep(-0.5, 0.0, lr);
#ifdef STORM
  float out1 = exp(-max(lr, 0.0) / 0.8);
#else
  float out1 = exp(-max(lr, 0.0) / 0.6);
#endif
  float meet = exp(-sq(lr / 0.11));
  float rings = silk * silk * 0.8 + silk2 * silk2 * 0.45;
  // Three arms with dark water between them, turning inwards towards the foot of the ring.
  float wave = 0.5 + 0.5 * sin((turn * 2.0 + lr * 1.35) * TAU + phase(16.0) + (big.r - 0.5) * 2.2);
  float arms = 0.07 + 2.35 * wave * wave * wave;
#ifdef STORM
  float mass = smoothstep(0.25, 0.75, big.g) * 1.7;
  float light = hold * out1 * arms * (0.045 + rings * (0.5 + 0.75 * mass) + 0.3 * sq(smoothstep(0.45, 0.85, big.r)));
  light += hold * out1 * sq(sq(wave)) * (0.1 + 0.22 * big.g);
  light += meet * (0.08 + 0.95 * silk2 * mass) * (0.25 + 0.6 * arms);
#else
  float light = hold * out1 * arms * (0.03 + 0.8 * rings);
  light += hold * out1 * sq(sq(wave)) * (0.07 + 0.15 * big.g);
  light += meet * (0.07 + 0.5 * silk) * (0.25 + 0.6 * arms);
#endif
  float legs = exp(-sq((abs(q.x + wv.dx) - leg - 0.015) / 0.085) - sq(depth / 0.045));
  light += legs * (0.9 + 0.8 * silk);
  float heat = legs + meet * 0.45 + 0.25 * out1;
#ifdef STORM
  // Foam: soft sparks carried round with the current.
  vec4 froth = blend(
    polar(a0, v, 3.0, 0.8, vec2(0.0), dTurn, dV),
    polar(a1, v, 3.0, 0.8, vec2(0.0), dTurn, dV), clock);
  float foam = smoothstep(0.78, 0.98, froth.a) * (0.25 + silk2) * exp(-sq((lr - 0.08) / 0.4));
  light += foam * 1.5;
  heat += foam;
#endif
#ifdef STORM
  light *= 0.88;
#endif
  return ramp(light * (1.0 + ${BLACK_HOLE_SOUND_WATER.toFixed(2)} * uLoud), heat);
}

vec3 water(vec2 q, float px, float depth, float yw) {
  Waves wv = waves(q, depth, yw);
  float leg = sqrt(max(sq(RADIUS) - sq(yw), 0.0004));
  float slice = wv.w1 * 0.55 + wv.w2 * 0.45 + (wv.fine - 0.5) * 1.8;
  float broken = mix(1.0, 0.2 + 1.2 * smoothstep(-0.55, 0.75, slice), smoothstep(0.004, 0.05, depth));
  float fresnel = mix(0.8, 0.3, smoothstep(0.0, 0.34, depth));
  vec2 m = vec2(q.x + wv.dx, yw + max(depth * 0.66 + wv.dy, 0.0));
  // Pushed by the water's own wave, which at the horizon is the sky's. A thumbnail is never Very high or
  // Ultra, so this shader always has the wave.
  vec2 bent = lensPush(m, wv.swell);
  // The legs themselves would stand in the water as two hard posts: they are turned down.
  float posts = 1.0 - 0.82 * exp(-sq((abs(q.x) - leg) / 0.11));
  // What is left of the legs takes the ring's colour and bends with the whirlpool's flow.
  float post = exp(-sq((abs(q.x) - leg) / 0.11));
  float swirl = texture2D(uNoise, vec2(q.x * 1.7, depth * 3.5 - uTime * (6.0 / 240.0))).r - 0.5;
  bent.x += post * sign(q.x) * (swirl * 0.11 - depth * 0.55);
  vec3 mirrored = ring(bent, px * (1.8 + depth * 14.0), yw) * fresnel * broken * posts * 0.5;
  // The dark disc's rim, mirrored, would run down the water as a hard torn line: it dissolves
  // into a soft ragged edge as it leaves the horizon.
  float ragged = texture2D(uNoise, vec2(q.x * 2.1, depth * 7.0 - uTime * (18.0 / 240.0))).b - 0.5;
  float rim = smoothstep(-0.02, 0.15, length(bent) - RADIUS + ragged * 0.14);
  mirrored *= mix(1.0, rim, smoothstep(0.01, 0.09, depth));
  float grey = dot(mirrored, vec3(0.3, 0.55, 0.15));
  // Only its light is kept, in the water's own colour, and it dies away from the horizon.
  vec3 col = uMain * grey * exp(-depth * 9.0) * 0.5;
#ifdef STORM
  col += nebula(bent * 1.1) * fresnel * broken * smoothstep(RADIUS * 0.9, RADIUS * 1.2, length(bent)) * 0.9;
#endif
  col += whirlpool(q, px, depth, leg, wv) * mix(1.0, broken, 0.4) * smoothstep(0.0, 0.006, depth);

  // The light comes up out of the water just below the horizon, so that no white patch starts on a
  // straight line. At the legs it runs right up into the ring.
  float beside = abs(q.x) - leg - 0.012;
  float atLeg = exp(-sq(beside / (beside < 0.0 ? 0.02 : 0.03)));
  float inHole = 1.0 - smoothstep(leg - 0.07, leg + 0.01, abs(q.x));
  float fade = mix(smoothstep(0.0, 0.075 + 0.02 * inHole, depth), 1.0, atLeg);
  // The light here is far over white: it is rolled off first, or a faded patch would still be white.
  col *= (0.05 + 0.95 * fade) / (1.0 + max(col.r, max(col.g, col.b)) * 5.0 * (1.0 - fade));

  // The dark glossy sheen and the fine ripple lines.
  float line = smoothstep(0.55, 1.0, wv.w1 * 0.6 + wv.w3 * 0.5 + (wv.fine - 0.5));
  float under = exp(-sq(q.x / (RADIUS * 1.7)));
  col += uMain * (0.004 + 0.035 * line * (0.25 + under) * exp(-depth * 2.6));
  col += uDeep * 0.25;

  if (uSilStrength > 0.001) {
    vec4 s = shapeReflection(q.x, depth, yw, vec2(wv.dx * 0.8, wv.dy));
    float cover = min(s.a * uSilStrength * (0.65 + 0.35 * min(broken, 1.0)) * exp(-depth * 1.6) * 1.9, 1.0);
    col *= 1.0 - 0.7 * s.a * uSilStrength * exp(-depth * 2.0);
    col = mix(col, s.rgb * (0.65 + 0.3 * broken), cover * 0.85);
  }
  // The wake's crests and troughs show only in the light that is mirrored there.
  col *= max(1.0 + wv.glint * 1.3, 0.3);
  // On the black water, a faint line of the water's own colour.
  col += uMain * (max(wv.glint, 0.0) * 0.1);
  return col;
}

void main() {
  float unit = min(uRes.x, uRes.y);
  float px = 1.0 / unit;
  vec2 q = (gl_FragCoord.xy - uRes * uCentre) * px;
  float yw = HORIZON;
  float depth = yw - q.y;
  vec3 col = depth > 0.0 ? water(q, px, depth, yw) : sky(lensWarp(q), px, yw) * lensGain(q);
#ifndef TILE
  if (depth <= 0.0) col += veil(lensWarp(q));
#endif

  // Where the legs meet the water: a low mist that hides the joint, and the glow on the surface.
  float leg = sqrt(max(sq(RADIUS) - sq(yw), 0.0004));
  float away = abs(q.x) - leg;
  float drift = noise(vec2(q.x * 14.0 + 1.5 * sin(phase(3.0)), q.y * 40.0 - 2.0 * cos(phase(2.0))));
  // Short towards the middle, so that the black of the hole stays clean.
  float mist = exp(-sq((away - 0.012) / (away < 0.012 ? 0.02 : 0.075 + 0.03 * drift)) - sq(depth / (depth > 0.0 ? 0.04 : 0.036)));
  float glow = exp(-sq((away - 0.04) / (away < 0.04 ? 0.04 : 0.22)) - sq(depth / (depth > 0.0 ? 0.026 : 0.024)));
  // Behind the horizon only a little light mist, none across the hole.
  float behind = exp(-max(-depth, 0.0) / 0.028) * step(depth, 0.0) * smoothstep(-0.05, 0.05, away) * exp(-max(away, 0.0) / 0.3);
  float light = mist * (0.55 + 0.7 * drift) + glow * 0.45 + behind * 0.09 * drift;
  light += exp(-sq(depth / (1.2 * px + 0.001))) * (0.03 * smoothstep(-0.02, 0.06, away) + 0.5 * glow);
  // None of it above the water inside the hole, which stays black.
  light *= mix(smoothstep(-0.018, 0.002, away), 1.0, smoothstep(-0.006, 0.03, depth));
  col += ramp(light, mist * 0.4);
#ifdef STORM
  // Tongues of spray that curl up off the water beside the legs, never across the hole.
  if (depth < 0.0 && depth > -0.17 && away > -0.02 && away < 0.5) {
    float h = -depth;
    float curl = texture2D(uNoise, vec2(q.x * 1.3, h * 2.0 - uTime * (12.0 / 240.0))).r - 0.5;
    float lean = away - h * 0.9 + curl * 0.16;
    float side = q.x < 0.0 ? 0.0 : 0.47;
    float tongue = texture2D(uNoise, vec2(lean * 1.5 + side, h * 1.1 - uTime * (24.0 / 240.0))).b;
    float fibre = texture2D(uNoise, vec2(lean * 3.2 + curl * 0.6 + side, h * 1.3 - uTime * (48.0 / 240.0))).g;
    float top = 0.035 + 0.12 * sq(texture2D(uNoise, vec2(lean * 0.6 + side, 0.3 + uTime * (3.0 / 240.0))).r);
    float spray = smoothstep(0.4, 0.85, tongue) * (0.3 + 1.2 * sq(ridge(fibre)))
      * (1.0 - smoothstep(top * 0.25, top, h)) * smoothstep(0.0, 0.006, h)
      * smoothstep(-0.004, 0.04, away) * (1.0 - smoothstep(0.2, 0.5, away));
    col += ramp(spray * 0.75, 0.45);
  }
#endif
#ifndef TILE
  col += spaceCrest(q, depth, yw);
#endif
  gl_FragColor = vec4(min(col, vec3(12.0)), 1.0);
}
`;
