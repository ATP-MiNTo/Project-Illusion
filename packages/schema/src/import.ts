import { parseLooksStrict } from './looks.ts';
import type { LookEntry } from './looks.ts';
import { DEFAULT_SETTINGS, fieldSchemas } from './settings.ts';
import type { Settings } from './settings.ts';

/** The marker every exported file carries, so a file of another app is not taken for ours. */
export const EXPORT_APP = 'illusion';
/**
 * The newest version of the export format. 1: settings only. 2: settings and the saved looks. 3: a
 * saved look may hold `every`. A file is written as 3 only when one does, so an older release can
 * still read the others. It is not the version of what is stored.
 */
export const EXPORT_VERSION = 3;
/** The most text an import reads (128 KiB, room for 24 full presets); a bigger file is not ours. */
export const IMPORT_MAX_BYTES = 128 * 1024;
const EXPORTED_MAX = 64;

/** Why a file was refused. The page turns each into one sentence. */
export type ImportFailure = 'not-illusion' | 'newer-version' | 'invalid-values' | 'too-large';

export type ImportResult =
  | {
      readonly ok: true;
      readonly settings: Settings;
      /** The looks of a version 2 or 3 file; null for a file that has none. */
      readonly looks: LookEntry[] | null;
    }
  | { readonly ok: false; readonly reason: ImportFailure };

const TOP_KEYS: ReadonlySet<string> = new Set(['app', 'version', 'exported', 'settings', 'looks']);
const SETTING_KEYS: ReadonlySet<string> = new Set(Object.keys(fieldSchemas));

/** The text of an export file: the app marker, the version, the date, the settings and the looks. */
export function buildSettingsExport(
  settings: Settings,
  exported: string,
  looks: readonly LookEntry[],
): string {
  const version = looks.some((l) => l.every) ? EXPORT_VERSION : 2;
  return JSON.stringify({ app: EXPORT_APP, version, exported, settings, looks }, null, 2);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The strict check of an imported file. Unlike the check of what is stored (which keeps every good
 * field and defaults the rest), this takes all of the file or none of it: the text must be a JSON
 * object with `"app":"illusion"`, version 1, 2 or 3 of the format and a `settings` object whose
 * keys are all known and whose values all pass their schema exactly (the retired `interval` is
 * accepted with any value and dropped). A missing key takes its default (files from older
 * releases have fewer keys). A version 2 or 3 file may also have a `looks` array, checked just as
 * strictly (`every` only in version 3); a version 1 file may not have one. Never throws.
 */
export function parseSettingsImport(text: string): ImportResult {
  if (text.length > IMPORT_MAX_BYTES) return { ok: false, reason: 'too-large' };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'not-illusion' };
  }
  if (!isObject(data) || data.app !== EXPORT_APP) return { ok: false, reason: 'not-illusion' };
  if (typeof data.version !== 'number' || !Number.isInteger(data.version)) {
    return { ok: false, reason: 'not-illusion' };
  }
  if (data.version > EXPORT_VERSION) return { ok: false, reason: 'newer-version' };
  if (data.version < 1) {
    return { ok: false, reason: 'not-illusion' };
  }
  const exported = data.exported;
  if (
    Object.keys(data).some((k) => !TOP_KEYS.has(k)) ||
    (exported !== undefined && (typeof exported !== 'string' || exported.length > EXPORTED_MAX)) ||
    !isObject(data.settings) ||
    (data.looks !== undefined && data.version === 1)
  ) {
    return { ok: false, reason: 'not-illusion' };
  }
  const given = data.settings;
  const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(given)) {
    // Retired in 1.3.0: the reading interval is fixed.
    if (key === 'interval') continue;
    if (!SETTING_KEYS.has(key)) return { ok: false, reason: 'invalid-values' };
    const result = fieldSchemas[key as keyof Settings].safeParse(given[key]);
    if (!result.success) return { ok: false, reason: 'invalid-values' };
    settings[key] = result.data;
  }
  let looks: LookEntry[] | null = null;
  // A file without the list has no looks to bring: the person's own are kept.
  if (data.looks !== undefined) {
    looks = parseLooksStrict(data.looks, data.version === EXPORT_VERSION);
    if (looks === null) return { ok: false, reason: 'invalid-values' };
  }
  return { ok: true, settings: settings as unknown as Settings, looks };
}
