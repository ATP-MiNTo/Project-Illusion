import { STARTER_LOOKS } from '@pi/schema';
import type { Settings } from '@pi/schema';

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

/** The shapes and colours of `s`, and nothing else. */
export function currentLook(s: Readonly<Settings>): LookPatch {
  const out: Record<string, unknown> = {};
  for (const key of KEYS) out[key] = s[key];
  return out as unknown as LookPatch;
}

/**
 * The four starting looks of the welcome: the starter looks of the package (the same ones the
 * Presets page starts with), each reduced to its shapes and colours so that choosing one never
 * touches the motion or any other setting.
 */
export const WELCOME_LOOKS: readonly WelcomeLook[] = STARTER_LOOKS.map((l) => ({
  id: l.id,
  label: l.name,
  summary: l.summary,
  patch: currentLook(l.look as Settings),
}));
