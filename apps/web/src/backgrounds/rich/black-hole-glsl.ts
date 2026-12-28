/** The GLSL the black hole's levels share: constants, uniforms, clock, noise, lens, water and reflection. */
import { SHADOW_EXTENT } from '../../objects/shadow.ts';
import { PALETTE_GLSL } from './palette.ts';

/** Seconds of the loop, and the most space ripples at once. */
export const PERIOD = 240;
/** Radius of the dark disc against the shorter side. */
export const RADIUS = 0.4;
/** Height of the horizon from the bottom, with the object in the middle of a wide screen. */
export const WATERLINE = 0.3;
export const SPACE_MOST = 4;
/** The cursor's wake: the most ripples kept, and the seconds each one lives. */
export const WAKE_MOST = 16;
export const WAKE_LIFE = 1.6;

/** What the fragment shaders of every level share: uniforms, clock and noise. */
export const HEAD_GLSL = /* glsl */ `
precision highp float;
${PALETTE_GLSL}
#define TAU 6.28318530718
#define EXTENT ${SHADOW_EXTENT.toFixed(2)}
#define RADIUS ${RADIUS.toFixed(2)}
// The horizon in screen units from the hole's centre, which it sits under.
#define HORIZON (-(0.5 - ${WATERLINE.toFixed(2)}))

uniform float uTime;
uniform float uLoud;
uniform vec2 uRes;
// The hole's centre, 0 to 1 from the left and from the bottom, pointer parallax included.
uniform vec2 uCentre;
// The pointer in screen units from the hole's centre, and how much of it is there.
uniform vec3 uPointer;
// The cursor's wake: x and depth where each ripple was born, its age and its strength.
uniform vec4 uWake[${WAKE_MOST}];
uniform int uWakeCount;
// Perspective of all flat water: how far a step of depth on screen goes along it.
#define SPACE_FLAT 2.6
// The object's centre (screen units from the hole's centre) and radius, and the bob.
uniform vec3 uShape;
uniform sampler2D uSil;
uniform vec2 uSilRot;
uniform float uSilBob;
uniform float uSilStrength;
uniform float uSilWhite;
uniform vec3 uObjMain;
uniform vec3 uObjBright;
uniform vec3 uObjHot;
/** Radians of \`cycles\` whole turns per loop. */
float phase(float cycles) {
  return uTime * cycles * (TAU / ${PERIOD.toFixed(1)});
}

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.103, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

`;

/**
 * "Space ripple": one spherical wave from the hole's centre. The sky (stars, nebula, wisps, gas), the
 * water and the crest line all take it from \`spaceWave\`, at the radius and width given here. A
 * thumbnail has none.
 */
export const LENS_GLSL = /* glsl */ `
#ifndef TILE
uniform vec2 uRip[${SPACE_MOST}]; // radius, strength
uniform int uRipCount;
#define SPACE_WIDTH 0.032
// How far the light is moved at the front.
#define SPACE_PUSH 0.026
// The crest line, about a twentieth of the ring's brightness.
#define SPACE_CREST 0.05

// The wave at radius r from the hole's centre: x the bell, y the signed pulse (ahead +, behind -).
vec2 spaceWave(float r, float width) {
  vec2 sum = vec2(0.0);
  for (int i = 0; i < ${SPACE_MOST}; i++) {
    if (i >= uRipCount) break;
    float k = (r - uRip[i].x) / width;
    sum += uRip[i].y * exp(-k * k) * vec2(1.0, k);
  }
  return sum;
}
// Radius of a point of the flat water from the hole's centre, which is -yw above the waterline.
float waterRadius(float x, float depth, float yw) {
  return sqrt(x * x + sq(max(depth, 0.0) * SPACE_FLAT) + sq(yw));
}
// The same at the horizon as in the sky, a little wider nearer the eye.
float spaceWidth(float depth) {
  return SPACE_WIDTH + 0.05 * max(depth, 0.0);
}
// q with its light taken from further in, by the bell of the wave.
vec2 lensPush(vec2 q, float bell) {
  float r = max(length(q), 1e-4);
  return q * (max(r - SPACE_PUSH * bell, 0.0) / r);
}
vec2 lensWarp(vec2 q) {
  return lensPush(q, spaceWave(length(q), SPACE_WIDTH).x);
}
// The light is moved, not added: what is spread over more of the screen gets fainter by as much.
float lensGain(vec2 q) {
  float r = max(length(q), 1e-4);
  vec2 w = spaceWave(r, SPACE_WIDTH);
  float slope = 1.0 + SPACE_PUSH * w.y * 2.0 / SPACE_WIDTH;
  return clamp(max(r - SPACE_PUSH * w.x, 0.0) / r * slope, 0.3, 1.7);
}
// A faint line on the front, the same one above and below the waterline.
vec3 spaceCrest(vec2 q, float depth, float yw) {
  float r = depth > 0.0 ? waterRadius(q.x, depth, yw) : length(q);
  float bell = spaceWave(r, spaceWidth(depth) * 0.5).x;
  // Not over the black disc.
  if (depth <= 0.0) bell *= smoothstep(RADIUS - 0.01, RADIUS + 0.02, r);
  return mix(uBright, uHot, 0.35) * (bell * SPACE_CREST);
}
#else
vec2 lensWarp(vec2 q) { return q; }
float lensGain(vec2 q) { return 1.0; }
#endif
`;

