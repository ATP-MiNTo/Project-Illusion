import { describe, expect, it } from 'vitest';
import { View } from './view.ts';

describe('View', () => {
  it('leaves points alone at zero yaw and pitch', () => {
    expect(new View(0, 0).project([1, 2, 3])).toEqual([1, 2, 3]);
  });

  it('turns about the vertical axis for yaw', () => {
    const [x, y, z] = new View(90, 0).project([1, 0, 0]);
    expect(x).toBeCloseTo(0, 12);
    expect(y).toBe(0);
    expect(z).toBeCloseTo(-1, 12);
  });

  it('tips about the horizontal axis for pitch', () => {
    const [x, y, z] = new View(0, 90).project([0, 1, 0]);
    expect(x).toBe(0);
    expect(y).toBeCloseTo(0, 12);
    expect(z).toBeCloseTo(1, 12);
  });

  it('keeps lengths', () => {
    const [x, y, z] = new View(37, -21).project([1, 2, 3]);
    expect(Math.hypot(x, y, z)).toBeCloseTo(Math.hypot(1, 2, 3), 12);
  });

  it('knows which normals point at the viewer', () => {
    const v = new View(0, 0);
    expect(v.faces([0, 0, 1])).toBe(true);
    expect(v.faces([0, 0, -1])).toBe(false);
    expect(v.faces([1, 0, 0])).toBe(false);
  });
});
