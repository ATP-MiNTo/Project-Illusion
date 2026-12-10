/**
 * The owner's reference draws the vertical edges shorter than a true orthographic cube would at
 * its slopes. The model is squashed along its vertical axis by this fixed factor (applied before
 * any turn), so the outline matches the drawing exactly.
 */
export const FRAME_BOX_SQUASH = 0.835;
/** Uniform scale that puts the farthest corners, now at radius sqrt(2 + squash^2), on the unit sphere. */
const FIT = 1 / Math.sqrt(2 + FRAME_BOX_SQUASH * FRAME_BOX_SQUASH);

/** Half the edge of the box before the squash. The corners sit on the unit sphere, so a turn never leaves it. */
export const FRAME_BOX_HALF = FIT;

/** Share of the edge taken by the beam width (the owner's reference: one seventh). */
const BORDER = (2 * FRAME_BOX_HALF) / 7;

export interface FrameBoxMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint16Array;
}

type V3 = readonly [number, number, number];

/**
 * The cube as twelve solid square bars, one on each edge. A bar has a square cross-section of
 * `BORDER` by `BORDER`, flush with the outer surface, so its inner depth equals its width. The bars
 * meet at eight solid corner blocks. The mesh holds only the faces on the outside of that union, as
 * convex quads with their true normals: per bar the four long faces (two outer, two inner) between
 * the corner blocks, and per corner block its three outer faces. That is 12 * 4 + 8 * 3 = 72 quads.
 * Neighbouring quads meet along shared coordinates, nothing overlaps and no face is coplanar with
 * another that covers the same area. The faces are flat shaded, so no vertex is shared. Counter-
 * clockwise seen from outside.
 */
export function buildFrameBox(): FrameBoxMesh {
  const quads = 12 * 4 + 8 * 3;
  const positions = new Float32Array(quads * 4 * 3);
  const normals = new Float32Array(quads * 4 * 3);
  const indices = new Uint16Array(quads * 6);
  let q = 0;

  const H = FRAME_BOX_HALF;
  const W0 = H - BORDER;

  /** Adds the face of the box `lo`..`hi` whose normal points along `axis` in direction `dir`. */
  const face = (lo: V3, hi: V3, axis: number, dir: 1 | -1): void => {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    const w = (dir > 0 ? hi[axis] : lo[axis]) as number;
    const pts: V3[] = [];
    // Counter-clockwise in (u, v), which is counter-clockwise seen from +axis (u x v = axis).
    for (const [cu, cv] of [
      [lo[u], lo[v]],
      [hi[u], lo[v]],
      [hi[u], hi[v]],
      [lo[u], hi[v]],
    ] as readonly (readonly [number, number])[]) {
      const p = [0, 0, 0];
      p[axis] = w;
      p[u] = cu;
      p[v] = cv;
      pts.push(p as unknown as V3);
    }
    if (dir < 0) pts.reverse();
    const base = q * 4;
    const n = [0, 0, 0];
    n[axis] = dir;
    for (let k = 0; k < 4; k += 1) {
      positions.set(pts[k] as V3, (base + k) * 3);
      normals.set(n, (base + k) * 3);
    }
    const i = q * 6;
    indices[i] = base;
    indices[i + 1] = base + 1;
    indices[i + 2] = base + 2;
    indices[i + 3] = base;
    indices[i + 4] = base + 2;
    indices[i + 5] = base + 3;
    q += 1;
  };

  /** Range of a bar or corner block on one axis: the outer band for a sign, or the span between. */
  const band = (sign: 1 | -1): readonly [number, number] => (sign > 0 ? [W0, H] : [-H, -W0]);
  const signs = [1, -1] as const;

  for (const sa of signs) {
    for (const sb of signs) {
      for (const sc of signs) {
        const s: readonly (1 | -1)[] = [sa, sb, sc];
        // Corner block: its three outer faces.
        const cLo: V3 = [band(sa)[0], band(sb)[0], band(sc)[0]];
        const cHi: V3 = [band(sa)[1], band(sb)[1], band(sc)[1]];
        for (let axis = 0; axis < 3; axis += 1) face(cLo, cHi, axis, s[axis] as 1 | -1);
      }
    }
  }
  // Bars along each axis, one per pair of signs on the other two axes, between the corner blocks.
  for (let axis = 0; axis < 3; axis += 1) {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    for (const su of signs) {
      for (const sv of signs) {
        const lo = [0, 0, 0];
        const hi = [0, 0, 0];
        lo[axis] = -W0;
        hi[axis] = W0;
        [lo[u], hi[u]] = band(su) as [number, number];
        [lo[v], hi[v]] = band(sv) as [number, number];
        for (const dir of signs) {
          face(lo as unknown as V3, hi as unknown as V3, u, dir);
          face(lo as unknown as V3, hi as unknown as V3, v, dir);
        }
      }
    }
  }
  for (let i = 1; i < positions.length; i += 3)
    positions[i] = (positions[i] as number) * FRAME_BOX_SQUASH;
  return { positions, normals, indices };
}

/**
 * The route of the travelling light: the six edges of the cube that form its outline at the
 * resting view (nearest and farthest corner left out), as corners in box units (multiples of
 * `FRAME_BOX_HALF`), closed.
 */
const ROUTE: readonly V3[] = [
  [-1, 1, -1],
  [1, 1, -1],
  [1, 1, 1],
  [1, -1, 1],
  [-1, -1, 1],
  [-1, -1, -1],
];

/** Writes the point at `t` (0 to 1, once round the outline) into `out[0..2]`. Allocation free. */
export function frameBoxRoutePoint(t: number, out: Float64Array): void {
  const n = ROUTE.length;
  const f = (((t % 1) + 1) % 1) * n;
  const i = Math.min(n - 1, Math.floor(f));
  const k = f - i;
  const a = ROUTE[i] as V3;
  const b = ROUTE[(i + 1) % n] as V3;
  out[0] = (a[0] + (b[0] - a[0]) * k) * FRAME_BOX_HALF;
  out[1] = (a[1] + (b[1] - a[1]) * k) * FRAME_BOX_HALF * FRAME_BOX_SQUASH;
  out[2] = (a[2] + (b[2] - a[2]) * k) * FRAME_BOX_HALF;
}