/** The water's surface at a point: how far the mirrored light is shaken, and the wave fields. */
export const WAVES_GLSL = /* glsl */ `
struct Waves {
  float dx, dy, wx, wz, w1, w2, w3, fine, calm, swell, wakeX, wakeY, glint;
};

// The slope of the cursor's ripples at a point of the water (xy), and their crests and troughs (z).
// Each is one main crest with a weaker one trailing, growing, widening and dying where it was born.
vec3 wake(float x, float depth) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < ${WAKE_MOST}; i++) {
    if (i >= uWakeCount) break;
    vec4 one = uWake[i];
    // Small near the horizon, large near the bottom.
    float near = one.y + 0.07;
    float age = one.z;
    vec2 e = vec2(x - one.x, (depth - one.y) * SPACE_FLAT);
    float l = length(e);
    // Never narrower than the pixels can draw.
    float width = max(near * (0.15 + 0.1 * age), 0.018);
    float k = (l - near * (0.12 + 0.62 * age)) / width;
    if (k > 1.8 || k < -3.6) continue;
    float env = exp(-k * k * (k < 0.0 ? 0.3 : 1.1));
    float left = 1.0 - age / ${WAKE_LIFE.toFixed(1)};
    float g = one.w * left * sqrt(left) * smoothstep(0.0, 0.12, age) * env;
    vec2 out1 = e / max(l, 0.01) * smoothstep(0.0, 0.03, l);
    // The push grows with the ripple's size, so that no bend is ever steep enough to fold.
    float slope = -sin(k * 2.2) * g * min(near, 0.3);
    // The surface tips towards and away from the eye; that is what moves a reflection most.
    sum += vec3(slope * out1.x, slope * (0.25 * sign(out1.y) + 0.75 * out1.y), cos(k * 2.2) * g);
  }
  // Where many meet they never add up to a hard line.
  return sum / (1.0 + 0.6 * abs(sum)) * smoothstep(0.004, 0.045, depth);
}

Waves waves(vec2 q, float depth, float yw) {
  // Perspective: waves are small and tight at the horizon, large and slow near the bottom.
  float wz = log(depth + 0.045);
  float wx = q.x / (depth + 0.13);
  float w1 = sin(wz * 34.0 + 2.0 * sin(wx * 2.7 + phase(29.0)) + phase(83.0));
  float w2 = sin(wz * 61.0 - wx * 4.3 + 1.5 * sin(wx * 6.1 - phase(37.0)) - phase(131.0));
  float w3 = sin(wz * 15.0 + wx * 1.4 + phase(53.0));
  float fine = noise(vec2(wx * 9.0 + sin(phase(19.0)) * 2.0, wz * 55.0 + cos(phase(23.0)) * 3.0));
  // Waves finer than the pixels can draw fade out near the horizon.
  float calm = smoothstep(0.003, 0.035, depth);
  float amp = (0.25 + 3.0 * depth) * calm;
  float dx = (w1 * 0.45 + w2 * 0.3 + w3 * 0.3 + (fine - 0.5) * 1.6) * 0.016 * amp;
  float dy = (w1 * 0.5 + w2 * 0.2 + w3 * 0.6) * 0.017 * amp;

  float wakeX = 0.0;
  float wakeY = 0.0;
  float glint = 0.0;
  if (uWakeCount > 0 && depth > 0.0) {
    vec3 w = wake(q.x, depth);
    wakeX = w.x * 0.042;
    wakeY = w.y * 0.046;
    dx += wakeX;
    dy += wakeY;
    glint = w.z;
  }
  float swell = 0.0;
#ifndef TILE
  // The space ripple crosses the water: the surface tips along the radius. No fade at the horizon.
  float r = waterRadius(q.x, depth, yw);
  vec2 wave = spaceWave(r, spaceWidth(depth));
  dx += wave.y * 0.05 * q.x / r;
  dy += wave.y * 0.036;
  swell = wave.x;
#endif
  return Waves(dx, dy, wx, wz, w1, w2, w3, fine, calm, swell, wakeX, wakeY, glint);
}
`;

/** The object's silhouette mirrored on the water: flipped, squashed to about half and rippled. */
export const SHAPE_GLSL = /* glsl */ `
vec4 shapeReflection(float x, float depth, float yw, vec2 ripple) {
  vec2 d = vec2(x, yw + depth / 0.55) - uShape.xy + ripple;
  d /= uShape.z;
  d.y -= uSilBob;
  vec2 q = vec2(uSilRot.x * d.x + uSilRot.y * d.y, uSilRot.x * d.y - uSilRot.y * d.x);
  if (max(abs(q.x), abs(q.y)) >= EXTENT) return vec4(0.0);
  float m = texture2D(uSil, q * (0.5 / EXTENT) + 0.5).r;
  float body = smoothstep(0.36, 0.72, m);
  vec3 c = mix(uObjMain, uObjBright, 0.65) * 1.2;
  c = mix(c, mix(uObjHot, vec3(0.62, 0.72, 0.9), 0.5) * 0.85, uSilWhite);
  return vec4(c, body);
}
`;

