export type Level = 'max' | 'high' | 'medium' | 'low';
export type QualityMode = 'auto' | Level;
export type Power = 'mains' | 'battery' | 'unknown';

export const LEVEL_ORDER: readonly Level[] = ['max', 'high', 'medium', 'low'];

export interface LevelParams {
  /** Frame cap in frames per second, 0 for none (display rate). */
  readonly frameCap: number;
  /** Highest device pixel ratio, 0 for native. */
  readonly pixelRatioCap: number;
  /** Render scale, kept apart from the device pixel ratio. */
  readonly renderScale: number;
  /** Detail passed to backgrounds, 0 (lowest) to 3 (extra). */
  readonly detail: number;
}

export const LEVELS: Readonly<Record<Level, LevelParams>> = {
  max: { frameCap: 0, pixelRatioCap: 0, renderScale: 1, detail: 3 },
  high: { frameCap: 60, pixelRatioCap: 2, renderScale: 1, detail: 2 },
  medium: { frameCap: 30, pixelRatioCap: 1.5, renderScale: 0.85, detail: 1 },
  low: { frameCap: 20, pixelRatioCap: 1, renderScale: 0.7, detail: 0 },
};

export type PressureState = 'nominal' | 'fair' | 'serious' | 'critical';

export const CPU_LIMITS = [40, 65, 85] as const;
export const MEMORY_LIMIT = 90;
/** Raising a level needs readings at least this far below the limit. */
export const RAISE_MARGIN = 5;
export const RAISE_READINGS = 2;
export const OVERLOAD_MS = 3000;
export const CALM_MS = 60_000;
export const MAX_CALM_MS = 16 * CALM_MS;
/** A lift counts as failed when overload returns within this time. */
export const FAILED_LIFT_MS = 15_000;
export const IGNORE_AFTER_CHANGE_MS = 1500;
export const IGNORE_AFTER_DISTURB_MS = 2000;
