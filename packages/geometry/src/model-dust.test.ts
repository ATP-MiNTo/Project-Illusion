import { describe, expect, it } from 'vitest';
import { DUST_RIM, DUST_SPARK, DUST_SURFACE, DUST_WISP } from './finish.ts';
import type { ModelMesh } from './glb.ts';
import { sampleModelDust } from './model-dust.ts';

type Point = readonly [number, number, number];

/** Triangles with their own corners, as a file with flat faces gives them. */
function meshOf(triangles: readonly (readonly [Point, Point, Point])[], tone = 0): ModelMesh {
  const positions = new Float32Array(triangles.flat(2));
  return {
    positions,
    normals: new Float32Array(positions.length),
    tones: new Uint8Array(positions.length / 3).fill(tone),
    indices: new Uint32Array(positions.length / 3).map((_, i) => i),
  };
}

const S = 0.5;

/** A cube's six faces, each cut into two triangles. `turned` winds every other one inwards. */
function cube(turned = false): ModelMesh {
  const triangles: [Point, Point, Point][] = [];
  for (let axis = 0; axis < 3; axis += 1) {
    for (const side of [-S, S]) {
      const at = (u: number, v: number): Point => {
        const p: [number, number, number] = [0, 0, 0];
        p[axis] = side;
        p[(axis + 1) % 3] = u;
        p[(axis + 2) % 3] = v;
        return p;
      };
      const quad = [at(-S, -S), at(S, -S), at(S, S), at(-S, S)] as const;
      if (side < 0 !== turned) {
        triangles.push([quad[0], quad[2], quad[1]], [quad[0], quad[3], quad[2]]);
      } else {
        triangles.push([quad[0], quad[1], quad[2]], [quad[0], quad[2], quad[3]]);
      }
    }
  }
  return meshOf(triangles);
}

/** A ball fine enough that no two neighbours differ by 35 degrees. */
function ball(rings = 16, around = 32): ModelMesh {
  const at = (i: number, j: number): Point => {
    const up = (i / rings) * Math.PI;
    const round = ((j % around) / around) * Math.PI * 2;
    return [Math.sin(up) * Math.cos(round), Math.cos(up), Math.sin(up) * Math.sin(round)];
  };
  const triangles: [Point, Point, Point][] = [];
  for (let i = 0; i < rings; i += 1) {
    for (let j = 0; j < around; j += 1) {
      triangles.push([at(i, j), at(i + 1, j), at(i + 1, j + 1)]);
      triangles.push([at(i, j), at(i + 1, j + 1), at(i, j + 1)]);
    }
  }
  return meshOf(triangles);
}

/** The particles of one kind, as index into the arrays. */
function of(info: Uint8Array, kind: number): number[] {
  const out: number[] = [];
  for (let n = 0; n < info.length / 4; n += 1) if (info[n * 4 + 1] === kind) out.push(n);
  return out;
}

/** How many of a point's coordinates lie on a face of the cube. */
function onSides(position: Float32Array, n: number, slack = 1e-5): number {
  let sides = 0;
  for (let k = 0; k < 3; k += 1) {
    const value = Math.abs(position[n * 3 + k] as number);
    expect(value).toBeLessThan(S + slack);
    if (value > S - slack) sides += 1;
  }
  return sides;
}

