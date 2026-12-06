import { DEFAULT_SETTINGS, parseSettings } from './settings.ts';
import type { Settings } from './settings.ts';

export const STORAGE_KEY = 'project-illusion:settings';
export const STORAGE_VERSION = 1;

/** Turns the raw stored text into valid settings. Never throws. */
export function parseStored(text: string | null): Settings {
  if (text === null) return { ...DEFAULT_SETTINGS };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
  if (typeof data !== 'object' || data === null) return { ...DEFAULT_SETTINGS };
  const envelope = data as { version?: unknown; settings?: unknown };
  if (envelope.version !== STORAGE_VERSION) return { ...DEFAULT_SETTINGS };
  return parseSettings(envelope.settings);
}

export function serialiseSettings(settings: Settings): string {
  return JSON.stringify({ version: STORAGE_VERSION, settings });
}
