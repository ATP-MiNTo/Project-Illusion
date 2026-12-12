import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial, ShaderMaterial } from 'three';
import type { Shade, Shape } from '@pi/geometry';
import { FX_GLSL } from '../viewport/fx-glsl.ts';
import type { ObjectEnv } from './types.ts';

const SHADE_INDEX: Record<Shade, number> = { top: 0, left: 1, right: 2, dark: 3 };

/** Faces grow a hair so neighbouring faces overlap and no seam shows between them. */
const GROW = 0.0035;

const VERTEX = /* glsl */ `
attribute float aShade;
attribute float aPath;
varying float vShade;
varying float vPath;
varying vec2 vLocal;
void main() {
  vShade = aShade;
  vPath = aPath;
  vLocal = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
precision highp float;
#define TAU 6.28318530718
uniform vec3 uShade[4];
uniform vec3 uHighlight;
uniform float uHead;
uniform float uGlow;
uniform float uFxStrength;
uniform float uFxHue;
uniform float uFxRainbow;
uniform float uFxSoundHue;
uniform float uStar;
varying float vShade;
varying float vPath;
varying vec2 vLocal;
${FX_GLSL}
// White dwarf: the lightness of the four faces (top, left, right, dark) and how much colour stays.
const vec4 STAR_L = vec4(0.97, 0.9, 0.8, 0.66);
const float STAR_SAT = 0.75;
void main() {
  int idx = int(vShade + 0.5);
  // The rainbow flows along the route of the travelling light, or round the centre of the shape.
  float off = uGlow > 0.5 ? vPath * 0.8 : atan(vLocal.y, vLocal.x) / TAU;
  float hue = uFxHue + off;
  vec4 pick = step(abs(vec4(0.0, 1.0, 2.0, 3.0) - vShade), vec4(0.5));
  vec3 c = fxApply(uShade[idx], hue, uFxRainbow, uFxSoundHue, uFxStrength, uStar, dot(pick, STAR_L), STAR_SAT);
  float d = abs(fract(vPath - uHead + 0.5) - 0.5);
  float g = smoothstep(0.12, 0.0, d) * uGlow;
  if (g > 0.001) {
    vec3 hl = fxApply(uHighlight, hue, uFxRainbow, uFxSoundHue, uFxStrength, 0.0, 0.0, 1.0);
    c = mix(c, hl, g * 0.8);
  }
  gl_FragColor = vec4(c, 1.0);
}
`;

/** A corner whose miter point would sit further than this many GROW from the corner is bevelled. */
const MAX_MITER = 1.5;

/** A grown polygon: flat x, y pairs, and for each vertex the index of the original corner it came from. */
interface Grown {
  readonly pts: number[];
  readonly src: number[];
}

/**
 * Pushes the edges of a convex counter-clockwise polygon out by `amount`. A sharp corner gets two
 * vertices, one pushed along each edge normal (a bevel), instead of one long miter point: the long
 * point is a thin spike that rasterises as a stray pixel outside the silhouette. Every edge still
 * moves out by the full `amount`, so seams stay covered. Runs once at geometry build time.
 */
function grow(pts: readonly number[], amount: number): Grown {
  const n = pts.length / 2;
  const out: number[] = [];
  const src: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const p = (i + n - 1) % n;
    const q = (i + 1) % n;
    const x = pts[2 * i] ?? 0;
    const y = pts[2 * i + 1] ?? 0;
    const e0x = x - (pts[2 * p] ?? 0);
    const e0y = y - (pts[2 * p + 1] ?? 0);
    const e1x = (pts[2 * q] ?? 0) - x;
    const e1y = (pts[2 * q + 1] ?? 0) - y;
    const l0 = Math.hypot(e0x, e0y) || 1;
    const l1 = Math.hypot(e1x, e1y) || 1;
    // Outward normals of a counter-clockwise polygon point to the right of each edge.
    const n0x = e0y / l0;
    const n0y = -e0x / l0;
    const n1x = e1y / l1;
    const n1y = -e1x / l1;
    const d = 1 + n0x * n1x + n0y * n1y;
    // The miter point is `amount * sqrt(2 / d)` from the corner.
    if (d <= 2 / (MAX_MITER * MAX_MITER)) {
      out.push(x + n0x * amount, y + n0y * amount, x + n1x * amount, y + n1y * amount);
      src.push(i, i);
    } else {
      const k = amount / d;
      out.push(x + (n0x + n1x) * k, y + (n0y + n1y) * k);
      src.push(i);
    }
  }
  return { pts: out, src };
}

/** The faces of one shape in one geometry, in paint order. One draw call. */
export function buildShapeGeometry(shape: Shape): BufferGeometry {
  const positions: number[] = [];
  const shades: number[] = [];
  const paths: number[] = [];
  for (const face of shape.faces) {
    const { pts, src } = grow(face.pts, GROW);
    const n = pts.length / 2;
    for (let i = 1; i < n - 1; i += 1) {
      for (const k of [0, i, i + 1]) {
        positions.push(pts[2 * k] ?? 0, pts[2 * k + 1] ?? 0, 0);
        shades.push(SHADE_INDEX[face.shade]);
        paths.push(face.path?.[src[k] ?? 0] ?? 0);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('aShade', new BufferAttribute(new Float32Array(shades), 1));
  geometry.setAttribute('aPath', new BufferAttribute(new Float32Array(paths), 1));
  return geometry;
}

export interface ShapeMaterial {
  readonly material: ShaderMaterial;
  /** Position of the travelling light, 0 to 1. */
  readonly head: { value: number };
}

export function createShapeMaterial(env: ObjectEnv, glow: boolean): ShapeMaterial {
  const theme = env.theme;
  const head = { value: 0 };
  const material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uShade: { value: theme.shades },
      uHighlight: { value: theme.highlight },
      uHead: head,
      uGlow: { value: glow ? 1 : 0 },
      uFxStrength: env.fx.strengthObject,
      uFxHue: env.fx.hueObject,
      uFxRainbow: env.fx.rainbowObject,
      uFxSoundHue: env.fx.soundHueObject,
      uStar: env.star.face,
    },
    // Transparent only so it sorts with the shadow quad, which is painted first by `renderOrder`.
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  return { material, head };
}

/** A white silhouette of the shape, for the shadow. */
export function createSilhouette(geometry: BufferGeometry): Mesh {
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: 0xffffff, depthTest: false }));
  mesh.frustumCulled = false;
  return mesh;
}
