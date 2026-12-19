import { describe, expect, it } from 'vitest';
import { FRAME_BOX_HALF, FRAME_BOX_SQUASH, buildFrameBox, frameBoxRoutePoint } from './cube.ts';

describe('buildFrameBox', () => {
  const mesh = buildFrameBox();

  it('is 72 flat quads: 12 bars with 4 faces and 8 corners with 3', () => {
    expect(mesh.positions.length).toBe(72 * 4 * 3);
    expect(mesh.normals.length).toBe(72 * 4 * 3);
    expect(mesh.indices.length).toBe(72 * 6);
  });

  it('indexes only existing vertices and uses each once per quad', () => {
    for (const i of mesh.indices) expect(i).toBeLessThan(72 * 4);
    expect(new Set(mesh.indices).size).toBe(72 * 4);
  });

  it('has unit axis aligned normals, shared by the four corners of a quad', () => {
    for (let q = 0; q < 72; q += 1) {
      const first = [0, 1, 2].map((k) => mesh.normals[q * 12 + k] as number);
      expect(first.map(Math.abs).sort()).toEqual([0, 0, 1]);
      for (let v = 1; v < 4; v += 1) {
        const n = [0, 1, 2].map((k) => mesh.normals[q * 12 + v * 3 + k] as number);
        expect(n).toEqual(first);
      }
    }
  });

  it('winds every triangle counter-clockwise seen from outside', () => {
    const p = mesh.positions;
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => (mesh.indices[t + k] as number) * 3);
      const e1 = [0, 1, 2].map(
        (k) => (p[(b as number) + k] as number) - (p[(a as number) + k] as number),
      );
      const e2 = [0, 1, 2].map(
        (k) => (p[(c as number) + k] as number) - (p[(a as number) + k] as number),
      );
      const cross = [
        (e1[1] as number) * (e2[2] as number) - (e1[2] as number) * (e2[1] as number),
        (e1[2] as number) * (e2[0] as number) - (e1[0] as number) * (e2[2] as number),
        (e1[0] as number) * (e2[1] as number) - (e1[1] as number) * (e2[0] as number),
      ];
      const n = [0, 1, 2].map((k) => mesh.normals[(a as number) + k] as number);
      // The vertical axis is squashed, so compare directions by sign only.
      const dot = cross.reduce((sum, c, k) => sum + c * (n[k] ?? 0), 0);
      expect(dot).toBeGreaterThan(0);
    }
  });

  it('squashes the vertical axis and keeps the box inside the unit sphere', () => {
    let maxY = 0;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const x = mesh.positions[i] as number;
      const y = mesh.positions[i + 1] as number;
      const z = mesh.positions[i + 2] as number;
      maxY = Math.max(maxY, Math.abs(y));
      expect(Math.hypot(x, y, z)).toBeLessThanOrEqual(1 + 1e-6);
    }
    expect(maxY).toBeCloseTo(FRAME_BOX_HALF * FRAME_BOX_SQUASH, 6);
  });
});

describe('frameBoxRoutePoint', () => {
  const at = (t: number): number[] => {
    const out = new Float64Array(3);
    frameBoxRoutePoint(t, out);
    return [...out];
  };

  it('starts at the first corner and is closed', () => {
    const start = at(0);
    expect(start[0]).toBeCloseTo(-FRAME_BOX_HALF, 12);
    expect(start[1]).toBeCloseTo(FRAME_BOX_HALF * FRAME_BOX_SQUASH, 12);
    expect(start[2]).toBeCloseTo(-FRAME_BOX_HALF, 12);
    expect(at(1)).toEqual(start);
  });

  it('wraps t, including negative values', () => {
    const a = at(0.3);
    const b = at(1.3);
    const c = at(-0.7);
    for (let k = 0; k < 3; k += 1) {
      expect(b[k]).toBeCloseTo(a[k] as number, 9);
      expect(c[k]).toBeCloseTo(a[k] as number, 9);
    }
  });

  it('moves along an edge, halfway between two corners at the middle of a sixth', () => {
    const mid = at(1 / 12);
    expect(mid[0]).toBeCloseTo(0, 12);
    expect(mid[1]).toBeCloseTo(FRAME_BOX_HALF * FRAME_BOX_SQUASH, 12);
    expect(mid[2]).toBeCloseTo(-FRAME_BOX_HALF, 12);
  });

  it('stays on the box surface and writes only its output', () => {
    for (let t = 0; t < 1; t += 0.037) {
      const p = at(t);
      const onEdge = [p[0], p[1], p[2]].filter(
        (v, i) =>
          Math.abs(Math.abs(v as number) - FRAME_BOX_HALF * (i === 1 ? FRAME_BOX_SQUASH : 1)) <
          1e-9,
      );
      expect(onEdge.length).toBeGreaterThanOrEqual(2);
    }
  });
});
