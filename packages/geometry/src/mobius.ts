export interface MobiusMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint16Array;
}

/** Radius of the strip centre line and half width, before scaling to a unit circle. */
export const HALF_WIDTH = 0.45;
export const SCALE = 1 / (1 + HALF_WIDTH);

/** One full lap of the ball on the same side of the surface takes two turns of `u`. */
export const MOBIUS_LAP = 4 * Math.PI;

function evaluate(
  u: number,
  v: number,
  out: Float64Array,
  offset: number,
  normalOut?: Float64Array,
): void {
  const c = Math.cos(u / 2);
  const s = Math.sin(u / 2);
  const r = 1 + v * c;
  out[offset] = r * Math.cos(u) * SCALE;
  out[offset + 1] = r * Math.sin(u) * SCALE;
  out[offset + 2] = v * s * SCALE;
  if (normalOut) {
    const xu = -r * Math.sin(u) - (v / 2) * s * Math.cos(u);
    const yu = r * Math.cos(u) - (v / 2) * s * Math.sin(u);
    const zu = (v / 2) * c;
    const xv = c * Math.cos(u);
    const yv = c * Math.sin(u);
    const zv = s;
    const nx = yu * zv - zu * yv;
    const ny = zu * xv - xu * zv;
    const nz = xu * yv - yu * xv;
    const l = Math.hypot(nx, ny, nz) || 1;
    normalOut[0] = nx / l;
    normalOut[1] = ny / l;
    normalOut[2] = nz / l;
  }
}

/**
 * Writes the point of the strip's surface at `u` (0 to 4 pi), lifted by `lift` along the surface
 * normal, into `out[0..2]`. Uses `scratch` (length 3) for the normal. Allocation free.
 */
export function mobiusSurfacePoint(
  u: number,
  v: number,
  lift: number,
  out: Float64Array,
  scratch: Float64Array,
): void {
  evaluate(u, v, out, 0, scratch);
  out[0] = (out[0] ?? 0) + (scratch[0] ?? 0) * lift;
  out[1] = (out[1] ?? 0) + (scratch[1] ?? 0) * lift;
  out[2] = (out[2] ?? 0) + (scratch[2] ?? 0) * lift;
}

/** A strip with one half twist, as indexed triangles. Real 3D geometry. */
export function buildMobius(segmentsU = 144, segmentsV = 10): MobiusMesh {
  const cols = segmentsU + 1;
  const rows = segmentsV + 1;
  const positions = new Float32Array(cols * rows * 3);
  const normals = new Float32Array(cols * rows * 3);
  const p = new Float64Array(3);
  const n = new Float64Array(3);
  for (let i = 0; i < cols; i += 1) {
    for (let j = 0; j < rows; j += 1) {
      const u = (i / segmentsU) * 2 * Math.PI;
      const v = (j / segmentsV - 0.5) * 2 * HALF_WIDTH;
      evaluate(u, v, p, 0, n);
      const k = (i * rows + j) * 3;
      positions.set(p, k);
      normals.set(n, k);
    }
  }
  const indices = new Uint16Array(segmentsU * segmentsV * 6);
  let w = 0;
  for (let i = 0; i < segmentsU; i += 1) {
    for (let j = 0; j < segmentsV; j += 1) {
      const a = i * rows + j;
      const b = (i + 1) * rows + j;
      indices[w++] = a;
      indices[w++] = b;
      indices[w++] = a + 1;
      indices[w++] = b;
      indices[w++] = b + 1;
      indices[w++] = a + 1;
    }
  }
  return { positions, normals, indices };
}