describe('model dust', () => {
  it('keeps surface particles on the faces, drift and all', () => {
    const { position, flow, info } = sampleModelDust(cube(), 4000);
    const surface = of(info, DUST_SURFACE);
    expect(surface.length).toBeGreaterThan(2000);
    for (const n of surface) {
      for (const end of [-0.5, 0, 0.5]) {
        const p = position
          .slice(n * 3, n * 3 + 3)
          .map((v, k) => v + (flow?.[n * 3 + k] ?? 0) * end);
        expect(onSides(p, 0)).toBeGreaterThan(0);
      }
    }
  });

  it('keeps a drift inside its own triangle', () => {
    const mesh = meshOf([
      [
        [0, 0, 0],
        [0.1, 0, 0],
        [0.05, 0.08, 0],
      ],
    ]);
    const corners = [
      [0, 0],
      [0.1, 0],
      [0.05, 0.08],
    ] as const;
    const { position, flow, info } = sampleModelDust(mesh, 500);
    for (const n of of(info, DUST_SURFACE)) {
      for (const end of [-0.5, 0.5]) {
        const x = (position[n * 3] as number) + (flow?.[n * 3] as number) * end;
        const y = (position[n * 3 + 1] as number) + (flow?.[n * 3 + 1] as number) * end;
        corners.forEach(([ax, ay], i) => {
          const [bx, by] = corners[(i + 1) % 3] as readonly [number, number];
          expect((bx - ax) * (y - ay) - (by - ay) * (x - ax)).toBeGreaterThan(-1e-7);
        });
      }
    }
  });

  it('puts rims on the twelve edges of a cube and none across a face', () => {
    for (const mesh of [cube(), cube(true)]) {
      const { position, info } = sampleModelDust(mesh, 4000);
      const rim = of(info, DUST_RIM);
      expect(rim.length).toBeGreaterThan(900);
      // Within the rim's stray of two faces at once, so never on a diagonal.
      for (const n of rim) expect(onSides(position, n, 0.003)).toBeGreaterThan(1);
    }
  });

  it('gives a smooth ball no rim, and wisps from its surface', () => {
    const { position, info } = sampleModelDust(ball(), 4000);
    expect(of(info, DUST_RIM)).toHaveLength(0);
    expect(of(info, DUST_WISP).length).toBeGreaterThan(100);
    expect(of(info, DUST_SPARK).length).toBeGreaterThan(5);
    for (const n of of(info, DUST_WISP)) {
      expect(Math.hypot(...position.slice(n * 3, n * 3 + 3))).toBeGreaterThan(0.97);
    }
  });

  it('rims the open border of a single face', () => {
    const { info } = sampleModelDust(
      meshOf([
        [
          [0, 0, 0],
          [1, 0, 0],
          [0, 1, 0],
        ],
      ]),
      200,
    );
    expect(of(info, DUST_RIM).length).toBeGreaterThan(30);
  });

  it('carries the tones and the outward directions', () => {
    const mesh = cube();
    mesh.tones.fill(2);
    const { position, info, normal } = sampleModelDust(mesh, 500);
    for (let n = 0; n < 500; n += 1) {
      expect(info[n * 4]).toBe(2);
      let out = 0;
      for (let k = 0; k < 3; k += 1) {
        out += (position[n * 3 + k] as number) * (normal?.[n * 4 + k] as number);
      }
      expect(out).toBeGreaterThan(0);
    }
  });

  it('is the same for the same seed and no other', () => {
    expect(sampleModelDust(cube(), 300, 7)).toEqual(sampleModelDust(cube(), 300, 7));
    expect(sampleModelDust(cube(), 300, 8)).not.toEqual(sampleModelDust(cube(), 300, 7));
  });

  it('spreads any first part over the whole model', () => {
    const { position } = sampleModelDust(cube(), 4000);
    const sides = new Set<string>();
    for (let n = 0; n < 200; n += 1) {
      for (let k = 0; k < 3; k += 1) {
        const value = position[n * 3 + k] as number;
        if (Math.abs(value) > S - 1e-5) sides.add(`${String(k)}${String(Math.sign(value))}`);
      }
    }
    expect(sides.size).toBe(6);
  });

  it('ignores triangles with no area', () => {
    const line: [Point, Point, Point] = [
      [0, 0, 0],
      [0.5, 0, 0],
      [1, 0, 0],
    ];
    const empty = sampleModelDust(meshOf([line]), 10);
    expect(empty.position.every((v) => v === 0)).toBe(true);
    const mixed = sampleModelDust(
      meshOf([
        line,
        [
          [0, 0, 1],
          [1, 0, 1],
          [0, 1, 1],
        ],
      ]),
      300,
    );
    for (let n = 0; n < 300; n += 1) expect(mixed.position[n * 3 + 2]).toBeCloseTo(1, 1);
  });
});
