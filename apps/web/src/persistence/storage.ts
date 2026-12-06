import { DEFAULT_SETTINGS, STORAGE_KEY, parseStored, serialiseSettings } from '@pi/schema';
import type { Settings } from '@pi/schema';

/** The only place that touches localStorage. Every read is validated. Errors never escape. */
export function loadSettings(): Settings {
  try {
    return parseStored(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: Settings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, serialiseSettings(settings));
  } catch {
    // Storage may be full or blocked. The app keeps running with the values in memory.
  }
}
