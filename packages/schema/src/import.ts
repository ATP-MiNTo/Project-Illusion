import { DEFAULT_SETTINGS, fieldSchemas } from './settings.ts';
import type { Settings } from './settings.ts';
import { STORAGE_VERSION } from './storage.ts';

/** The marker every exported file carries, so a file of another app is not taken for ours. */
export const EXPORT_APP = 'illusion';
/** The most text an import reads (64 KiB); a bigger file is not ours. */
export const IMPORT_MAX_BYTES = 64 * 1024;
const EXPORTED_MAX = 64;

/** Why a file was refused. The page turns each into one sentence. */
export type ImportFailure = 'not-illusion' | 'newer-version' | 'invalid-values' | 'too-large';

export type ImportResult =
  | { readonly ok: true; readonly settings: Settings }
  | { readonly ok: false; readonly reason: ImportFailure };

const TOP_KEYS: ReadonlySet<string> = new Set(['app', 'version', 'exported', 'settings']);
const SETTING_KEYS: ReadonlySet<string> = new Set(Object.keys(fieldSchemas));

/** The text of an export file: the app marker, the version, the date and the settings. */
export function buildSettingsExport(settings: Settings, exported: string): string {
  return JSON.stringify({ app: EXPORT_APP, version: STORAGE_VERSION, exported, settings }, null, 2);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The strict check of an imported file. Unlike the check of what is stored (which keeps every good
 * field and defaults the rest), this takes all of the file or none of it: the text must be a JSON
 * object with `"app":"illusion"`, this version of the format and a `settings` object whose keys
 * are all known and whose values all pass their schema exactly. A missing key takes its default
 * (files from older releases have fewer keys). Never throws.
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
  if (data.version > STORAGE_VERSION) return { ok: false, reason: 'newer-version' };
  if (data.version !== STORAGE_VERSION) return { ok: false, reason: 'not-illusion' };
  const exported = data.exported;
  if (
    Object.keys(data).some((k) => !TOP_KEYS.has(k)) ||
    (exported !== undefined && (typeof exported !== 'string' || exported.length > EXPORTED_MAX)) ||
    !isObject(data.settings)
  ) {
    return { ok: false, reason: 'not-illusion' };
  }
  const given = data.settings;
  const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(given)) {
    if (!SETTING_KEYS.has(key)) return { ok: false, reason: 'invalid-values' };
    const result = fieldSchemas[key as keyof Settings].safeParse(given[key]);
    if (!result.success) return { ok: false, reason: 'invalid-values' };
    settings[key] = result.data;
  }
  return { ok: true, settings: settings as unknown as Settings };
}
