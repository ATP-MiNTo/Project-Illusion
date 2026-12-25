export type Level = 'ultra' | 'max' | 'high' | 'medium' | 'low';
export type QualityMode = 'auto' | Level;
export type Power = 'mains' | 'battery' | 'unknown';
export type RichMode = 'classic' | 'light' | 'full';

/** The ladder Auto walks, best first. Ultra is manual only and is never on it. */
export const AUTO_ORDER: readonly Level[] = ['max', 'high', 'medium', 'low'];

export interface LevelParams {
  /** How Enchant and the finishes are drawn: plain (classic), the light or the full one. */
  readonly rich: RichMode;
  /** Frame cap in frames per second, 0 for none (display rate). */
  readonly frameCap: number;
  /** Highest device pixel ratio, 0 for native. */
  readonly pixelRatioCap: number;
  /** Render scale, kept apart from the device pixel ratio. */
  readonly renderScale: number;
  /** Detail passed to backgrounds, 0 (lowest) to 3 (extra). */
  readonly detail: number;
  /** Background samples per pixel: 1, or 4 for supersampling. */
  readonly samples: number;
  /** Blur fast backgrounds by sampling across the frame's time step. */
  readonly motionBlur: boolean;
  /** Side of the baked shadow and field textures, in texels. */
  readonly fieldSize: number;
  /** Multisample count for the object layer, 0 to draw it straight to the canvas. */
  readonly objectSamples: number;
  /** Soft glow round the bright parts of the object layer. */
  readonly bloom: boolean;
  /** A fixed ordered dither at the output, against banding. */
  readonly dither: boolean;
  /** Asks for the wide colour (Display P3) drawing buffer where the screen has it. */
  readonly wideGamut: boolean;
  /** Mobius strip segments: along the strip, across it. */
  readonly mobiusSegments: readonly [number, number];
}

const BASE = {
  samples: 1,
  motionBlur: false,
  fieldSize: 256,
  objectSamples: 0,
  bloom: false,
  dither: false,
  wideGamut: false,
  mobiusSegments: [144, 10] as const,
};

export const LEVELS: Readonly<Record<Level, LevelParams>> = {
  ultra: {
    rich: 'full',
    frameCap: 0,
    pixelRatioCap: 0,
    renderScale: 1,
    detail: 3,
    samples: 4,
    motionBlur: true,
    fieldSize: 512,
    objectSamples: 8,
    bloom: true,
    dither: true,
    wideGamut: true,
    mobiusSegments: [288, 20],
  },
  // Max sits between High and Ultra: no cap, native ratio and detail 3 like Ultra, with
  // supersampled backgrounds, a 4 sample object, 512 texel fields, dither and a finer Mobius strip.
  // The motion blur, glow and wide colour stay with Ultra.
  max: {
    rich: 'full',
    frameCap: 0,
    pixelRatioCap: 0,
    renderScale: 1,
    detail: 3,
    ...BASE,
    samples: 4,
    fieldSize: 512,
    objectSamples: 4,
    dither: true,
    mobiusSegments: [216, 14],
  },
  high: { rich: 'light', frameCap: 60, pixelRatioCap: 2, renderScale: 1, detail: 2, ...BASE },
  medium: {
    rich: 'classic',
    frameCap: 30,
    pixelRatioCap: 1.5,
    renderScale: 0.85,
    detail: 1,
    ...BASE,
  },
  low: { rich: 'classic', frameCap: 20, pixelRatioCap: 1, renderScale: 0.7, detail: 0, ...BASE },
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
