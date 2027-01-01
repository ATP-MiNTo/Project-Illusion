import { describe, expect, it } from 'vitest';
import { SLOW_DOWN_MS, SLOW_HOLD_MS, SLOW_TARGET_FPS, SLOW_UP_MS, SlowEase } from './slow-ease.ts';

/** Steps in equal parts and returns the last cap. */
function run(ease: SlowEase, ms: number, slow: boolean, top = 60, part = 100): number {
  let cap = 0;
  for (let left = ms; left > 0; left -= part) cap = ease.step(Math.min(part, left), slow, top);
  return cap;
}

describe('SlowEase', () => {
  it('holds, then eases down to exactly the target', () => {
    const ease = new SlowEase();
    expect(run(ease, SLOW_HOLD_MS, true)).toBe(0);
    expect(ease.active).toBe(false);
    // Half way the cap is the geometric middle.
    expect(run(ease, SLOW_DOWN_MS / 2, true)).toBeCloseTo(Math.sqrt(60 * SLOW_TARGET_FPS));
    expect(run(ease, SLOW_DOWN_MS / 2, true)).toBeCloseTo(SLOW_TARGET_FPS);
    expect(run(ease, 5000, true)).toBe(SLOW_TARGET_FPS);
  });

  it('never lowers the rate for a brief cover', () => {
    const ease = new SlowEase();
    for (let i = 0; i < 10; i++) {
      expect(run(ease, SLOW_HOLD_MS - 100, true)).toBe(0);
      expect(run(ease, 100, false)).toBe(0);
    }
  });

  it('eases back up in the up time', () => {
    const ease = new SlowEase();
    run(ease, SLOW_HOLD_MS + SLOW_DOWN_MS, true);
    expect(run(ease, SLOW_UP_MS / 2, false)).toBeCloseTo(Math.sqrt(60 * SLOW_TARGET_FPS));
    expect(run(ease, SLOW_UP_MS / 2, false)).toBe(0);
    expect(ease.active).toBe(false);
  });

  it('turns round without a jump', () => {
    const ease = new SlowEase();
    const half = run(ease, SLOW_HOLD_MS + SLOW_DOWN_MS / 2, true);
    const up = ease.step(10, false, 60);
    expect(up).toBeGreaterThan(half);
    expect(up - half).toBeLessThan(2);
    // Covered again: it goes on easing up through the new hold, then falls from there.
    const still = ease.step(10, true, 60);
    expect(still).toBeGreaterThan(up);
    expect(still - up).toBeLessThan(2);
  });

  it('keeps easing up during the new hold', () => {
    const ease = new SlowEase();
    run(ease, SLOW_HOLD_MS + SLOW_DOWN_MS, true);
    run(ease, 100, false);
    expect(run(ease, SLOW_UP_MS, true)).toBe(0);
    expect(run(ease, SLOW_HOLD_MS - SLOW_UP_MS, true)).toBe(0);
    expect(run(ease, SLOW_DOWN_MS, true)).toBeCloseTo(SLOW_TARGET_FPS);
  });

  it('imposes nothing on a top rate at or below the target', () => {
    for (const top of [SLOW_TARGET_FPS, 5, 0, Number.NaN]) {
      expect(run(new SlowEase(), 10_000, true, top)).toBe(0);
    }
  });

  it('gives the same result for uneven steps, and ignores a bad one', () => {
    const even = new SlowEase();
    const uneven = new SlowEase();
    const a = run(even, 3000, true, 60, 10);
    uneven.step(1999, true, 60);
    uneven.step(-50, true, 60);
    uneven.step(Number.NaN, true, 60);
    const b = uneven.step(1001, true, 60);
    expect(b).toBeCloseTo(a);
  });
});
