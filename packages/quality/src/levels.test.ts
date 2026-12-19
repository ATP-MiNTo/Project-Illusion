import { describe, expect, it } from 'vitest';
import {
  AUTO_ORDER,
  CALM_MS,
  CPU_LIMITS,
  FAILED_LIFT_MS,
  LEVELS,
  MAX_CALM_MS,
  RAISE_MARGIN,
} from './levels.ts';
import type { Level } from './levels.ts';

describe('levels', () => {
  it('describes every level, and Auto walks best to worst without Ultra', () => {
    expect(Object.keys(LEVELS).sort()).toEqual(['high', 'low', 'max', 'medium', 'ultra']);
    expect(AUTO_ORDER).toEqual(['max', 'high', 'medium', 'low']);
    expect(AUTO_ORDER).not.toContain('ultra');
  });

  it('never raises cost going down the ladder', () => {
    const lower = (a: Level, b: Level): void => {
      const x = LEVELS[a];
      const y = LEVELS[b];
      expect(y.detail).toBeLessThanOrEqual(x.detail);
      expect(y.renderScale).toBeLessThanOrEqual(x.renderScale);
      expect(y.fieldSize).toBeLessThanOrEqual(x.fieldSize);
      expect(y.samples).toBeLessThanOrEqual(x.samples);
      expect(y.objectSamples).toBeLessThanOrEqual(x.objectSamples);
      expect(y.mobiusSegments[0]).toBeLessThanOrEqual(x.mobiusSegments[0]);
    };
    lower('ultra', 'max');
    lower('max', 'high');
    lower('high', 'medium');
    lower('medium', 'low');
  });

  it('caps the frame rate only below Max', () => {
    expect(LEVELS.ultra.frameCap).toBe(0);
    expect(LEVELS.max.frameCap).toBe(0);
    expect(LEVELS.high.frameCap).toBe(60);
    expect(LEVELS.medium.frameCap).toBe(30);
    expect(LEVELS.low.frameCap).toBe(20);
  });

  it('keeps the extras (blur, glow, wide colour) for Ultra alone', () => {
    for (const id of ['max', 'high', 'medium', 'low'] as const) {
      expect(LEVELS[id].motionBlur).toBe(false);
      expect(LEVELS[id].bloom).toBe(false);
      expect(LEVELS[id].wideGamut).toBe(false);
    }
    expect(LEVELS.ultra.motionBlur && LEVELS.ultra.bloom && LEVELS.ultra.wideGamut).toBe(true);
  });

  it('has ascending CPU limits and sane timings', () => {
    expect(CPU_LIMITS[0]).toBeLessThan(CPU_LIMITS[1]);
    expect(CPU_LIMITS[1]).toBeLessThan(CPU_LIMITS[2]);
    expect(MAX_CALM_MS).toBeGreaterThan(CALM_MS);
    expect(RAISE_MARGIN).toBeGreaterThan(0);
    expect(FAILED_LIFT_MS).toBeLessThan(CALM_MS);
  });
});
