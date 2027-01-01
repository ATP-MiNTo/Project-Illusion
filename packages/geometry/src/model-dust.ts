/**
 * The dust of your own model: particles over its triangles, and rims along the edges the eye reads
 * as such. Pure.
 */
import {
  DUST_RIM,
  DUST_SURFACE,
  DUST_WISP,
  FACE_FLOW,
  RIM_SHARE,
  RIM_SPREAD,
  WISP_SHARE,
  onEdge,
  pick,
  random,
  writeInfo,
} from './finish.ts';
import type { DustParticles } from './finish.ts';
import type { ModelMesh } from './glb.ts';

/** Two faces that differ by more than this make an edge between them. */
const FEATURE_COS = Math.cos((35 * Math.PI) / 180);
/** Corners this close, on a grid over the model's -1 to 1, are one place. */
const WELD = 1e5;
const GRID = 2 * WELD + 1;

interface Surface {
  /** Running total of the triangles' areas. */
  readonly areas: Float64Array;
  /** Unit normal per triangle, zero for a triangle with no area. */
  readonly normals: Float32Array;
}

function surfaceOf(mesh: ModelMesh): Surface {
  const { positions, indices } = mesh;
  const count = indices.length / 3;
  const areas = new Float64Array(count);
  const normals = new Float32Array(count * 3);
  let total = 0;
  for (let t = 0; t < count; t += 1) {
    const a = (indices[t * 3] as number) * 3;
    const b = (indices[t * 3 + 1] as number) * 3;
    const c = (indices[t * 3 + 2] as number) * 3;
    const ax = positions[a] as number;
    const ay = positions[a + 1] as number;
    const az = positions[a + 2] as number;
    const ux = (positions[b] as number) - ax;
    const uy = (positions[b + 1] as number) - ay;
    const uz = (positions[b + 2] as number) - az;
    const vx = (positions[c] as number) - ax;
    const vy = (positions[c + 1] as number) - ay;
    const vz = (positions[c + 2] as number) - az;
    const x = uy * vz - uz * vy;
    const y = uz * vx - ux * vz;
    const z = ux * vy - uy * vx;
    const length = Math.hypot(x, y, z);
    if (length > 1e-10) {
      total += length / 2;
      normals[t * 3] = x / length;
      normals[t * 3 + 1] = y / length;
      normals[t * 3 + 2] = z / length;
    }
    areas[t] = total;
  }
  return { areas, normals };
}

interface Edges {
  /** The two ends (vertex numbers) of each feature edge. */
  readonly ends: Uint32Array;
  /** Running total of their lengths. */
  readonly lengths: Float64Array;
  readonly lengthOf: Float64Array;
  /** The way out from each, three per edge: between its two faces. */
  readonly normals: Float32Array;
}

/**
 * The edges with one triangle, or with two that meet at a sharp angle. Corners are welded by
 * position first: a file gives flat faces their own vertices.
 */
function featureEdges(mesh: ModelMesh, { areas, normals }: Surface): Edges {
  const { positions, indices } = mesh;
  const seen = new Map<number, number>();
  const vertices = positions.length / 3;
  const welded = new Uint32Array(vertices);
  for (let v = 0; v < vertices; v += 1) {
    const x = Math.round((positions[v * 3] as number) * WELD) + WELD;
    const y = Math.round((positions[v * 3 + 1] as number) * WELD) + WELD;
    const z = Math.round((positions[v * 3 + 2] as number) * WELD) + WELD;
    const key = x + GRID * (y + GRID * z);
    const first = seen.get(key);
    if (first === undefined) seen.set(key, v);
    welded[v] = first ?? v;
  }
  seen.clear();

  const most = indices.length;
  const ends = new Uint32Array(most * 2);
  /** The first triangle on each edge and, once there is one, the second (plus one). */
  const first = new Uint32Array(most);
  const second = new Uint32Array(most);
  /** The second triangle runs the edge the same way, so its winding is the other one. */
  const turned = new Uint8Array(most);
  let found = 0;
  for (let t = 0; t < areas.length; t += 1) {
    if (areas[t] === (t > 0 ? areas[t - 1] : 0)) continue;
    for (let k = 0; k < 3; k += 1) {
      const a = indices[t * 3 + k] as number;
      const b = indices[t * 3 + ((k + 1) % 3)] as number;
      const wa = welded[a] as number;
      const wb = welded[b] as number;
      if (wa === wb) continue;
      const key = Math.min(wa, wb) * vertices + Math.max(wa, wb);
      const e = seen.get(key);
      if (e === undefined) {
        seen.set(key, found);
        ends[found * 2] = a;
        ends[found * 2 + 1] = b;
        first[found] = t;
        found += 1;
      } else if (second[e] === 0) {
        second[e] = t + 1;
        turned[e] = welded[ends[e * 2] as number] === wa ? 1 : 0;
      }
    }
  }

  const lengths = new Float64Array(found);
  const lengthOf = new Float64Array(found);
  const out = new Float32Array(found * 3);
  let kept = 0;
  let total = 0;
  for (let e = 0; e < found; e += 1) {
    const p = (first[e] as number) * 3;
    const q = ((second[e] as number) - 1) * 3;
    const sign = turned[e] ? -1 : 1;
    let x = normals[p] as number;
    let y = normals[p + 1] as number;
    let z = normals[p + 2] as number;
    if (q >= 0) {
      const ox = (normals[q] as number) * sign;
      const oy = (normals[q + 1] as number) * sign;
      const oz = (normals[q + 2] as number) * sign;
      if (x * ox + y * oy + z * oz > FEATURE_COS) continue;
      // Faces folded right back have no way between them: the first one's stands.
      if (Math.hypot(x + ox, y + oy, z + oz) > 0.1) {
        x += ox;
        y += oy;
        z += oz;
      }
    }
    const a = ends[e * 2] as number;
    const b = ends[e * 2 + 1] as number;
    const length = Math.hypot(
      (positions[b * 3] as number) - (positions[a * 3] as number),
      (positions[b * 3 + 1] as number) - (positions[a * 3 + 1] as number),
      (positions[b * 3 + 2] as number) - (positions[a * 3 + 2] as number),
    );
    const scale = 1 / Math.hypot(x, y, z);
    // Kept edges are packed to the front: `kept` never passes `e`.
    ends[kept * 2] = a;
    ends[kept * 2 + 1] = b;
    total += length;
    lengths[kept] = total;
    lengthOf[kept] = length;
    out[kept * 3] = x * scale;
    out[kept * 3 + 1] = y * scale;
    out[kept * 3 + 2] = z * scale;
    kept += 1;
  }
  return {
    ends,
    lengths: lengths.subarray(0, kept),
    lengthOf,
    normals: out,
  };
}

