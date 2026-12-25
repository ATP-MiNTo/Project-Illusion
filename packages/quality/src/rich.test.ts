import { describe, expect, it } from 'vitest';
import { LEVELS } from './levels.ts';
import { frameCapFor, richActive, richMode } from './rich.ts';

describe('rich mode', () => {
  it('is classic below High, light at High and full at Max and Ultra', () => {
    expect(richMode('low')).toBe('classic');
    expect(richMode('medium')).toBe('classic');
    expect(richMode('high')).toBe('light');
    expect(richMode('max')).toBe('full');
    expect(richMode('ultra')).toBe('full');
  });

  it('is in use for an enchanted background, or a finish on a shown object', () => {
    expect(richActive(true, false, true)).toBe(true);
    expect(richActive(false, true, false)).toBe(true);
    expect(richActive(false, true, true)).toBe(false);
    expect(richActive(false, false, false)).toBe(false);
  });

  it('caps every rich level at 30, and lets Max and Ultra ask for 60', () => {
    expect(frameCapFor('high', true)).toBe(30);
    expect(frameCapFor('max', true)).toBe(30);
    expect(frameCapFor('ultra', true)).toBe(30);
    expect(frameCapFor('high', true, 60)).toBe(30);
    expect(frameCapFor('max', true, 60)).toBe(60);
    expect(frameCapFor('ultra', true, 60)).toBe(60);
    expect(frameCapFor('medium', true)).toBe(LEVELS.medium.frameCap);
    expect(frameCapFor('low', true)).toBe(LEVELS.low.frameCap);
  });

  it('keeps the level cap without Enchant or a finish', () => {
    for (const level of ['ultra', 'max', 'high', 'medium', 'low'] as const) {
      expect(frameCapFor(level, false)).toBe(LEVELS[level].frameCap);
    }
  });
});
