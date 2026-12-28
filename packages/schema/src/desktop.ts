/**
 * The values the desktop app keeps that the page may read, save in a preset and send back. They
 * live in `app.json` (Rust), not in the page's settings.
 */
import { LOOK_ID_PATTERN } from './id.ts';

/** The minutes of idle time before the screensaver opens. */
export const SAVER_AFTER_CHOICES = [1, 5, 10, 15, 30] as const;
export type SaverAfter = (typeof SAVER_AFTER_CHOICES)[number];
/** The percent the settings window may be see-through: 0 to 75 in steps of 5. */
export const SEE_THROUGH_CHOICES = [
  0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75,
] as const;
export type SeeThrough = (typeof SEE_THROUGH_CHOICES)[number];
/** What the screensaver shows: the current look, or a preset's look. */
export type SaverLook = 'same' | `look:${string}`;

/** What an "Every setting" preset keeps of the desktop app. */
export interface AppPrefs {
  readonly saverOn: boolean;
  readonly saverAfter: SaverAfter;
  readonly saverLook: SaverLook;
  readonly seeThrough: SeeThrough;
}

export const DEFAULT_APP_PREFS: AppPrefs = {
  saverOn: false,
  saverAfter: 10,
  saverLook: 'same',
  seeThrough: 0,
};

export function isSaverAfter(value: unknown): value is SaverAfter {
  return SAVER_AFTER_CHOICES.some((n) => n === value);
}

export function isSeeThrough(value: unknown): value is SeeThrough {
  return SEE_THROUGH_CHOICES.some((n) => n === value);
}

export function isSaverLook(value: unknown): value is SaverLook {
  return (
    value === 'same' ||
    (typeof value === 'string' && value.startsWith('look:') && LOOK_ID_PATTERN.test(value.slice(5)))
  );
}

const CHECKS: Readonly<Record<keyof AppPrefs, (v: unknown) => boolean>> = {
  saverOn: (v) => typeof v === 'boolean',
  saverAfter: isSaverAfter,
  saverLook: isSaverLook,
  seeThrough: isSeeThrough,
};

/**
 * Strict: null on an unknown key or a bad value. Lenient: a bad field takes its default. A
 * missing field takes its default in both.
 */
export function parseAppPrefs(raw: Record<string, unknown>, strict: boolean): AppPrefs | null {
  if (strict && Object.keys(raw).some((k) => !Object.hasOwn(CHECKS, k))) return null;
  const out: Record<string, unknown> = { ...DEFAULT_APP_PREFS };
  for (const [key, ok] of Object.entries(CHECKS)) {
    if (!(key in raw)) continue;
    if (ok(raw[key])) out[key] = raw[key];
    else if (strict) return null;
  }
  return out as unknown as AppPrefs;
}
