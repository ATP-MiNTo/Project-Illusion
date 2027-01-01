/**
 * What the shape finishes need from the geometry: the true edges of a flat impossible shape, the
 * crease distances of the frame box, and the particle samplers of the dust finish. Pure.
 */
import type { FrameBoxMesh } from './cube.ts';
import { HALF_WIDTH, SCALE } from './mobius.ts';
import type { Face, Shade, Shape } from './types.ts';

const SHADE_INDEX: Record<Shade, number> = { top: 0, left: 1, right: 2, dark: 3 };
const EPS = 1e-6;
/** How far either side of an edge the visible tone is read. */
const PROBE = 2e-3;

/** A straight piece of edge: x0, y0, x1, y1. */
export type Segment = readonly [number, number, number, number];

function inside(pts: readonly number[], x: number, y: number): boolean {
  for (let i = 0; i < pts.length; i += 2) {
    const ax = pts[i] as number;
    const ay = pts[i + 1] as number;
    const bx = pts[(i + 2) % pts.length] as number;
    const by = pts[(i + 3) % pts.length] as number;
    if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) < -1e-9) return false;
  }
  return true;
}

/** The tone seen at a point: the shade of the last painted face over it, -1 for none. */
function toneAt(faces: readonly Face[], x: number, y: number): number {
  for (let i = faces.length - 1; i >= 0; i -= 1) {
    const face = faces[i] as Face;
    if (inside(face.pts, x, y)) return SHADE_INDEX[face.shade];
  }
  return -1;
}

function edgesOf(pts: readonly number[]): Segment[] {
  const out: Segment[] = [];
  for (let i = 0; i < pts.length; i += 2) {
    out.push([
      pts[i] as number,
      pts[i + 1] as number,
      pts[(i + 2) % pts.length] as number,
      pts[(i + 3) % pts.length] as number,
    ]);
  }
  return out;
}

/** Where along `s` (0 to 1) another segment crosses it or starts on it. */
function cuts(s: Segment, others: readonly Segment[]): number[] {
  const [ax, ay, bx, by] = s;
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  const out = [0, 1];
  for (const [cx, cy, ex, ey] of others) {
    const fx = ex - cx;
    const fy = ey - cy;
    const cross = dx * fy - dy * fx;
    if (Math.abs(cross) > EPS) {
      const t = ((cx - ax) * fy - (cy - ay) * fx) / cross;
      const u = ((cx - ax) * dy - (cy - ay) * dx) / cross;
      if (t > EPS && t < 1 - EPS && u > -1e-3 && u < 1 + 1e-3) out.push(t);
    }
    for (const [px, py] of [
      [cx, cy],
      [ex, ey],
    ] as const) {
      const t = ((px - ax) * dx + (py - ay) * dy) / length2;
      const off = Math.abs((px - ax) * dy - (py - ay) * dx) / Math.sqrt(length2);
      if (off < 1e-4 && t > EPS && t < 1 - EPS) out.push(t);
    }
  }
  return out.sort((a, b) => a - b);
}

/** Joins pieces that lie on one line and touch or overlap. */
function merge(segments: readonly Segment[]): Segment[] {
  const out: [number, number, number, number][] = segments.map((s) => [...s]);
  for (let joined = true; joined;) {
    joined = false;
    for (let i = 0; i < out.length && !joined; i += 1) {
      const a = out[i] as [number, number, number, number];
      const dx = a[2] - a[0];
      const dy = a[3] - a[1];
      const length = Math.hypot(dx, dy);
      const along = (x: number, y: number): number => ((x - a[0]) * dx + (y - a[1]) * dy) / length;
      const off = (x: number, y: number): number =>
        Math.abs((x - a[0]) * dy - (y - a[1]) * dx) / length;
      for (let j = i + 1; j < out.length; j += 1) {
        const b = out[j] as [number, number, number, number];
        if (off(b[0], b[1]) > 1e-4 || off(b[2], b[3]) > 1e-4) continue;
        const t0 = along(b[0], b[1]);
        const t1 = along(b[2], b[3]);
        const low = Math.min(t0, t1);
        const high = Math.max(t0, t1);
        if (low > length + 1e-4 || high < -1e-4) continue;
        const from = Math.min(0, low) / length;
        const to = Math.max(length, high) / length;
        out[i] = [a[0] + dx * from, a[1] + dy * from, a[0] + dx * to, a[1] + dy * to];
        out.splice(j, 1);
        joined = true;
        break;
      }
    }
  }
  return out;
}

