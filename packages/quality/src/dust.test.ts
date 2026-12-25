import { describe, expect, it } from 'vitest';
import { DUST_FEWEST, DUST_FIXED, DUST_LIGHT, DUST_MOST, dustAmount } from './dust.ts';

describe('dust amount', () => {
  it('is fixed at Max and light below, whatever the slider says', () => {
    for (const detail of [0, 50, 100]) {
      expect(dustAmount('max', detail).count).toBe(DUST_FIXED);
      expect(dustAmount('high', detail).count).toBe(DUST_LIGHT);
    }
    expect(dustAmount('max', 100).capacity).toBe(DUST_FIXED);
    expect(dustAmount('high', 0).capacity).toBe(DUST_LIGHT);
  });

  it('follows the slider at Ultra, geometric either side of the fixed amount', () => {
    expect(dustAmount('ultra', 0).count).toBe(DUST_FEWEST);
    expect(dustAmount('ultra', 50)).toMatchObject({ count: DUST_FIXED, size: 1, light: 1 });
    expect(dustAmount('ultra', 100).count).toBe(DUST_MOST);
    expect(dustAmount('ultra', 75).count).toBe(Math.round(Math.sqrt(DUST_FIXED * DUST_MOST)));
    expect(dustAmount('ultra', 130).count).toBe(DUST_MOST);
    expect(dustAmount('ultra', 10).capacity).toBe(DUST_MOST);
  });

  it('makes finer particles smaller and keeps the light of the whole shape', () => {
    let last = Infinity;
    for (let detail = 0; detail <= 100; detail += 5) {
      const a = dustAmount('ultra', detail);
      expect(a.size).toBeLessThan(last);
      last = a.size;
      expect((a.count * a.size ** 2 * a.light) / DUST_FIXED).toBeCloseTo(1, 6);
    }
  });
});
