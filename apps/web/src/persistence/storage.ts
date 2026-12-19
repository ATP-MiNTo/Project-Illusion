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

/**
 * Saves only the changed keys, merged into what is stored now (read and validated first). The
 * app's windows share one stored value, so a window never writes back what another one changed.
 */
export function saveSettings(patch: Partial<Settings>): void {
  try {
    const merged: Settings = { ...loadSettings(), ...patch };
    window.localStorage.setItem(STORAGE_KEY, serialiseSettings(merged));
  } catch {
    // Storage may be full or blocked. The app keeps running with the values in memory.
  }
}

/**
 * Calls `onChange` with the validated stored settings when another window of the app saved (the
 * `storage` event only fires in the other documents). The caller applies them to its state
 * without saving them again. Returns the function that stops listening.
 */
export function watchSettings(onChange: (settings: Settings) => void): () => void {
  const listener = (e: StorageEvent): void => {
    if (e.key !== null && e.key !== STORAGE_KEY) return;
    try {
      onChange(parseStored(e.newValue));
    } catch {
      // A bad value or a handler error never stops the app.
    }
  };
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener('storage', listener);
  };
}

const CHECKED_KEY = 'project-illusion:update-checked-at';

/**
 * When the last automatic update check finished (milliseconds since the epoch), or `null` when
 * none is stored or the value is not a plain non-negative integer. It is not a setting and is
 * kept apart from them, so a reset of the settings does not hide that a check just ran.
 */
export function loadUpdateCheckedAt(): number | null {
  try {
    const text = window.localStorage.getItem(CHECKED_KEY);
    if (text === null || !/^\d{1,15}$/.test(text)) return null;
    const value = Number(text);
    return Number.isSafeInteger(value) ? value : null;
  } catch {
    return null;
  }
}

export function saveUpdateCheckedAt(at: number): void {
  try {
    if (Number.isSafeInteger(at) && at >= 0) window.localStorage.setItem(CHECKED_KEY, String(at));
  } catch {
    // Storage may be full or blocked; the next start then checks once more.
  }
}