/**
 * The edges the eye sees on a flat shape: the pieces of face edges where the tone differs from one
 * side to the other. Where one tone carries on (a split beam, the impossible join) there is none,
 * so a line drawn along these never gives the trick away.
 */
export function shapeCreases(shape: Shape): Segment[] {
  const all = shape.faces.flatMap((f) => edgesOf(f.pts));
  const out: Segment[] = [];
  for (const s of all) {
    const [ax, ay, bx, by] = s;
    const length = Math.hypot(bx - ax, by - ay);
    if (length < 1e-4) continue;
    const nx = (-(by - ay) / length) * PROBE;
    const ny = ((bx - ax) / length) * PROBE;
    const at = cuts(s, all);
    for (let i = 0; i + 1 < at.length; i += 1) {
      const t0 = at[i] as number;
      const t1 = at[i + 1] as number;
      if (t1 - t0 < 1e-4) continue;
      const x = ax + (bx - ax) * ((t0 + t1) / 2);
      const y = ay + (by - ay) * ((t0 + t1) / 2);
      if (toneAt(shape.faces, x + nx, y + ny) === toneAt(shape.faces, x - nx, y - ny)) continue;
      out.push([
        ax + (bx - ax) * t0,
        ay + (by - ay) * t0,
        ax + (bx - ax) * t1,
        ay + (by - ay) * t1,
      ]);
    }
  }
  return merge(out);
}

type V3 = readonly [number, number, number];

/** The four corners of quad `q` of the frame box. */
function quadCorners(mesh: FrameBoxMesh, q: number): V3[] {
  return [0, 1, 2, 3].map((k) => {
    const i = (q * 4 + k) * 3;
    return [mesh.positions[i] ?? 0, mesh.positions[i + 1] ?? 0, mesh.positions[i + 2] ?? 0];
  });
}

function quadNormal(mesh: FrameBoxMesh, q: number): V3 {
  const i = q * 12;
  return [mesh.normals[i] ?? 0, mesh.normals[i + 1] ?? 0, mesh.normals[i + 2] ?? 0];
}

