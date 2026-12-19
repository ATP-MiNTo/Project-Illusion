import { describe, expect, it } from 'vitest';
import { AUTO_ORDER, LEVELS, QualityGovernor } from './index.ts';

describe('package entry', () => {
  it('exports the governor and the level data', () => {
    expect(new QualityGovernor().level).toBe('high');
    expect(AUTO_ORDER.every((l) => l in LEVELS)).toBe(true);
  });
});
