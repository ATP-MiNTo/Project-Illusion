import { PRESETS, PRESET_IDS } from '@pi/colour';
import type { PresetId } from '@pi/colour';
import { z } from 'zod';

export const OBJECT_IDS = [
  'triangle',
  'cube',
  'trident',
  'mobius',
  'square',
  'pentagon',
  'rhombus',
] as const;
export type ObjectId = (typeof OBJECT_IDS)[number];

export const BACKGROUND_IDS = [
  'tunnel',
  'grid',
  'moire',
  'waves',
  'cafe',
  'scintillating',
  'zollner',
  'fraser',
] as const;
export type BackgroundId = (typeof BACKGROUND_IDS)[number];

export const QUALITY_IDS = ['auto', 'max', 'high', 'medium', 'low'] as const;
export type QualityId = (typeof QUALITY_IDS)[number];

export const INTERVALS = [5, 15, 25, 50, 100] as const;
export type Interval = (typeof INTERVALS)[number];

export const SPIN_IDS = ['cw', 'ccw'] as const;
export type Spin = (typeof SPIN_IDS)[number];

export interface Settings {
  object: ObjectId;
  background: BackgroundId;
  preset: PresetId;
  hue: number;
  strength: number;
  objectSpeed: number;
  backgroundSpeed: number;
  spin: Spin;
  hidden: boolean;
  autoHide: boolean;
  size: number;
  quality: QualityId;
  interval: Interval;
}

export const SPEED_STEP = 0.25;
export const SIZE_MIN = 0.5;
export const SIZE_MAX = 1.5;
export const SIZE_STEP = 0.05;

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  object: 'triangle',
  background: 'tunnel',
  preset: 'midnight',
  hue: PRESETS.midnight.hue,
  strength: PRESETS.midnight.strength,
  objectSpeed: 1,
  backgroundSpeed: 1,
  spin: 'cw',
  hidden: false,
  autoHide: false,
  size: 1,
  quality: 'auto',
  interval: 15,
};

const speedSchema = z
  .number()
  .min(0)
  .max(2)
  .refine((v) => Math.abs(v / SPEED_STEP - Math.round(v / SPEED_STEP)) < 1e-9);

const fieldSchemas = {
  object: z.enum(OBJECT_IDS),
  background: z.enum(BACKGROUND_IDS),
  preset: z.enum(PRESET_IDS),
  hue: z.number().min(0).max(360),
  strength: z.number().min(0).max(100),
  objectSpeed: speedSchema,
  backgroundSpeed: speedSchema,
  spin: z.enum(SPIN_IDS),
  hidden: z.boolean(),
  autoHide: z.boolean(),
  size: z.number().min(SIZE_MIN).max(SIZE_MAX),
  quality: z.enum(QUALITY_IDS),
  interval: z.union([z.literal(5), z.literal(15), z.literal(25), z.literal(50), z.literal(100)]),
} as const;

function field<K extends keyof Settings>(
  source: Record<string, unknown>,
  key: K,
  fallback: Settings[K],
): Settings[K] {
  const result = fieldSchemas[key].safeParse(source[key]);
  return result.success ? (result.data as Settings[K]) : fallback;
}

/** Validates every field on its own. A bad field falls back alone; the rest is kept. */
export function parseSettings(raw: unknown): Settings {
  const source: Record<string, unknown> =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const d = DEFAULT_SETTINGS;
  const preset = field(source, 'preset', d.preset);
  const presetValues = PRESETS[preset];
  return {
    object: field(source, 'object', d.object),
    background: field(source, 'background', d.background),
    preset,
    hue: field(source, 'hue', presetValues.hue),
    strength: field(source, 'strength', presetValues.strength),
    objectSpeed: field(source, 'objectSpeed', d.objectSpeed),
    backgroundSpeed: field(source, 'backgroundSpeed', d.backgroundSpeed),
    spin: field(source, 'spin', d.spin),
    hidden: field(source, 'hidden', d.hidden),
    autoHide: field(source, 'autoHide', d.autoHide),
    size: field(source, 'size', d.size),
    quality: field(source, 'quality', d.quality),
    interval: field(source, 'interval', d.interval),
  };
}
