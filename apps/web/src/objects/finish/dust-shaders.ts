import { MOBIUS_HALF_WIDTH, MOBIUS_SCALE } from '@pi/geometry';
import { FILM_GLSL } from '../../backgrounds/rich/post.ts';
import { PALETTE_GLSL } from '../../backgrounds/rich/palette.ts';
import { FINISH_PERIOD } from './finish-fx.ts';

/** Whole cycles a loop: particle lives run about 5 to 8 seconds, on the strip 8 to 14. */
const LIVES_FEWEST = 30;
const LIVES_SPREAD = 18;
const STRIP_LIVES_FEWEST = 17;
const STRIP_LIVES_SPREAD = 12;

/** Radians a second of `cycles` whole turns per loop. */
const rate = (cycles: number): string => ((cycles * Math.PI * 2) / FINISH_PERIOD).toFixed(8);

/**
 * One particle. `position` is in the sample's own space and `uPose` puts it in the object's units,
 * so the dust follows the turn, swivel and bob. For the strip `position` is (u, v) along and across.
 */
export const DUST_VERTEX = /* glsl */ `
#define TAU 6.28318530718
#ifdef STRIP
// The strip hides what is behind it. Its particles are drawn this much nearer (object units, depth
// only), so a sprite on the surface it lies on is never cut by it, even at a grazing angle.
#define LIFT 0.04
#define LIVES_FEWEST ${STRIP_LIVES_FEWEST.toFixed(1)}
#define LIVES_SPREAD ${STRIP_LIVES_SPREAD.toFixed(1)}
#else
#define LIFT 0.0
#define LIVES_FEWEST ${LIVES_FEWEST.toFixed(1)}
#define LIVES_SPREAD ${LIVES_SPREAD.toFixed(1)}
#endif
attribute vec4 aInfo; // tone, kind, two random bytes
#ifndef STRIP
attribute vec3 aFlow;
#endif
#ifdef SOLID
attribute vec4 aNormal;
uniform vec3 uUp;
#endif
uniform mat4 uPose;
uniform float uTime;
uniform float uPhase;
uniform float uSize;
uniform float uLight;
uniform float uStar;
uniform float uSense;
${PALETTE_GLSL}
varying vec3 vColour;

// Divergence free noise built from sines: cheap, smooth and periodic over the loop.
vec3 curl(vec3 p) {
  return vec3(
    sin(p.y * 2.3 + uTime * ${rate(27)}) + cos(p.z * 3.1 - uTime * ${rate(15)}),
    sin(p.z * 2.7 - uTime * ${rate(19)}) + cos(p.x * 2.1 + uTime * ${rate(23)}),
    sin(p.x * 2.9 + uTime * ${rate(11)}) + cos(p.y * 2.5 - uTime * ${rate(31)})
  ) * 0.5;
}

#ifdef STRIP
vec3 strip(float u, float v, out vec3 n) {
  float c = cos(u * 0.5);
  float s = sin(u * 0.5);
  float cu = cos(u);
  float su = sin(u);
  float r = 1.0 + v * c;
  vec3 du = vec3(-r * su - v * 0.5 * s * cu, r * cu - v * 0.5 * s * su, v * 0.5 * c);
  vec3 dv = vec3(c * cu, c * su, s);
  n = normalize(cross(du, dv));
  return vec3(r * cu, r * su, v * s) * ${MOBIUS_SCALE.toFixed(6)};
}
#endif

void main() {
  float tone = aInfo.x;
  float kind = aInfo.y;
  float r1 = aInfo.z / 256.0;
  float r2 = aInfo.w / 256.0;
  bool wisp = kind > 1.5 && kind < 2.5;
  bool rim = kind > 0.5 && kind < 1.5;
  float cycles = floor(LIVES_FEWEST + r2 * LIVES_SPREAD);
  float life = fract(uTime * cycles / ${FINISH_PERIOD.toFixed(1)} + r1);
  float alpha = 1.0;
  float size = 0.75 + r2 * 0.55;
  vec3 colour;
  vec3 p;

#ifdef STRIP
  // Along the strip for ever: each runs a whole number of double turns a loop. Mostly 2 on the
  // surface (0.10 rad a second) and 3 in the bright lanes (0.16), with a few one faster.
  float laps = tone > 0.5 ? 3.0 + step(0.9, r1) : 2.0 + step(0.83, r2);
  float u = mod(position.x + uTime * laps * ${((4 * Math.PI) / FINISH_PERIOD).toFixed(8)}, 2.0 * TAU);
  float v = position.y * ${MOBIUS_HALF_WIDTH.toFixed(2)};
  vec3 n;
  vec3 q = strip(u, v, n);
  q += n * (r1 - 0.5) * 0.012;
  if (wisp) q += (curl(q * 1.6 + r1 * 0.4) * 0.3 + n * (r2 - 0.5) * 0.25) * life * life;
  p = (uPose * vec4(q, 1.0)).xyz;
  n = normalize(mat3(uPose) * n);
  if (n.z < 0.0) n = -n;
  vec3 key = normalize(vec3(-0.5, 0.75, 0.55));
  float diffuse = max(dot(n, key), 0.0);
  float spec = pow(max(dot(n, normalize(key + vec3(0.0, 0.0, 1.0))), 0.0), 18.0);
  float front = smoothstep(-0.75, 0.75, p.z);
  float band = 0.5 + 0.5 * cos(position.y * 9.42478);
  colour = mix(uMid * 0.7, uMain, diffuse) + uBright * diffuse * diffuse * 0.65 + uHot * spec * 0.8;
  colour *= 0.5 + 0.5 * band;
  if (rim) colour = mix(uBright, uHot, 0.3 + diffuse * 0.5) * 1.35;
  else if (tone > 0.5) colour = mix(uMain, uBright, diffuse) * (0.55 + 0.45 * diffuse);
  colour *= 0.25 + 0.75 * front;
#else
  vec3 q = position;
  if (!wisp) {
    // A short drift along the face or edge, faded in and out, so the shape streams and stays crisp.
    q += aFlow * (life - 0.5);
    alpha = smoothstep(0.0, 0.18, life) * smoothstep(1.0, 0.82, life) * 1.2;
  }
#ifdef SOLID
  vec3 n = normalize(mat3(uPose) * aNormal.xyz);
#ifdef MODEL
  // A file may wind a face inwards: take the side that is seen.
  float seen = n.z < 0.0 ? -1.0 : 1.0;
  n *= seen;
  q += aNormal.xyz * 0.006 * seen;
#else
  // Just off the surface, so the depth test keeps it.
  q += aNormal.xyz * 0.006;
#endif
#endif
  p = (uPose * vec4(q, 1.0)).xyz;
  float level = tone < 0.5 ? 1.0 : tone < 1.5 ? 0.42 : tone < 2.5 ? 0.14 : 0.08;
#ifdef SOLID
  float up = dot(n, uUp);
  level = mix(0.42, 0.14, smoothstep(-0.3, 0.3, n.x));
  level = mix(level, 1.0, smoothstep(0.55, 0.85, up));
  level = mix(level, 0.08, (1.0 - smoothstep(-0.5, 0.1, up)) * 0.8);
#ifdef MODEL
  // The file's dark parts.
  if (tone > 0.5 && tone < 1.5) level = 0.08;
#else
  if (n.z < -0.05) alpha = 0.0;
#endif
#endif
  float shimmer = 0.8 + 0.2 * sin(p.x * 9.0 + p.y * 7.0 - uTime * ${rate(61)});
  // Bands of light that stream across the faces.
  float stream = pow(max(sin(dot(p.xy, vec2(4.1, 2.9)) - uTime * ${rate(47)}), 0.0), 6.0);
  colour = mix(uMid * 0.85, uBright * 1.05, smoothstep(0.08, 1.0, level)) * (shimmer + stream * 0.5);
  if (rim) colour = mix(uBright, uHot, 0.45) * 1.25 * shimmer;
#ifdef MODEL
  // The file's glowing parts.
  if (tone > 1.5) colour = mix(uBright, uHot, 0.45) * 1.25 * shimmer;
#endif
#endif

  if (wisp) {
    // Leaves the shape, drifts and fades.
    float w = life;
#ifndef STRIP
    p.xy += normalize(p.xy + vec2(1e-4)) * w * w * 0.16;
    p += curl(p * 2.3 + r1 * 3.0) * w * w * 0.16;
#endif
    colour = mix(uBright, uMain, w) * 1.1;
    alpha = (1.0 - w) * smoothstep(0.0, 0.15, w);
  }
  if (kind > 2.5) {
    colour = uHot * (1.2 + 0.5 * sin(uTime * ${rate(50)} + r1 * 90.0));
    size = 2.1;
  }

  // Dissolve into a spiral and settle back into the same shape. The sweep starts at the bottom and
  // runs up both sides to the top, so neighbours always leave together and no edge shows.
  if (uPhase > 0.0) {
    float turn = 1.0 - abs(2.0 * fract(atan(p.y, p.x + 1e-5) / TAU + 0.25) - 1.0);
    float m = clamp(uPhase * 1.9 - turn * 0.5 - r1 * 0.4, 0.0, 1.0);
    m = m * m * (3.0 - 2.0 * m);
    float swirl = sin(3.14159265 * m);
    if (swirl > 0.0) {
      // Mid way the cloud is a flat spiral of three arms round an open eye.
      float radius = mix(length(p.xy), 0.28 + r2 * r2 * 1.05, swirl * 0.85);
      float angle = atan(p.y, p.x + 1e-5) + uSense * swirl * (2.6 - radius * 1.4);
      float arm = angle * 3.0 + uSense * (radius * 7.0 - uTime * ${rate(23)});
      angle -= sin(arm) * 0.29 * swirl;
      vec3 away = vec3(cos(angle) * radius, sin(angle) * radius, p.z * (1.0 - swirl * 0.8));
      away += curl(away * 2.6 + r1 * 0.2) * swirl * 0.07;
      p = mix(p, away, smoothstep(0.0, 0.12, swirl));
      // In front of the object's own hidden-surface shell while it flies.
      p.z = mix(p.z, 1.6, step(0.03, swirl));
      colour = mix(colour, mix(uMain, uHot, r2 * r2), swirl * 0.6) * (1.0 - swirl * 0.2);
      alpha = mix(alpha, max(alpha, 0.8), swirl);
    }
  }

  // White dwarf: the dust turns white and keeps its shading.
  float grey = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  colour = mix(colour, vec3(0.82, 0.9, 1.0) * (0.3 + grey * 1.3), uStar * 0.9);

  gl_Position = projectionMatrix * viewMatrix * vec4(p.xy, p.z + LIFT, 1.0);
  float px = uSize * size;
  gl_PointSize = max(px, 1.0);
  // Under a pixel: the same light over the one pixel drawn.
  alpha *= min(px * px, 1.0);
  vColour = colour * alpha * uLight;
}
`;

