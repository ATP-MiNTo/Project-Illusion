import { ccw, fitToUnitCircle } from './normalize.ts';
import type { Face, Shade, Shape, ShapeId } from './types.ts';

interface RingOptions {
  readonly id: ShapeId;
  /** Direction of each side in degrees, counter-clockwise. Each side is one unit long. */
  readonly angles: readonly number[];
  /**
   * Tone of the outer face of each beam. The inner face of a beam takes the tone of the outer face
   * of the beam before it, which is the twist that carries a face round every corner.
   */
  readonly tones: readonly Shade[];
  readonly spins: boolean;
}

/** Beam thickness as a share of the side length. The triangle uses the same ratio. */
const THICKNESS = 0.11;
const SQRT3 = Math.sqrt(3);

interface Beam {
  readonly ax: number;
  readonly ay: number;
  readonly dx: number;
  readonly dy: number;
  /** Offsets from the ridge to the far edge of the outer and the inner face. */
  readonly outer: readonly [number, number];
  readonly inner: readonly [number, number];
}

function face(
  b: Beam,
  from: number,
  to: number,
  offset: readonly [number, number],
  shade: Shade,
): Face {
  const x0 = b.ax + b.dx * from;
  const y0 = b.ay + b.dy * from;
  const x1 = b.ax + b.dx * to;
  const y1 = b.ay + b.dy * to;
  return ccw({
    pts: [x0, y0, x1, y1, x1 + offset[0], y1 + offset[1], x0 + offset[0], y0 + offset[1]],
    shade,
  });
}

/**
 * The Penrose triangle generalised to any number of sides. Each side is a square-section beam seen
 * with two faces, split by a ridge along its middle, and the sides are built the way the triangle's
 * are: the next beam starts at the far corner of the outer face of the one before. The outer face
 * of one beam carries on as the inner face of the next, so a tone sweeps from the outside of the
 * ring to its inside at every corner. Each beam lies over the one before it, and the first beam is
 * painted again at its start, over the last one. That loop of overlaps has no valid depth order,
 * which is the impossible join. The ring closes exactly because the offsets of the faces turn with
 * the sides, so no bar end pokes out past a corner.
 */
function buildRing(opts: RingOptions): Shape {
  const { angles, tones } = opts;
  const n = angles.length;
  const t = THICKNESS;
  const h = (t * SQRT3) / 2;

  const beams: Beam[] = [];
  let ax = 0;
  let ay = 0;
  let sx = 0;
  let sy = 0;
  for (const deg of angles) {
    const a = (deg * Math.PI) / 180;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    // Left of the direction of travel is the inside of a counter-clockwise ring.
    const outer: [number, number] = [(t / 2) * dx + h * dy, (t / 2) * dy - h * dx];
    const inner: [number, number] = [(t / 2) * dx - h * dy, (t / 2) * dy + h * dx];
    beams.push({ ax, ay, dx, dy, outer, inner });
    for (const [px, py] of [
      [0, 0],
      [dx, dy],
      [dx + outer[0], dy + outer[1]],
      [dx + inner[0], dy + inner[1]],
    ] as const) {
      sx += ax + px;
      sy += ay + py;
    }
    ax += dx + outer[0];
    ay += dy + outer[1];
  }

  const beamFaces = (i: number, from: number, to: number): Face[] => {
    const b = beams[i] as Beam;
    return [
      face(b, from, to, b.outer, tones[i] as Shade),
      face(b, from, to, b.inner, tones[(i + n - 1) % n] as Shade),
    ];
  };
  const split = 0.5;
  const faces: Face[] = [...beamFaces(0, split, 1)];
  for (let i = 1; i < n; i += 1) faces.push(...beamFaces(i, 0, 1));
  // The start of the first beam, painted last: it now lies over the last beam.
  faces.push(...beamFaces(0, 0, split));

  return {
    id: opts.id,
    faces: fitToUnitCircle(faces, sx / (4 * n), sy / (4 * n)),
    spins: opts.spins,
    hasPath: false,
  };
}

// PLACEHOLDER(owner): the square, pentagon and rhombus line topology follows the standard
// drawings, because the owner's drawing is not available. Replace when it is attached.

/** Penrose impossible square, in diamond orientation. */
export function buildSquare(): Shape {
  return buildRing({
    id: 'square',
    angles: [45, 135, 225, 315],
    tones: ['top', 'left', 'top', 'right'],
    spins: true,
  });
}

/** Penrose impossible pentagon, point up. */
export function buildPentagon(): Shape {
  return buildRing({
    id: 'pentagon',
    angles: [0, 72, 144, 216, 288],
    tones: ['top', 'left', 'top', 'left', 'right'],
    spins: true,
  });
}

/** Impossible rhombus in a shallow isometric frame: 60 and 120 degree corners, wider than tall. */
export function buildRhombus(): Shape {
  return buildRing({
    id: 'rhombus',
    angles: [-30, 30, 150, 210],
    tones: ['top', 'left', 'top', 'right'],
    spins: false,
  });
}