/**
 * "Light pulled away": a veil of the shape's light drawn off its outline inside the hole. From each
 * pixel it looks back along a logarithmic spiral for the silhouette, so all the light curls the same
 * way. \`uSwirl\` is signed: light further out left earlier, so it lags behind the object's turn
 * (positive for a clockwise one). The filaments lie on the same spiral and turn with the outline, so
 * that their drift outwards reads as trailing. A thumbnail has none.
 */
export const VEIL_GLSL = /* glsl */ `
#ifndef TILE
#define VEIL_TAPS 14
// How far back it looks, and how fast the light dies on the way.
#define VEIL_REACH 0.135
#define VEIL_FALL 0.036
// Each of the two flow phases lives this long; a whole number of them fits the loop.
#define VEIL_PHASE 12.0

uniform float uPresence;
uniform float uLoose;
uniform float uSwirl;

// Fine filaments that lie along the spiral (u is constant on it) and flow outward, broken up
// along their length so that they drift like smoke and never close into grooves.
float filaments(vec2 q, float u, float r, float clock) {
  // A slow large warp, so that neighbours part and meet.
  u += (noise(q * 11.0 + vec2(clock * 0.07, -clock * 0.05)) - 0.5) * 0.36;
  vec2 round1 = vec2(cos(u), sin(u));
  float v = r * 9.0 - clock * 0.22;
  float a = noise(round1 * 9.0 + vec2(v * 0.55, v * 0.3));
  float b = noise(round1 * 24.0 + vec2(v * 0.4, -v * 0.7) + 17.0);
  float patches = noise(round1 * 3.5 + vec2(-v * 0.9, v * 1.3) + 5.0);
  return clamp((a * 0.6 + b * 0.4 - 0.3) * 2.3, 0.0, 1.0) * (0.25 + 1.5 * sq(patches));
}

vec3 veil(vec2 q) {
  float rr = length(q) / RADIUS;
  float yw = HORIZON;
  // A shape without an outline of its own (the Mobius strip) sheds no light.
  if (uLoose > 0.5 || uPresence <= 0.0 || rr >= 1.02 || q.y <= yw) return vec3(0.0);
  vec2 d = q - uShape.xy - vec2(0.0, uSilBob * uShape.z);
  float r = max(length(d), 1e-4);
  float angle = atan(d.y, d.x);
  // An even dither: it hides the steps between the taps and shows no grain.
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float sum = 0.0;
  float total = 0.0;
  for (int i = 0; i < VEIL_TAPS; i++) {
    float back = (float(i) + jitter) * (VEIL_REACH / float(VEIL_TAPS));
    float weight = exp(-back / VEIL_FALL);
    total += weight;
    float at = r - back;
    if (at <= 0.01) continue;
    float a = angle + uSwirl * log(at / r);
    vec2 p = vec2(cos(a), sin(a)) * at / uShape.z;
    vec2 local = vec2(uSilRot.x * p.x + uSilRot.y * p.y, uSilRot.x * p.y - uSilRot.y * p.x);
    if (max(abs(local.x), abs(local.y)) >= EXTENT) continue;
    sum += weight * smoothstep(0.17, 0.55, texture2D(uSil, local * (0.5 / EXTENT) + 0.5).r);
  }
  // The last faint trace is cut, so that the hole stays black between the streams.
  float drawn = max(sum / total - 0.2, 0.0) * 1.25;
  if (drawn <= 0.002) return vec3(0.0);
  float u = angle - atan(uSilRot.y, uSilRot.x) - uSwirl * log(r);
  float t0 = mod(uTime, VEIL_PHASE);
  float t1 = mod(uTime + VEIL_PHASE * 0.5, VEIL_PHASE);
  float w0 = 1.0 - abs(t0 / VEIL_PHASE * 2.0 - 1.0);
  float silk = mix(filaments(q, u + 2.4, r, t1), filaments(q, u, r, t0), w0);
  silk /= sqrt(w0 * w0 + sq(1.0 - w0)) * 0.5 + 0.5;
  // Gone by the ring's inner edge, but for a few places where it runs into it.
  float far = noise(vec2(cos(u), sin(u)) * 3.0 + 31.0);
  float end = 1.0 - smoothstep(0.54 + 0.25 * far, 0.76 + 0.21 * far, rr);
  vec3 near = mix(uObjBright, uObjHot, 0.35);
  near = mix(near, vec3(0.62, 0.72, 0.9), uSilWhite);
  vec3 colour = mix(near, uBright, smoothstep(0.3, 0.9, rr));
  return colour * (drawn * sqrt(drawn) * (0.1 + silk) * end * 0.21 * smoothstep(0.0, 0.05, q.y - yw) * uPresence);
}
#endif
`;