export const DUST_FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vColour;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = 1.0 - smoothstep(0.45, 1.0, d);
  gl_FragColor = vec4(vColour * a, 1.0);
}
`;

export const DUST_COMPOSITE_VERTEX = /* glsl */ `
uniform vec4 uRect;
varying vec2 vUv;
void main() {
  // One triangle over twice the box; the fragments outside it are dropped.
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(mix(uRect.xy, uRect.zw, vUv), 0.0, 1.0);
}
`;

/** The dust and its glow, filmic and gamma, as premultiplied light over the background. */
export const DUST_COMPOSITE = /* glsl */ `
precision highp float;
uniform sampler2D uTex;
uniform sampler2D uGlow;
uniform float uBloom;
uniform float uExposure;
varying vec2 vUv;
${FILM_GLSL}
void main() {
  if (vUv.x > 1.0 || vUv.y > 1.0) discard;
  vec3 c = texture2D(uTex, vUv).rgb + texture2D(uGlow, vUv).rgb * uBloom;
  vec2 q = abs(vUv - 0.5) * 2.0;
  c *= uExposure * (1.0 - smoothstep(0.86, 1.0, max(q.x, q.y)));
  c = pow(film(c), vec3(1.0 / 2.2));
  float cover = clamp(max(c.r, max(c.g, c.b)) * 0.9, 0.0, 1.0);
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  c += (n - 0.5) / 255.0 * step(0.002, cover);
  gl_FragColor = vec4(c, cover);
}
`;
