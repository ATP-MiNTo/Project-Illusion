/**
 * The Liquid finish: polished, watery reflections on the object's own surface. Shading depends on
 * a surface's normal, the screen position and time only, never on where a part is in space, so two
 * parts that meet on screen shade alike and the impossible joins stay closed. It writes display
 * values itself (filmic curve and gamma), for the 8 bit object layer.
 */
import { DoubleSide, FrontSide, ShaderMaterial, Vector4 } from 'three';
import type { IUniform, Vector3 } from 'three';
import { shapeCreases } from '@pi/geometry';
import type { Shape } from '@pi/geometry';
import { FILM_GLSL } from '../../backgrounds/rich/post.ts';
import { PALETTE_GLSL } from '../../backgrounds/rich/palette.ts';
import { TUNNEL_LOOP } from '../../backgrounds/rich/tunnel.ts';
import { FINISH_PERIOD } from './finish-fx.ts';
import type { FinishFx } from './finish-fx.ts';

/** The most crease pieces a flat shape may have (a test in packages/geometry holds it). */
const MAX_CREASES = 48;

export type LiquidKind = 'flat' | 'cube' | 'strip' | 'model';

const TAU = Math.PI * 2;

/** Radians a second of `cycles` whole turns per loop. */
const rate = (cycles: number): string => ((cycles * Math.PI * 2) / FINISH_PERIOD).toFixed(8);

const VERTEX = /* glsl */ `
uniform float uScreen;
varying vec2 vScreen;
varying vec2 vLocal;
varying vec3 vNormal;
varying vec3 vPos;
#ifdef FLAT
attribute float aShade;
varying float vShade;
#endif
#ifdef MODEL
attribute float tone;
varying float vTone;
#elif !defined(FLAT)
attribute vec4 aEdge;
varying vec4 vEdge;
#endif
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vScreen = world.xy * uScreen;
  vLocal = position.xy;
  vPos = position;
#ifdef FLAT
  vShade = aShade;
  // One normal per shade: three faces of a lit block. It turns with the body.
  vec3 n = aShade < 0.5 ? vec3(-0.408, 0.707, 0.577)
    : aShade < 1.5 ? vec3(0.816, 0.0, 0.577) : vec3(-0.408, -0.707, 0.577);
  vec2 turn = normalize(modelMatrix[0].xy);
  vNormal = vec3(turn.x * n.x - turn.y * n.y, turn.y * n.x + turn.x * n.y, n.z);
#else
  vNormal = normalMatrix * normal;
#endif
#ifdef MODEL
  vTone = tone;
#elif !defined(FLAT)
  vEdge = aEdge;
#endif
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FRAGMENT = /* glsl */ `
precision highp float;
#define TAU 6.28318530718
${PALETTE_GLSL}
${FILM_GLSL}
uniform float uTime;
uniform float uScroll;
uniform float uTunnel;
uniform float uStar;
uniform float uHole;
uniform float uHoleTime;
varying vec2 vScreen;
varying vec2 vLocal;
varying vec3 vNormal;
varying vec3 vPos;
#ifdef FLAT
uniform vec4 uCreases[${MAX_CREASES}];
uniform int uCreaseCount;
varying float vShade;
#endif
#ifdef CUBE
uniform vec3 uUp;
#ifndef MODEL
uniform vec3 uHead;
#endif
#endif
#ifdef MODEL
varying float vTone;
#elif !defined(FLAT)
varying vec4 vEdge;
#endif

// Slow waves across the screen, as on water seen from above.
vec2 water(vec2 p) {
  return vec2(
    sin(p.y * 7.0 + p.x * 3.0 + uTime * ${rate(43)}) + 0.6 * sin(p.x * 11.0 - p.y * 5.0 - uTime * ${rate(29)}),
    cos(p.x * 6.0 - p.y * 4.0 - uTime * ${rate(37)}) + 0.6 * cos(p.y * 9.0 + p.x * 6.0 + uTime * ${rate(23)})
  ) * 0.62;
}

// The ring tunnel as a face sees it: follow the reflected ray to the wall.
vec3 tunnelRoom(vec3 r, vec2 screen) {
  vec3 o = vec3(screen * 0.5, 0.0);
  float a = max(dot(r.xy, r.xy), 0.03);
  float b = dot(o.xy, r.xy);
  float c = dot(o.xy, o.xy) - 4.0;
  float h = (-b + sqrt(max(b * b - a * c, 0.0))) / a;
  float z = o.z + r.z * h;
  float along = (uScroll - z) / ${(TUNNEL_LOOP / 30).toFixed(2)};
  // Where a curved face squeezes the rings finer than it can draw, they fade to an even tone.
  float fine = smoothstep(0.03, 0.16, fwidth(along));
  float phase = fract(along);
  float band = smoothstep(0.02, 0.14, phase) * (1.0 - smoothstep(0.42, 0.54, phase));
  float rim = exp(-sq((phase - 0.08) * 24.0)) + exp(-sq((phase - 0.48) * 24.0));
  band = mix(band, 0.4, fine);
  rim *= 1.0 - fine;
  float fade = exp(-h * 0.11);
  vec3 wall = mix(uDeep * 0.5, uMain * 0.75, band) + uBright * rim * 1.3;
  float core = pow(max(-r.z, 0.0), 6.0);
  return wall * fade + uBright * core * 1.6 + uMid * pow(max(r.y, 0.0), 3.0);
}

