import { describe, expect, it } from 'vitest';
import { MOBIUS_LAP, buildMobius, mobiusSurfacePoint } from './mobius.ts';

describe('buildMobius', () => {
  it('sizes its buffers from the segment counts', () => {
    const m = buildMobius(12, 4);
    const vertices = (12 + 1) * (4 + 1);
    expect(m.positions.length).toBe(vertices * 3);
    expect(m.normals.length).toBe(vertices * 3);
    expect(m.indices.length).toBe(12 * 4 * 6);
  });

  it('uses the default resolution of 144 by 10', () => {
    expect(buildMobius().indices.length).toBe(144 * 10 * 6);
  });

  it('indexes only existing vertices', () => {
    const m = buildMobius(20, 6);
    const vertices = m.positions.length / 3;
    for (const i of m.indices) expect(i).toBeLessThan(vertices);
  });

  it('fits the unit sphere with finite unit normals', () => {
    const m = buildMobius(48, 8);
    for (let i = 0; i < m.positions.length; i += 3) {
      const r = Math.hypot(
        m.positions[i] as number,
        m.positions[i + 1] as number,
        m.positions[i + 2] as number,
      );
      expect(r).toBeLessThanOrEqual(1 + 1e-6);
      const n = Math.hypot(
        m.normals[i] as number,
        m.normals[i + 1] as number,
        m.normals[i + 2] as number,
      );
      expect(n).toBeCloseTo(1, 4);
    }
  });

  it('closes the strip with a half twist: the end edge is the start edge reversed', () => {
    const segU = 24;
    const segV = 6;
    const m = buildMobius(segU, segV);
    const rows = segV + 1;
    for (let j = 0; j < rows; j += 1) {
      const a = j * 3;
      const b = (segU * rows + (segV - j)) * 3;
      for (let k = 0; k < 3; k += 1) {
        expect(m.positions[b + k]).toBeCloseTo(m.positions[a + k] as number, 5);
      }
    }
  });
});

describe('mobiusSurfacePoint', () => {
  it('matches the mesh at the centre line when not lifted', () => {
    const out = new Float64Array(3);
    const scratch = new Float64Array(3);
    mobiusSurfacePoint(0, 0, 0, out, scratch);
    expect(out[0]).toBeCloseTo(1 / 1.45, 12);
    expect(out[1]).toBeCloseTo(0, 12);
    expect(out[2]).toBeCloseTo(0, 12);
  });

  it('lifts along the unit normal', () => {
    const base = new Float64Array(3);
    const lifted = new Float64Array(3);
    const scratch = new Float64Array(3);
    mobiusSurfacePoint(1.3, 0.2, 0, base, scratch);
    mobiusSurfacePoint(1.3, 0.2, 0.1, lifted, scratch);
    expect(Math.hypot(...[0, 1, 2].map((k) => (lifted[k] ?? 0) - (base[k] ?? 0)))).toBeCloseTo(
      0.1,
      10,
    );
  });

  it('repeats after one lap of 4 pi but not after 2 pi when off the centre line', () => {
    const a = new Float64Array(3);
    const b = new Float64Array(3);
    const c = new Float64Array(3);
    const s = new Float64Array(3);
    mobiusSurfacePoint(0.7, 0.3, 0, a, s);
    mobiusSurfacePoint(0.7 + MOBIUS_LAP, 0.3, 0, b, s);
    mobiusSurfacePoint(0.7 + MOBIUS_LAP / 2, 0.3, 0, c, s);
    for (let k = 0; k < 3; k += 1) expect(b[k]).toBeCloseTo(a[k] as number, 10);
    expect(Math.abs((c[2] as number) - (a[2] as number))).toBeGreaterThan(0.01);
  });
});
