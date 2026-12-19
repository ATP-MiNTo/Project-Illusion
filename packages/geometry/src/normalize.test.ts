import { describe, expect, it } from 'vitest';
import { boundsCentre, boundsOf, ccw, fitToUnitCircle, signedArea } from './normalize.ts';
import type { Face } from './types.ts';

const square: Face = { pts: [0, 0, 2, 0, 2, 2, 0, 2], shade: 'top' };

describe('signedArea', () => {
  it('is positive counter-clockwise and negative clockwise', () => {
    expect(signedArea(square.pts)).toBe(4);
    expect(signedArea([0, 0, 0, 2, 2, 2, 2, 0])).toBe(-4);
  });

  it('is zero for no area', () => {
    expect(signedArea([])).toBe(0);
    expect(signedArea([0, 0, 1, 1, 2, 2])).toBe(0);
  });
});

describe('ccw', () => {
  it('returns a counter-clockwise face unchanged', () => {
    expect(ccw(square)).toBe(square);
  });

  it('reverses a clockwise face and keeps path values matched to the vertices', () => {
    const cw: Face = { pts: [0, 0, 0, 2, 2, 2, 2, 0], shade: 'left', path: [0, 0.25, 0.5, 0.75] };
    const out = ccw(cw);
    expect(signedArea(out.pts)).toBe(4);
    expect(out.shade).toBe('left');
    expect(out.pts).toEqual([2, 0, 2, 2, 0, 2, 0, 0]);
    expect(out.path).toEqual([0.75, 0.5, 0.25, 0]);
  });

  it('reverses a face without path values and adds none', () => {
    const out = ccw({ pts: [0, 0, 0, 2, 2, 2, 2, 0], shade: 'dark' });
    expect(out.path).toBeUndefined();
    expect(signedArea(out.pts)).toBe(4);
  });
});

describe('bounds', () => {
  it('finds the box and centre of several faces', () => {
    const other: Face = { pts: [4, -2, 6, -2, 5, 1], shade: 'right' };
    expect(boundsOf([square, other])).toEqual({ minX: 0, minY: -2, maxX: 6, maxY: 2 });
    expect(boundsCentre([square, other])).toEqual([3, 0]);
  });
});

describe('fitToUnitCircle', () => {
  it('centres on the given point and puts the farthest vertex at radius 1', () => {
    const [cx, cy] = boundsCentre([square]);
    const [fitted] = fitToUnitCircle([square], cx, cy);
    expect(fitted?.pts[0]).toBeCloseTo(-Math.SQRT1_2, 12);
    expect(fitted?.pts[1]).toBeCloseTo(-Math.SQRT1_2, 12);
    expect(fitted?.pts[4]).toBeCloseTo(Math.SQRT1_2, 12);
  });

  it('keeps shade and path values', () => {
    const f: Face = { ...square, path: [0, 0.2, 0.4, 0.6] };
    const [out] = fitToUnitCircle([f], 1, 1);
    expect(out?.path).toEqual([0, 0.2, 0.4, 0.6]);
    expect(out?.shade).toBe('top');
  });

  it('does not divide by zero for a single point', () => {
    const [out] = fitToUnitCircle([{ pts: [1, 1, 1, 1, 1, 1], shade: 'top' }], 1, 1);
    expect(out?.pts.every(Number.isFinite)).toBe(true);
  });
});
