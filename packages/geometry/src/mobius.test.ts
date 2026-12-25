import { describe, expect, it } from 'vitest';
import { buildMobius } from './mobius.ts';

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