// A dark studio with a few long soft lights.
vec3 studioRoom(vec3 r) {
  vec3 c = uDeep * 0.7;
  c += uBright * exp(-sq((r.y - 0.45 - 0.14 * sin(uTime * ${rate(9)})) * 4.0)) * 0.9;
  c += uMain * exp(-sq((r.x + 0.55 + 0.1 * sin(uTime * ${rate(5)})) * 3.5)) * 0.7;
  c += uHot * exp(-sq((r.x - 0.6 - 0.18 * sin(uTime * ${rate(7)})) * 9.0)) * 0.55;
  return c;
}

// The black hole as a face sees it: a blazing ring of streaks round a black centre, over water.
// The place on screen is mixed in, so that the ring runs as one curve across flat faces.
vec3 holeRoom(vec3 r, vec2 screen) {
  float t = uHoleTime * ${(TAU / FINISH_PERIOD).toFixed(8)};
  vec2 q = r.xy * 0.42 + screen * 0.95;
  bool below = q.y < -0.3;
  // Under the horizon the ring is mirrored, shaken by ripples.
  if (below) q = vec2(q.x + 0.05 * sin(q.y * 38.0 + t * 90.0), -0.6 - q.y);
  float d = length(q);
  float x = d - 0.62;
  float ring = smoothstep(-0.1, 0.01, x) * exp(-max(x, 0.0) * 8.0);
  float turn = d > 1e-4 ? atan(q.y, q.x) : 0.0;
  float streak = 0.55 + 0.45 * sin(turn * 7.0 + d * 30.0 - t * 40.0) * sin(turn * 3.0 - d * 47.0 + t * 24.0);
  float outer = pow(0.5 + 0.5 * sin(d * 52.0 + turn * 2.0 - t * 60.0), 6.0) * step(0.0, x) * exp(-max(x, 0.0) * 3.0);
  vec3 c = uDeep * 0.12 + mix(uBright, uHot, ring) * ring * streak * 3.2 + uBright * outer * 0.9;
  if (below) c *= 0.3 + 0.3 * sq(sin(q.y * 46.0 - t * 70.0));
  return c + uHot * exp(-sq((r.y * 0.42 + screen.y * 0.95 + 0.3) * 30.0)) * 0.8;
}

