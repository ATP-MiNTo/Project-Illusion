import {
  DEFAULT_SETTINGS,
  LOOKS_STORAGE_KEY,
  STORAGE_KEY,
  parseLooksStored,
  parseStored,
  serialiseLooks,
  serialiseSettings,
} from '@pi/schema';
import type { LookEntry, Settings } from '@pi/schema';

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

/**
 * The saved looks (the Presets page), validated on every read. While nothing is stored the four
 * starters are returned and nothing is written: only a person's own save, rename, update,
 * duplicate, delete or import writes the key (so the first-run test never sees it).
 */
export function loadLooks(): LookEntry[] {
  try {
    return parseLooksStored(window.localStorage.getItem(LOOKS_STORAGE_KEY));
  } catch {
    return parseLooksStored(null);
  }
}

/** Stores the whole list of looks. Returns false when storage refused. */
export function saveLooks(looks: readonly LookEntry[]): boolean {
  try {
    window.localStorage.setItem(LOOKS_STORAGE_KEY, serialiseLooks(looks));
    return true;
  } catch {
    return false;
  }
}

/** Forgets the saved looks: the starters come back. Returns false when storage refused. */
export function removeLooks(): boolean {
  try {
    window.localStorage.removeItem(LOOKS_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * Calls `onChange` with the validated stored looks when another window saved them (the `storage`
 * event only fires in the other documents). Returns the function that stops listening.
 */
export function watchLooks(onChange: (looks: LookEntry[]) => void): () => void {
  const listener = (e: StorageEvent): void => {
    if (e.key !== null && e.key !== LOOKS_STORAGE_KEY) return;
    try {
      onChange(parseLooksStored(e.newValue));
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

/** Every key this app writes starts with this; nothing else in localStorage is ever touched. */
const KEY_PREFIX = 'project-illusion:';

/**
 * Replaces the stored settings with `settings` as they are (not merged into what is there). For
 * an import and a reset. The other window takes it through the `storage` event. Returns false
 * when storage refused.
 */
export function replaceSettings(settings: Settings): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, serialiseSettings(settings));
    return true;
  } catch {
    return false;
  }
}

/** Puts every setting back to its default. The update check time and the welcome marker stay. */
export function resetSettings(): boolean {
  return replaceSettings({ ...DEFAULT_SETTINGS });
}

/**
 * Removes every key of this app (`project-illusion:...`) and no other. For "Delete data": after
 * it the next start is like a new install. Returns false when storage refused.
 */
export function clearAllStoredData(): boolean {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key?.startsWith(KEY_PREFIX)) keys.push(key);
    }
    for (const key of keys) window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

const WELCOME_KEY = 'project-illusion:welcomed';
const WELCOME_PENDING = 'pending';
const WELCOME_DONE = /^done:\d{1,4}\.\d{1,4}\.\d{1,4}$/;

/**
 * Whether the first-run welcome shows now. Read once at start, before anything else can write a
 * key of this app (the update check stores one). The welcome shows when the app has stored
 * nothing at all (a new install, or one whose data was deleted), and again while an earlier
 * welcome was shown but never finished. It never shows once it finished or was skipped, and
 * never for a person who already has settings or an update check stored. Showing it writes the
 * pending marker at once, so a quit in the middle does not lose it.
 */
export function beginWelcome(): boolean {
  try {
    const marker = window.localStorage.getItem(WELCOME_KEY);
    if (marker !== null && WELCOME_DONE.test(marker)) return false;
    if (marker !== WELCOME_PENDING) {
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (key !== null && key.startsWith(KEY_PREFIX) && key !== WELCOME_KEY) return false;
      }
      window.localStorage.setItem(WELCOME_KEY, WELCOME_PENDING);
    }
    return true;
  } catch {
    return false;
  }
}

/** The welcome finished or was skipped: it does not show again. `version` is `x.y.z`. */
export function finishWelcome(version: string): void {
  try {
    if (/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version)) {
      window.localStorage.setItem(WELCOME_KEY, `done:${version}`);
    }
  } catch {
    // The welcome may show once more at the next start.
  }
}
