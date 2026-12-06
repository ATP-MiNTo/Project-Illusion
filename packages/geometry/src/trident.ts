import { ccw, fitToUnitCircle } from './normalize.ts';
import type { Face, Shade, Shape } from './types.ts';

const TOP = 3.2;
const BOTTOM = -3.2;
/** Where the three round prongs end and the two square bars begin. */
const JOIN = 0.3;
/** Width of a prong, and of the gap between two prongs. */
const PRONG = 1;
const GAP = 0.7;
/** Height of the top face of a bar and of the ellipse at the tip of a prong. */
const RISE = 0.18;
/** Height of the base that joins the two bars into a U. */
const BASE = 0.55;

/** The six long edges, left to right. Prongs run between 0-1, 2-3 and 4-5. */
const EDGES: readonly number[] = (() => {
  const out: number[] = [];
  let x = -(3 * PRONG + 2 * GAP) / 2;
  for (let i = 0; i < 3; i += 1) {
    out.push(x, x + PRONG);
    x += PRONG + GAP;
  }
  return out;
})();

/** Shades across a round prong, left to right, as a share of its width. */
const ROUND: readonly (readonly [Shade, number])[] = [
  ['right', 0.18],
  ['top', 0.22],
  ['right', 0.2],
  ['left', 0.24],
  ['dark', 0.16],
];

function pathAt(y: number): number {
  return Math.min(1, Math.max(0, (TOP - y) / (TOP - BOTTOM)));
}

/** A rectangle; the travelling light runs from the top (0) to the bottom (1). */
function rect(x0: number, x1: number, y0: number, y1: number, shade: Shade): Face {
  const s0 = pathAt(y1);
  const s1 = pathAt(y0);
  return ccw({ pts: [x0, y0, x1, y0, x1, y1, x0, y1], shade, path: [s1, s1, s0, s0] });
}

function ellipse(cx: number, cy: number, rx: number, ry: number): Face {
  const pts: number[] = [];
  const path: number[] = [];
  const steps = 20;
  for (let i = 0; i < steps; i += 1) {
    const a = (2 * Math.PI * i) / steps;
    const y = cy + Math.sin(a) * ry;
    pts.push(cx + Math.cos(a) * rx, y);
    path.push(pathAt(y));
  }
  return { pts, shade: 'top', path };
}

/**
 * The impossible trident, or devil's fork. Three round, shaded prongs at the top turn into two
 * square bars at the bottom, joined into a U by a base. The six long edges run unbroken from the
 * top to the bottom, but the middle prong is solid above the join and gone below it, while the
 * gaps beside it are empty above the join and solid bar below it.
 */
export function buildTrident(): Shape {
  const faces: Face[] = [];
  const [l1, l2, l3, l4, l5, l6] = EDGES as [number, number, number, number, number, number];
  const baseTop = BOTTOM + BASE;

  // The two square bars, with the base that joins them. The edge between a bar's two faces is the
  // line the round prong above it had at its inner side.
  faces.push(rect(l1, l2, BOTTOM, JOIN, 'left'), rect(l2, l3, BOTTOM, JOIN, 'right'));
  faces.push(rect(l4, l5, BOTTOM, JOIN, 'left'), rect(l5, l6, BOTTOM, JOIN, 'right'));
  faces.push(rect(l3, l4, BOTTOM, baseTop, 'left'));
  // Top faces: where the gaps between the prongs end, and along the base between the bars.
  faces.push(rect(l2, l3, JOIN, JOIN + RISE, 'top'), rect(l4, l5, JOIN, JOIN + RISE, 'top'));
  faces.push(rect(l3, l4, baseTop, baseTop + RISE, 'top'));

  // Three round prongs from the join up to the tips, as strips of shade, then the tip ellipse.
  for (let p = 0; p < 3; p += 1) {
    const x0 = EDGES[2 * p] as number;
    let x = x0;
    for (const [shade, share] of ROUND) {
      faces.push(rect(x, x + share * PRONG, JOIN, TOP, shade));
      x += share * PRONG;
    }
    faces.push(ellipse(x0 + PRONG / 2, TOP, PRONG / 2, RISE));
  }
  return {
    id: 'trident',
    faces: fitToUnitCircle(faces, 0, (TOP + BOTTOM) / 2),
    spins: false,
    hasPath: true,
  };
}
