import { ccw, fitToUnitCircle } from './normalize.ts';
import type { Face, Shade, Shape } from './types.ts';
import { View } from './view.ts';
import type { V3 } from './view.ts';

type Axis = 0 | 1 | 2;

interface Beam {
  readonly lo: V3;
  readonly hi: V3;
  readonly axis: Axis;
  /** Travelling-light value at the low and the high end of the beam. */
  readonly s: readonly [number, number];
}

const SHADE_OF_NORMAL: Record<string, Shade> = {
  '0+': 'right',
  '1+': 'top',
  '2+': 'left',
  '0-': 'dark',
  '1-': 'dark',
  '2-': 'dark',
};

function beamFaces(beam: Beam, view: View): Face[] {
  const { lo, hi, axis } = beam;
  const out: Face[] = [];
  for (const a of [0, 1, 2] as const) {
    for (const sign of [1, -1] as const) {
      const normal: [number, number, number] = [0, 0, 0];
      normal[a] = sign;
      if (!view.faces(normal)) continue;
      const fixed = sign > 0 ? hi[a] : lo[a];
      const b = ((a + 1) % 3) as Axis;
      const c = ((a + 2) % 3) as Axis;
      const corners: [number, number][] = [
        [lo[b], lo[c]],
        [hi[b], lo[c]],
        [hi[b], hi[c]],
        [lo[b], hi[c]],
      ];
      const pts: number[] = [];
      const path: number[] = [];
      for (const [pb, pc] of corners) {
        const p: [number, number, number] = [0, 0, 0];
        p[a] = fixed;
        p[b] = pb;
        p[c] = pc;
        const [sx, sy] = view.project(p);
        pts.push(sx, sy);
        const span = hi[axis] - lo[axis];
        const u = span > 0 ? (p[axis] - lo[axis]) / span : 0;
        path.push(beam.s[0] + (beam.s[1] - beam.s[0]) * u);
      }
      out.push(ccw({ pts, shade: SHADE_OF_NORMAL[`${a}${sign > 0 ? '+' : '-'}`] ?? 'dark', path }));
    }
  }
  return out;
}

/**
 * The impossible cube: twelve square beams of a cube frame in a three-quarter view. The two rear
 * beams that cross the front frame are painted last, so they pass in front of beams they should
 * be behind. The travelling light visits the corners in the order of a closed route of eight
 * edges, so s runs 0 to 1 around that route.
 */
export function buildCube(): Shape {
  const t = 0.16;
  const m = 1 - t;
  const view = new View(-30, 24);
  // Corner order of the closed route: front bottom-left, front bottom-right, rear bottom-right,
  // rear top-right, front top-right, front top-left, rear top-left, rear bottom-left.
  const sv = {
    fbl: 0,
    fbr: 0.125,
    rbr: 0.25,
    rtr: 0.375,
    ftr: 0.5,
    ftl: 0.625,
    rtl: 0.75,
    rbl: 0.875,
  };
  const beams: Record<string, Beam> = {
    // Rear square (z low).
    rBottom: { lo: [0, 0, 0], hi: [1, t, t], axis: 0, s: [sv.rbl, sv.rbr] },
    rTop: { lo: [0, m, 0], hi: [1, 1, t], axis: 0, s: [sv.rtl, sv.rtr] },
    rLeft: { lo: [0, 0, 0], hi: [t, 1, t], axis: 1, s: [sv.rbl, sv.rtl] },
    rRight: { lo: [m, 0, 0], hi: [1, 1, t], axis: 1, s: [sv.rbr, sv.rtr] },
    // Connectors from rear to front (z axis).
    cBottomLeft: { lo: [0, 0, 0], hi: [t, t, 1], axis: 2, s: [sv.rbl, sv.fbl] },
    cBottomRight: { lo: [m, 0, 0], hi: [1, t, 1], axis: 2, s: [sv.rbr, sv.fbr] },
    cTopLeft: { lo: [0, m, 0], hi: [t, 1, 1], axis: 2, s: [sv.rtl, sv.ftl] },
    cTopRight: { lo: [m, m, 0], hi: [1, 1, 1], axis: 2, s: [sv.rtr, sv.ftr] },
    // Front square (z high).
    fBottom: { lo: [0, 0, m], hi: [1, t, 1], axis: 0, s: [sv.fbl, sv.fbr] },
    fTop: { lo: [0, m, m], hi: [1, 1, 1], axis: 0, s: [sv.ftl, sv.ftr] },
    fLeft: { lo: [0, 0, m], hi: [t, 1, 1], axis: 1, s: [sv.fbl, sv.ftl] },
    fRight: { lo: [m, 0, m], hi: [1, 1, 1], axis: 1, s: [sv.fbr, sv.ftr] },
  };
  const order = [
    'rTop',
    'rLeft',
    'cBottomLeft',
    'cBottomRight',
    'cTopLeft',
    'cTopRight',
    'fBottom',
    'fTop',
    'fLeft',
    'fRight',
    // The impossible join: two rear beams painted over the front frame.
    'rBottom',
    'rRight',
  ];
  const faces: Face[] = [];
  for (const key of order) faces.push(...beamFaces(beams[key] as Beam, view));
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const f of faces) {
    for (let i = 0; i < f.pts.length; i += 2) {
      minX = Math.min(minX, f.pts[i] ?? 0);
      maxX = Math.max(maxX, f.pts[i] ?? 0);
      minY = Math.min(minY, f.pts[i + 1] ?? 0);
      maxY = Math.max(maxY, f.pts[i + 1] ?? 0);
    }
  }
  return {
    id: 'cube',
    faces: fitToUnitCircle(faces, (minX + maxX) / 2, (minY + maxY) / 2),
    spins: false,
    hasPath: true,
  };
}
