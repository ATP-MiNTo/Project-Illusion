import { PRESETS } from '@pi/colour';
import type { PresetId } from '@pi/colour';
import type { BackgroundId, ObjectId, Settings } from '@pi/schema';

/** The settings a starting look changes: the two shapes and the two colours. Nothing else. */
export type LookPatch = Pick<
  Settings,
  | 'object'
  | 'background'
  | 'objectPreset'
  | 'objectHue'
  | 'objectStrength'
  | 'backgroundPreset'
  | 'backgroundHue'
  | 'backgroundStrength'
>;

export interface WelcomeLook {
  readonly id: string;
  readonly label: string;
  /** What it is made of, in words. */
  readonly summary: string;
  readonly patch: LookPatch;
}

function look(
  id: string,
  label: string,
  summary: string,
  object: ObjectId,
  background: BackgroundId,
  colour: PresetId,
): WelcomeLook {
  const c = PRESETS[colour];
  return {
    id,
    label,
    summary,
    patch: {
      object,
      background,
      objectPreset: colour,
      objectHue: c.hue,
      objectStrength: c.strength,
      backgroundPreset: colour,
      backgroundHue: c.hue,
      backgroundStrength: c.strength,
    },
  };
}

/**
 * The four starting looks of the welcome, as constant patches in this one place (the starter
 * presets of a later release are built from these).
 */
export const WELCOME_LOOKS: readonly WelcomeLook[] = [
  look('graphite', 'Graphite', 'Cube and tunnel', 'cube', 'tunnel', 'graphite'),
  look('night-calm', 'Night calm', 'Triangle and waves', 'triangle', 'waves', 'midnight'),
  look('focus', 'Focus', 'Möbius and moiré', 'mobius', 'moire', 'lagoon'),
  look('sunday', 'Sunday', 'Square and café', 'square', 'cafe', 'ember'),
];

const KEYS: readonly (keyof LookPatch)[] = [
  'object',
  'background',
  'objectPreset',
  'objectHue',
  'objectStrength',
  'backgroundPreset',
  'backgroundHue',
  'backgroundStrength',
];

/** The look the settings have now, to put back when the welcome is skipped. */
export function currentLook(s: Readonly<Settings>): LookPatch {
  const out: Record<string, unknown> = {};
  for (const key of KEYS) out[key] = s[key];
  return out as unknown as LookPatch;
}