/**
 * Scatters `count` particles over a model, as `sampleDust` does over a shape: any first part of
 * the arrays is a fair, thinner sample. A model with no feature edge (a smooth ball) has no rim, and
 * its wisps leave from the surface.
 */
export function sampleModelDust(mesh: ModelMesh, count: number, seed = 12345): DustParticles {
  const rand = random(seed);
  const { positions, indices, tones } = mesh;
  const position = new Float32Array(count * 3);
  const flow = new Float32Array(count * 3);
  const normals = new Int8Array(count * 4);
  const info = new Uint8Array(count * 4);
  const surface = surfaceOf(mesh);
  if (!surface.areas[surface.areas.length - 1]) return { position, flow, info, normal: normals };
  const edges = featureEdges(mesh, surface);
  const edged = edges.lengths.length > 0;

  for (let n = 0; n < count; n += 1) {
    const roll = rand();
    const wisp = roll >= RIM_SHARE && roll < RIM_SHARE + WISP_SHARE;
    const rim = edged && roll < RIM_SHARE;
    const kind = rim ? DUST_RIM : wisp ? DUST_WISP : DUST_SURFACE;
    const p = n * 3;
    let tone: number;
    let from: Float32Array;
    let at: number;
    if (edged && (rim || wisp)) {
      const e = pick(edges.lengths, rand());
      const a = edges.ends[e * 2] as number;
      const b = edges.ends[e * 2 + 1] as number;
      const stray = rim ? RIM_SPREAD : 0;
      const length = edges.lengthOf[e] as number;
      onEdge(rand, positions, a * 3, positions, b * 3, length, stray, position, flow, p);
      tone = tones[a] as number;
      from = edges.normals;
      at = e * 3;
    } else {
      const t = pick(surface.areas, rand());
      const a = indices[t * 3] as number;
      const b = indices[t * 3 + 1] as number;
      const c = indices[t * 3 + 2] as number;
      let u = rand();
      let v = rand();
      // The far half of the parallelogram folds back into the triangle.
      if (u + v > 1) {
        u = 1 - u;
        v = 1 - v;
      }
      // The drift runs along the longest side: `du` and `dv` in the triangle's own coordinates.
      let du = 0;
      let dv = 0;
      let longest: number;
      let ab = 0;
      let ac = 0;
      let bc = 0;
      for (let k = 0; k < 3; k += 1) {
        const x = positions[a * 3 + k] as number;
        const y = positions[b * 3 + k] as number;
        const z = positions[c * 3 + k] as number;
        position[p + k] = x + (y - x) * u + (z - x) * v;
        ab += (y - x) ** 2;
        ac += (z - x) ** 2;
        bc += (z - y) ** 2;
      }
      if (ab >= ac && ab >= bc) {
        du = 1;
        longest = ab;
      } else if (ac >= bc) {
        dv = 1;
        longest = ac;
      } else {
        du = -1;
        dv = 1;
        longest = bc;
      }
      // Half the drift, cut short of every side of the triangle.
      let half = FACE_FLOW / 2 / Math.sqrt(longest);
      if (du !== 0) half = Math.min(half, u);
      if (dv !== 0) half = Math.min(half, v);
      if (du + dv !== 0) half = Math.min(half, 1 - u - v);
      for (let k = 0; k < 3; k += 1) {
        const x = positions[a * 3 + k] as number;
        flow[p + k] =
          2 *
          half *
          (du * ((positions[b * 3 + k] as number) - x) +
            dv * ((positions[c * 3 + k] as number) - x));
      }
      tone = tones[a] as number;
      from = surface.normals;
      at = t * 3;
    }
    const q = n * 4;
    normals[q] = (from[at] as number) * 127;
    normals[q + 1] = (from[at + 1] as number) * 127;
    normals[q + 2] = (from[at + 2] as number) * 127;
    writeInfo(rand, info, q, tone, kind);
  }
  return { position, flow, info, normal: normals };
}
