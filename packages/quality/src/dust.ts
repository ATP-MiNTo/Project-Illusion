import type { Level } from './levels.ts';

/** Particles of the dust finish: the light version (High) and the fixed amount of Max. */
export const DUST_LIGHT = 42_000;
export const DUST_FIXED = 126_000;
/** The two ends of the Ultra slider. */
export const DUST_FEWEST = 40_000;
export const DUST_MOST = 500_000;

export interface DustAmount {
  /** Particles drawn. */
  count: number;
  /** Particles the buffer holds, so a slider only moves how many are drawn. */
  capacity: number;
  /** Point size and light per particle, as multiples of the fixed amount's. */
  size: number;
  light: number;
}

/**
 * How much dust a level draws. `detail` (0 to 100, 50 the fixed amount) is followed at Ultra
 * only: 0 is fewer, larger particles and 100 more, finer ones, geometric either side of the
 * middle. Count times size squared times light stays the same, so the shape keeps its brightness.
 */
export function dustAmount(level: Level, detail: number): DustAmount {
  let count = DUST_FIXED;
  if (level !== 'ultra' && level !== 'max') count = DUST_LIGHT;
  else if (level === 'ultra') {
    const d = Math.min(100, Math.max(0, detail));
    const end = d < 50 ? DUST_FEWEST : DUST_MOST;
    count = Math.round(DUST_FIXED * (end / DUST_FIXED) ** (Math.abs(d - 50) / 50));
  }
  const ratio = DUST_FIXED / count;
  return {
    count,
    capacity: level === 'ultra' ? DUST_MOST : count,
    size: ratio ** 0.4,
    light: ratio ** 0.2,
  };
}