/** For each quad, which of its four edges is a fold (not shared with a quad facing the same way). */
export function boxCreases(mesh: FrameBoxMesh): boolean[][] {
  const quads = mesh.positions.length / 12;
  const name = (p: V3): string => p.map((v) => v.toFixed(5)).join(',');
  const keys: string[][] = [];
  const seen = new Map<string, number>();
  for (let q = 0; q < quads; q += 1) {
    const c = quadCorners(mesh, q);
    const normal = quadNormal(mesh, q).join(',');
    keys.push(
      c.map((a, k) => {
        const ends = [name(a), name(c[(k + 1) % 4] as V3)].sort().join('|');
        const key = `${normal}|${ends}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
        return key;
      }),
    );
  }
  return keys.map((edges) => edges.map((key) => seen.get(key) === 1));
}

/**
 * Per vertex, the distance to each of the four edges of its quad (a large number where the edge is
 * no fold). Interpolated over a rectangle these are exact, so a shader finds the nearest fold.
 */
export function boxEdgeDistances(mesh: FrameBoxMesh): Float32Array {
  const creases = boxCreases(mesh);
  const out = new Float32Array(creases.length * 16);
  creases.forEach((fold, q) => {
    const c = quadCorners(mesh, q);
    for (let v = 0; v < 4; v += 1) {
      for (let e = 0; e < 4; e += 1) {
        const a = c[e] as V3;
        const b = c[(e + 1) % 4] as V3;
        const p = c[v] as V3;
        const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
        const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]] as const;
        const length = Math.hypot(...ab) || 1;
        const cross = Math.hypot(
          ap[1] * ab[2] - ap[2] * ab[1],
          ap[2] * ab[0] - ap[0] * ab[2],
          ap[0] * ab[1] - ap[1] * ab[0],
        );
        out[(q * 4 + v) * 4 + e] = fold[e] ? cross / length : 9;
      }
    }
  });
  return out;
}

/**
 * For each vertex of `buildMobius`, the distance to the strip's rim, in the first of four numbers
 * (the others are large), so it is read like the box's distances.
 */
export function mobiusEdgeDistances(segmentsU: number, segmentsV: number): Float32Array {
  const rows = segmentsV + 1;
  const out = new Float32Array((segmentsU + 1) * rows * 4).fill(9);
  for (let i = 0; i < out.length; i += 4) {
    const across = ((i / 4) % rows) / segmentsV - 0.5;
    out[i] = (0.5 - Math.abs(across)) * 2 * HALF_WIDTH * SCALE;
  }
  return out;
}

/** What a dust particle is. */
export const DUST_SURFACE = 0;
export const DUST_RIM = 1;
export const DUST_WISP = 2;
export const DUST_SPARK = 3;

/** A quad particles are scattered over. `tone` is the shade index. */
export interface DustQuad {
  readonly corners: readonly V3[];
  readonly normal: V3;
  readonly tone: number;
}

export interface DustEdge {
  readonly a: V3;
  readonly b: V3;
  readonly normal: V3;
}

export interface DustShape {
  readonly quads: readonly DustQuad[];
  readonly edges: readonly DustEdge[];
  /** Every face looks at the viewer, so no directions are kept for the particles. */
  readonly flat?: boolean;
  /** True where a point of quad `index` is painted over, so no particle may sit there. */
  covered?(index: number, x: number, y: number): boolean;
}

/** The sample data of the dust: flat arrays, ready for the graphics card. */
export interface DustParticles {
  /** Three per particle. */
  readonly position: Float32Array;
  /**
   * The way a particle drifts over one life, three per particle, centred on `position`. Absent on
   * the strip, whose shader moves its particles.
   */
  readonly flow?: Float32Array;
  /** Surface direction, four per particle as signed bytes (the fourth is unused). Solids only. */
  readonly normal?: Int8Array;
  /** Tone, kind and two random bytes per particle. */
  readonly info: Uint8Array;
}

/** A flat shape as dust sources: visible faces in paint order, rims along the seen edges. */
export function flatDustShape(shape: Shape): DustShape {
  return {
    flat: true,
    quads: shape.faces.map((f) => ({
      corners: [0, 1, 2, 3].map((k) => [f.pts[k * 2] ?? 0, f.pts[k * 2 + 1] ?? 0, 0] as const),
      normal: [0, 0, 1] as const,
      tone: SHADE_INDEX[f.shade],
    })),
    edges: shapeCreases(shape).map(([x0, y0, x1, y1]) => ({
      a: [x0, y0, 0] as const,
      b: [x1, y1, 0] as const,
      normal: [0, 0, 1] as const,
    })),
    covered(index, x, y) {
      for (let j = index + 1; j < shape.faces.length; j += 1) {
        if (inside((shape.faces[j] as Face).pts, x, y)) return true;
      }
      return false;
    },
  };
}

/** The frame box as dust sources. */
export function boxDustShape(mesh: FrameBoxMesh): DustShape {
  const folds = boxCreases(mesh);
  const quads: DustQuad[] = [];
  const edges: DustEdge[] = [];
  folds.forEach((fold, q) => {
    const corners = quadCorners(mesh, q);
    const normal = quadNormal(mesh, q);
    quads.push({ corners, normal, tone: 0 });
    fold.forEach((is, e) => {
      if (is) edges.push({ a: corners[e] as V3, b: corners[(e + 1) % 4] as V3, normal });
    });
  });
  return { quads, edges };
}

/** A small seeded generator (Park and Miller), 0 to 1. */
export function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/** Which of `weights` (running totals) a number 0 to 1 falls in. */
export function pick(totals: Float64Array, r: number): number {
  const want = r * (totals[totals.length - 1] ?? 0);
  let low = 0;
  let high = totals.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((totals[mid] ?? 0) < want) low = mid + 1;
    else high = mid;
  }
  return low;
}

const distance = (a: V3, b: V3): number => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

export const RIM_SHARE = 0.3;
export const WISP_SHARE = 0.05;
export const SPARK_SHARE = 0.008;
/** How far a particle drifts in one life, along a face and along an edge. */
export const FACE_FLOW = 0.13;
export const EDGE_FLOW = 0.08;
/** Rim particles stray this far from their edge. */
export const RIM_SPREAD = 0.005;

/** Per quad: the start corner, two sides and the far edge, so a particle costs no lookups. */
const QUAD_STRIDE = 15;

/**
 * For each quad, into one flat array: corner a (3), the longer side from a (3), the other side's
 * corner d or b (3), the edge from that corner to c (3), the length of the longer side and the
 * areas' running total (2).
 */
function quadData(quads: readonly DustQuad[]): Float64Array {
  const out = new Float64Array(quads.length * QUAD_STRIDE);
  let total = 0;
  for (let q = 0; q < quads.length; q += 1) {
    const corners = (quads[q] as DustQuad).corners;
    const a = corners[0] as V3;
    const b = corners[1] as V3;
    const c = corners[2] as V3;
    const d = corners[3] as V3;
    const ab = distance(a, b);
    const ad = distance(a, d);
    total += ab * ad;
    // The first coordinate runs along the longer side, so the drift follows the bar.
    const long = ab >= ad;
    const along = long ? b : d;
    const across = long ? d : b;
    const at = q * QUAD_STRIDE;
    for (let k = 0; k < 3; k += 1) {
      out[at + k] = a[k] as number;
      out[at + 3 + k] = (along[k] as number) - (a[k] as number);
      out[at + 6 + k] = across[k] as number;
      out[at + 9 + k] = (c[k] as number) - (across[k] as number);
    }
    out[at + 12] = distance(a, along) || 1;
    out[at + 13] = total;
  }
  return out;
}

/** One coordinate of the point `t` along and `v` across the quad whose data starts at `at`. */
function onQuad(data: Float64Array, at: number, k: number, t: number, v: number): number {
  const near = (data[at + k] as number) + (data[at + 3 + k] as number) * t;
  const far = (data[at + 6 + k] as number) + (data[at + 9 + k] as number) * t;
  return near + (far - near) * v;
}

/**
 * Places particle `p` (an index into the flat arrays) somewhere along the edge from the point at
 * `i` of `from` to the point at `j` of `to`, with a drift that stays on the edge. Rim particles
 * `stray` a little from it.
 */
export function onEdge(
  rand: () => number,
  from: ArrayLike<number>,
  i: number,
  to: ArrayLike<number>,
  j: number,
  length: number,
  stray: number,
  position: Float32Array,
  flow: Float32Array,
  p: number,
): void {
  const t = rand();
  const half = Math.min(EDGE_FLOW / 2 / length, t, 1 - t);
  for (let k = 0; k < 3; k += 1) {
    const a = from[i + k] as number;
    const side = (to[j + k] as number) - a;
    position[p + k] = a + side * t + (rand() - 0.5) * stray;
    flow[p + k] = side * half * 2;
  }
}

/** Writes one particle's tone, kind and random bytes; a few become sparks. */
export function writeInfo(
  rand: () => number,
  info: Uint8Array,
  q: number,
  tone: number,
  kind: number,
): void {
  info[q] = tone;
  info[q + 1] = kind !== DUST_WISP && rand() < SPARK_SHARE ? DUST_SPARK : kind;
  info[q + 2] = rand() * 256;
  info[q + 3] = rand() * 256;
}

/**
 * Scatters `count` particles over a shape. Every particle is drawn on its own from one generator,
 * so any first part of the arrays is a fair, thinner sample of the whole. Nothing is allocated per
 * particle: the top amount is half a million.
 */
export function sampleDust(shape: DustShape, count: number, seed = 12345): DustParticles {
  const rand = random(seed);
  const position = new Float32Array(count * 3);
  const flow = new Float32Array(count * 3);
  const normals = shape.flat ? undefined : new Int8Array(count * 4);
  const info = new Uint8Array(count * 4);

  const quads = quadData(shape.quads);
  const areas = new Float64Array(shape.quads.length);
  for (let i = 0; i < areas.length; i += 1) areas[i] = quads[i * QUAD_STRIDE + 13] as number;
  const lengths = new Float64Array(shape.edges.length);
  const edgeLength = new Float64Array(shape.edges.length);
  let run = 0;
  for (let i = 0; i < shape.edges.length; i += 1) {
    const e = shape.edges[i] as DustEdge;
    const length = distance(e.a, e.b);
    run += length;
    lengths[i] = run;
    edgeLength[i] = length || 1;
  }

  let n = 0;
  while (n < count) {
    const roll = rand();
    const rim = roll < RIM_SHARE + WISP_SHARE;
    const kind = roll < RIM_SHARE ? DUST_RIM : rim ? DUST_WISP : DUST_SURFACE;
    const p = n * 3;
    let normal: V3;
    let tone = 0;
    if (rim) {
      const index = pick(lengths, rand());
      const e = shape.edges[index] as DustEdge;
      const stray = kind === DUST_RIM ? RIM_SPREAD : 0;
      const length = edgeLength[index] as number;
      onEdge(rand, e.a, 0, e.b, 0, length, stray, position, flow, p);
      normal = e.normal;
    } else {
      const index = pick(areas, rand());
      const quad = shape.quads[index] as DustQuad;
      const at = index * QUAD_STRIDE;
      const u = rand();
      const v = rand();
      const half = Math.min(FACE_FLOW / 2 / (quads[at + 12] as number), u, 1 - u);
      const x = onQuad(quads, at, 0, u, v);
      const y = onQuad(quads, at, 1, u, v);
      if (shape.covered?.(index, x, y)) continue;
      let fx = onQuad(quads, at, 0, u + half, v) - onQuad(quads, at, 0, u - half, v);
      let fy = onQuad(quads, at, 1, u + half, v) - onQuad(quads, at, 1, u - half, v);
      let fz = onQuad(quads, at, 2, u + half, v) - onQuad(quads, at, 2, u - half, v);
      // A drift that would end under another face stays put.
      if (
        shape.covered?.(index, x + fx / 2, y + fy / 2) ||
        shape.covered?.(index, x - fx / 2, y - fy / 2)
      ) {
        fx = 0;
        fy = 0;
        fz = 0;
      }
      position[p] = x;
      position[p + 1] = y;
      position[p + 2] = onQuad(quads, at, 2, u, v);
      flow[p] = fx;
      flow[p + 1] = fy;
      flow[p + 2] = fz;
      normal = quad.normal;
      tone = quad.tone;
    }
    const q = n * 4;
    if (normals) {
      normals[q] = normal[0] * 127;
      normals[q + 1] = normal[1] * 127;
      normals[q + 2] = normal[2] * 127;
    }
    writeInfo(rand, info, q, tone, kind);
    n += 1;
  }
  return { position, flow, info, ...(normals ? { normal: normals } : {}) };
}

const MOBIUS_LANES = [-0.5, 0, 0.5] as const;

/**
 * The Mobius strip's particles: `position` holds where each runs (u, 0 to 4 pi, and v, -1 to 1
 * across), for a shader that moves them along the strip. Kind and random bytes as above; tone 1
 * marks the three bright lanes.
 */
export function sampleMobiusDust(count: number, seed = 12345): DustParticles {
  const rand = random(seed);
  const position = new Float32Array(count * 3);
  const info = new Uint8Array(count * 4);
  for (let n = 0; n < count; n += 1) {
    const roll = rand();
    let kind = roll < 0.2 ? DUST_RIM : roll < 0.26 ? DUST_WISP : DUST_SURFACE;
    const lane = roll >= 0.26 && roll < 0.55;
    let v = rand() * 2 - 1;
    if (kind === DUST_RIM) v = (rand() < 0.5 ? -1 : 1) * (1 - Math.abs(rand() - rand()) * 0.035);
    if (lane) v = (MOBIUS_LANES[Math.floor(rand() * 3)] ?? 0) + (rand() - 0.5) * 0.07;
    const u = rand() * Math.PI * 4;
    if (kind !== DUST_WISP && rand() < SPARK_SHARE) kind = DUST_SPARK;
    position[n * 3] = u;
    position[n * 3 + 1] = v;
    const q = n * 4;
    info[q] = lane ? 1 : 0;
    info[q + 1] = kind;
    info[q + 2] = rand() * 256;
    info[q + 3] = rand() * 256;
  }
  return { position, info };
}