void main() {
  vec3 n = normalize(vNormal);
  if (n.z < 0.0) n = -n;
  vec2 screen = vScreen;
  vec2 wave = water(screen);
  // A fake lens: the view ray spreads across the screen, so flat faces get moving gradients.
  vec3 view = normalize(vec3(-(screen + wave * 0.07) * 0.75, 1.0));
  vec3 r = reflect(-view, n);

  // The three tones of the classic shape, lightest to darkest.
  vec3 light = mix(mix(uMain, uBright, 0.8) * 0.9, mix(uBright, uHot, 0.4) * 0.8, uTunnel);
  vec3 middle = mix(uMain * 0.66, mix(uMain, uBright, 0.35) * 0.7, uTunnel);
  vec3 low = mix(uMid * 0.42, uMid * 0.75, uTunnel);
#ifdef FLAT
  vec3 base = vShade < 0.5 ? light : vShade < 1.5 ? middle : vShade < 2.5 ? low : uMid * 0.3;
#else
#ifdef CUBE
  float up = dot(n, uUp);
  vec3 base = mix(middle, low, smoothstep(-0.3, 0.3, n.x));
  base = mix(base, light, smoothstep(0.55, 0.85, up));
  base = mix(base, uMid * 0.3, (1.0 - smoothstep(-0.5, 0.1, up)) * 0.8);
#else
  float k = dot(n, normalize(vec3(-0.45, 0.6, 0.66))) * 0.5 + 0.5;
  vec3 base = mix(middle, low, 1.0 - smoothstep(0.3, 0.6, k));
  base = mix(base, light, smoothstep(0.62, 0.92, k));
  float side = 1.0 - abs(n.z);
  base = mix(base, uMid * 0.3, side * side * 0.4);
#endif
#endif
#ifdef MODEL
  // The file's dark parts stay dark and its glowing ones bright; both still reflect.
  if (vTone > 1.5) base = mix(uBright, uHot, 0.6);
  else if (vTone > 0.5) base = uMid * 0.3;
#endif
  float weight = clamp(dot(base, vec3(0.333)) * 2.0, 0.0, 1.0);
  base *= 1.0 + 0.3 * clamp(screen.y - screen.x * 0.35, -1.0, 1.0);

  float fresnel = 0.3 + 0.7 * pow(max(1.0 - abs(dot(n, view)), 0.0), 3.0);
  vec3 room = mix(studioRoom(r), tunnelRoom(r, screen), uTunnel);
  if (uHole > 0.0) room = mix(room, holeRoom(r, screen), uHole);
  vec3 col = base * (1.0 - 0.3 * uHole) + room * fresnel * mix(mix(0.6, 0.55, uTunnel), 1.25, uHole);

  // Curved reflections that slide through the faces: the tunnel's rings, or ripples of light.
  vec2 bent = screen + n.xy * 0.8 + wave * 0.055;
  float travel = mix(uTime * ${(48 / FINISH_PERIOD).toFixed(6)}, uScroll / ${(TUNNEL_LOOP / 30).toFixed(2)}, uTunnel);
  float arc = fract(length(bent) * 2.1 - travel);
  col += uHot * exp(-sq((arc - 0.5) * 9.0)) * (0.06 + 0.2 * weight);
  col += uBright * exp(-sq((arc - 0.72) * 5.0)) * 0.12;
  // A broad glassy sheen that drifts across.
  float sheen = sin(dot(screen + wave * 0.09, vec2(5.2, 3.4)) - uTime * ${rate(33)});
  col += uHot * pow(max(sheen, 0.0), 8.0) * (0.05 + 0.2 * weight);

  // Your own model has too many small folds for crease lines.
#ifndef MODEL
#ifdef FLAT
  float d = 10.0;
  for (int i = 0; i < ${MAX_CREASES}; i++) {
    if (i >= uCreaseCount) break;
    vec2 a = uCreases[i].xy;
    vec2 ab = uCreases[i].zw - a;
    vec2 ap = vLocal - a;
    float along = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
    d = min(d, length(ap - ab * along));
  }
#else
  float d = min(min(vEdge.x, vEdge.y), min(vEdge.z, vEdge.w));
#endif
  float w = max(0.008, fwidth(d) * 1.3);
  float line = 1.0 - smoothstep(w * 0.35, w, d);
  float sweep = 0.55 + 0.45 * sin(screen.x * 2.3 + screen.y * 1.7 - uTime * ${rate(27)});
  col += uHot * line * (0.35 + 0.55 * sweep * sweep);
  col += uBright * exp(-d * 28.0) * 0.06;
#ifdef CUBE
  col += uHot * (1.0 - smoothstep(0.0, 0.28, distance(vPos, uHead))) * 0.55;
#endif
#endif

  vec3 shown = pow(film(col * 0.95), vec3(1.0 / 2.2));
  // White dwarf: the whole body turns pale, keeping its shading.
  float grey = dot(shown, vec3(0.2126, 0.7152, 0.0722));
  shown = mix(shown, vec3(0.93, 0.96, 1.0) * (0.55 + 0.45 * sqrt(grey)), uStar * 0.85);
  gl_FragColor = vec4(shown, 1.0);
}
`;

export interface LiquidExtras {
  /** Flat shapes: the shape, for its creases. */
  readonly shape?: Shape;
  /** The cube and your own model: the up direction in view space. The cube: its travelling light. */
  readonly up?: Vector3;
  readonly head?: Vector3;
}

export function createLiquidMaterial(
  fx: FinishFx,
  kind: LiquidKind,
  extras: LiquidExtras = {},
): ShaderMaterial {
  const uniforms: Record<string, IUniform> = {
    ...fx.palette.uniforms,
    uTime: fx.time,
    uScroll: fx.scroll,
    uTunnel: fx.tunnel,
    uHole: fx.hole,
    uHoleTime: fx.holeTime,
    uScreen: fx.screen,
    uStar: fx.star,
  };
  if (extras.shape) {
    const creases = shapeCreases(extras.shape).slice(0, MAX_CREASES);
    uniforms.uCreaseCount = { value: creases.length };
    uniforms.uCreases = {
      value: Array.from({ length: MAX_CREASES }, (_, i) =>
        new Vector4().fromArray([...(creases[i] ?? [0, 0, 0, 0])]),
      ),
    };
  }
  if (extras.up) uniforms.uUp = { value: extras.up };
  if (extras.head) uniforms.uHead = { value: extras.head };
  return new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    // Your own model is shaded as the cube, with no light to travel and no creases.
    defines: {
      flat: { FLAT: '' },
      cube: { CUBE: '' },
      strip: { STRIP: '' },
      model: { CUBE: '', MODEL: '' },
    }[kind],
    uniforms,
    side: kind === 'cube' ? FrontSide : DoubleSide,
    // The flat shapes paint in face order and sort with their shadow by render order.
    transparent: kind === 'flat',
    depthTest: kind !== 'flat',
    depthWrite: kind !== 'flat',
  });
}
