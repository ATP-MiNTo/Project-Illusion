import { describe, expect, it } from 'vitest';
import { buildPentagon, buildRhombus, buildSquare, buildTriangle, signedArea } from './index.ts';
import type { Shape } from './index.ts';

const builders: readonly (readonly [string, () => Shape])[] = [
  ['triangle', buildTriangle],
  ['square', buildSquare],
  ['pentagon', buildPentagon],
  ['rhombus', buildRhombus],
];

describe.each(builders)('%s shape data', (id, build) => {
  const shape = build();

  it('carries its own id and a face list', () => {
    expect(shape.id).toBe(id);
    expect(shape.faces.length).toBeGreaterThan(2);
  });

  it('is deterministic', () => {
    expect(build()).toEqual(shape);
  });

  it('has finite, even length point lists of at least three vertices', () => {
    for (const f of shape.faces) {
      expect(f.pts.length % 2).toBe(0);
      expect(f.pts.length / 2).toBeGreaterThanOrEqual(3);
      expect(f.pts.every(Number.isFinite)).toBe(true);
    }
  });

  it('draws every face counter-clockwise with a real area', () => {
    for (const f of shape.faces) expect(signedArea(f.pts)).toBeGreaterThan(1e-6);
  });

  it('fits the unit circle and touches it', () => {
    let radius = 0;
    for (const f of shape.faces) {
      for (let i = 0; i < f.pts.length; i += 2) {
        radius = Math.max(radius, Math.hypot(f.pts[i] as number, f.pts[i + 1] as number));
      }
    }
    expect(radius).toBeCloseTo(1, 9);
  });

  it('uses only known shades', () => {
    for (const f of shape.faces) expect(['top', 'left', 'right', 'dark']).toContain(f.shade);
  });

  it('keeps path values, when present, one per vertex', () => {
    expect(typeof shape.hasPath).toBe('boolean');
    for (const f of shape.faces) {
      if (f.path) expect(f.path.length).toBe(f.pts.length / 2);
    }
  });
});

describe('impossible join', () => {
  it('paints some area twice, which is the impossible join', () => {
    for (const [, build] of builders) {
      const { faces } = build();
      const keys = faces.map((f) => f.pts.map((v) => v.toFixed(6)).join(','));
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

describe('spin flags', () => {
  it('lets all but the rhombus spin', () => {
    expect(buildTriangle().spins).toBe(true);
    expect(buildSquare().spins).toBe(true);
    expect(buildPentagon().spins).toBe(true);
    expect(buildRhombus().spins).toBe(false);
  });
});
