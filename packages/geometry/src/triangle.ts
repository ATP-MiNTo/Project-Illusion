import { ccw, fitToUnitCircle } from './normalize.ts';
import type { Face, Shape } from './types.ts';

const S3 = Math.sqrt(3);
/** Isometric axes, 120 degrees apart, so that a path along x, y and z closes on screen. */
const E1: readonly [number, number] = [1, 0];
const E2: readonly [number, number] = [-0.5, S3 / 2];
const E3: readonly [number, number] = [-0.5, -S3 / 2];

type V3 = readonly [number, number, number];

function project(p: V3): [number, number] {
  return [p[0] * E1[0] + p[1] * E2[0] + p[2] * E3[0], p[0] * E1[1] + p[1] * E2[1] + p[2] * E3[1]];
}

function quad(a: V3, b: V3, c: V3, d: V3, shade: Face['shade']): Face {
  const pts: number[] = [];
  for (const p of [a, b, c, d]) pts.push(...project(p));
  return ccw({ pts, shade });
}

interface Visible {
  readonly x: boolean;
  readonly y: boolean;
  readonly z: boolean;
}

/** The faces of a box that point at the viewer, which sits on the (1, 1, 1) side. */
function box(lo: V3, hi: V3, show: Visible): Face[] {
  const [lx, ly, lz] = lo;
  const [hx, hy, hz] = hi;
  const out: Face[] = [];
  if (show.x) out.push(quad([hx, ly, lz], [hx, hy, lz], [hx, hy, hz], [hx, ly, hz], 'left'));
  if (show.y) out.push(quad([lx, hy, lz], [hx, hy, lz], [hx, hy, hz], [lx, hy, hz], 'right'));
  if (show.z) out.push(quad([lx, ly, hz], [hx, ly, hz], [hx, hy, hz], [lx, hy, hz], 'top'));
  return out;
}

/**
 * The endless triangle: three square beams along x, y and z, in isometric view, so that the
 * third beam ends where the first begins on screen. Seen from the viewer the third beam passes
 * in front of the second, and the first passes in front of the third. That loop has no valid
 * depth order, so the first beam is painted twice: whole, then again at its start.
 */
export function buildTriangle(): Shape {
  const L = 1;
  const t = 0.11;
  const split = L * 0.5;
  const faces: Face[] = [
    // Beam x, far part: under the corner with beam y.
    ...box([split, 0, 0], [L + t, t, t], { x: false, y: true, z: true }),
    // Beam y: over beam x at their corner.
    ...box([L, 0, 0], [L + t, L + t, t], { x: true, y: false, z: true }),
    // Beam z: over beam y at their corner.
    ...box([L, L, 0], [L + t, L + t, L + t], { x: true, y: true, z: false }),
    // Beam x, start: painted last, so it lies over beam z. This is the impossible join.
    ...box([0, 0, 0], [split, t, t], { x: false, y: true, z: true }),
  ];
  const cx = L / 2;
  const cy = (L * S3) / 6;
  return { id: 'triangle', faces: fitToUnitCircle(faces, cx, cy), spins: true, hasPath: false };
}
