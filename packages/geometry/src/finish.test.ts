import { describe, expect, it } from 'vitest';
import { buildFrameBox } from './cube.ts';
import {
  DUST_RIM,
  boxCreases,
  boxDustShape,
  boxEdgeDistances,
  flatDustShape,
  mobiusEdgeDistances,
  sampleDust,
  sampleMobiusDust,
  shapeCreases,
} from './finish.ts';
import type { Segment } from './finish.ts';
import { buildPentagon, buildRhombus, buildSquare } from './ring.ts';
import { buildTriangle } from './triangle.ts';
import type { Face, Shape } from './types.ts';

const shapes: readonly Shape[] = [buildTriangle(), buildSquare(), buildPentagon(), buildRhombus()];

function inside(face: Face, x: number, y: number): boolean {
  const p = face.pts;
  for (let i = 0; i < p.length; i += 2) {
    const ax = p[i] as number;
    const ay = p[i + 1] as number;
    const bx = p[(i + 2) % p.length] as number;
    const by = p[(i + 3) % p.length] as number;
    if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) < -1e-6) return false;
  }
  return true;
}

const tone = (shape: Shape, x: number, y: number): string =>
  [...shape.faces].reverse().find((f) => inside(f, x, y))?.shade ?? 'none';

describe('shape creases', () => {
  it('lie only where the seen tone changes, so a split or the join has no line', () => {
    for (const shape of shapes) {
      const creases = shapeCreases(shape);
      expect(creases.length).toBeGreaterThan(5);
      // The shader holds this many.
      expect(creases.length).toBeLessThanOrEqual(48);
      for (const [x0, y0, x1, y1] of creases as readonly Segment[]) {
        const length = Math.hypot(x1 - x0, y1 - y0);
        const nx = (-(y1 - y0) / length) * 0.003;
        const ny = ((x1 - x0) / length) * 0.003;
        for (const t of [0.15, 0.5, 0.85]) {
          const x = x0 + (x1 - x0) * t;
          const y = y0 + (y1 - y0) * t;
          expect(tone(shape, x + nx, y + ny)).not.toBe(tone(shape, x - nx, y - ny));
        }
      }
    }
  });
});

describe('frame box creases', () => {
  const mesh = buildFrameBox();

  it('marks folds and leaves flat neighbours unmarked', () => {
    const folds = boxCreases(mesh);
    expect(folds).toHaveLength(72);
    const all = folds.flat();
    expect(all.some((f) => f)).toBe(true);
    expect(all.some((f) => !f)).toBe(true);
  });

  it('gives zero distance at a corner on a fold', () => {
    const d = boxEdgeDistances(mesh);
    expect(d).toHaveLength(72 * 16);
    expect(Math.min(...d)).toBeCloseTo(0, 6);
    expect(Math.max(...d)).toBe(9);
  });
});

describe('strip rim', () => {
  it('is at zero on both edges and furthest in the middle', () => {
    const d = mobiusEdgeDistances(8, 4);
    expect(d).toHaveLength(9 * 5 * 4);
    expect(d[0]).toBeCloseTo(0, 6);
    expect(d[4 * 4]).toBeCloseTo(0, 6);
    expect(d[2 * 4]).toBeCloseTo(0.45 / 1.45, 6);
  });
});

describe('dust samplers', () => {
  it('keeps flat particles on the seen faces and edges, drift included', () => {
    const shape = buildTriangle();
    const out = sampleDust(flatDustShape(shape), 4000);
    for (let i = 0; i < 4000; i += 1) {
      for (const side of [-0.5, 0.5]) {
        const x = (out.position[i * 3] ?? 0) + (out.flow?.[i * 3] ?? 0) * side;
        const y = (out.position[i * 3 + 1] ?? 0) + (out.flow?.[i * 3 + 1] ?? 0) * side;
        const near = shape.faces.some((f) =>
          [-0.01, 0, 0.01].some((a) => [-0.01, 0, 0.01].some((b) => inside(f, x + a, y + b))),
        );
        expect(near).toBe(true);
      }
    }
  });

  it('is deterministic, and a shorter run is the start of a longer one', () => {
    const source = boxDustShape(buildFrameBox());
    const long = sampleDust(source, 600);
    const short = sampleDust(source, 200);
    expect(long.position.slice(0, 600)).toEqual(short.position);
    expect(long.info.slice(0, 800)).toEqual(short.info);
    expect(long.info.some((v, i) => i % 4 === 1 && v === DUST_RIM)).toBe(true);
  });

  it('keeps only the arrays a kind of shape uses', () => {
    const flat = sampleDust(flatDustShape(buildTriangle()), 100);
    expect(flat.flow).toHaveLength(300);
    expect(flat.normal).toBeUndefined();
    const solid = sampleDust(boxDustShape(buildFrameBox()), 100);
    expect(solid.normal).toHaveLength(400);
    const strip = sampleMobiusDust(100);
    expect(strip.flow).toBeUndefined();
    expect(strip.normal).toBeUndefined();
  });

  it('places strip particles inside the strip', () => {
    const out = sampleMobiusDust(2000);
    for (let i = 0; i < 2000; i += 1) {
      expect(out.position[i * 3]).toBeLessThanOrEqual(Math.PI * 4);
      expect(Math.abs(out.position[i * 3 + 1] ?? 0)).toBeLessThanOrEqual(1);
    }
  });
});
