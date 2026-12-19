import { describe, expect, it } from 'vitest';
import { PRESETS, PRESET_IDS } from './presets.ts';

describe('presets', () => {
  it('has one entry for every id and no extra', () => {
    expect(Object.keys(PRESETS).sort()).toEqual([...PRESET_IDS].sort());
  });

  it('keeps hue within 0 to 360 and strength within 0 to 100', () => {
    for (const id of PRESET_IDS) {
      const p = PRESETS[id];
      expect(p.label.length).toBeGreaterThan(0);
      expect(p.hue).toBeGreaterThanOrEqual(0);
      expect(p.hue).toBeLessThanOrEqual(360);
      expect(p.strength).toBeGreaterThanOrEqual(0);
      expect(p.strength).toBeLessThanOrEqual(100);
    }
  });

  it('makes graphite the grey preset', () => {
    expect(PRESETS.graphite.strength).toBe(0);
  });
});
