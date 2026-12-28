import {
  EVERY_KEYS,
  LOOKS_MAX,
  LOOK_KEYS,
  activeLookId,
  makeLookId,
  presetPatch,
  uniqueLookName,
} from '@pi/schema';
import type { AppPrefs, EveryData, Look, LookEntry, Settings } from '@pi/schema';
import { loadLooks, saveLooks } from '../persistence/storage.ts';
import type { AppState } from '../store/state.ts';
import { applyAppPrefs, getAppSetup } from './app-client.ts';

/**
 * The rules of the saved looks, in one place for the Home page of the menu and its Presets page:
 * where the list comes from (the person's own, or the four starters while they have saved none),
 * how a look is applied (one saved commit) and how the current look is saved under a new name
 * (a unique name, a unique id, at most 24, the whole list written once). The storage format is
 * not touched here: `persistence/` reads and writes the key.
 */

/** The app takes one apply a second; this is that with a margin. */
const APPLY_RETRY_MS = 1100;
const APPLY_TRIES = 3;

/** The saved looks, or the starters while nothing is saved. One storage read per call. */
export function listLooks(): LookEntry[] {
  return loadLooks();
}

export interface ApplyTarget {
  commit(patch: Partial<Settings>): void;
  readonly store: { get(): Readonly<AppState> };
  /** The app took the screensaver and opacity of an "Every setting" preset: read them again. */
  appApplied?(): void;
  /** The app did not take them. */
  appFailed?(): void;
}

interface AppJob {
  readonly prefs: AppPrefs;
  readonly target: ApplyTarget;
}

/** The newest values the app has not taken yet. A newer preset replaces them. */
let wanted: AppJob | null = null;
let sending = false;

/** One request at a time, and only the newest values: a "too soon" answer is tried again. */
async function sendWanted(): Promise<void> {
  if (sending) return;
  sending = true;
  let last: AppJob | null = null;
  let tries = 0;
  while (wanted) {
    const job: AppJob = wanted;
    if (job !== last) tries = 0;
    last = job;
    tries += 1;
    const status = await applyAppPrefs(job.prefs);
    if (status === 429 && tries < APPLY_TRIES) {
      await new Promise((done) => window.setTimeout(done, APPLY_RETRY_MS));
    } else if (wanted === job) {
      wanted = null;
      if (status === 202) job.target.appApplied?.();
      else job.target.appFailed?.();
    }
  }
  sending = false;
}

/**
 * Applies a preset: its settings as one saved commit (so a tray or another window sees one
 * change) and, for an "Every setting" one in the desktop app, the app's values in one request.
 */
export function applyLook(target: ApplyTarget, entry: LookEntry): void {
  target.commit(presetPatch(entry));
  const app = entry.every?.app;
  if (!app || !target.store.get().appDesktop) return;
  // A screensaver preset that is gone means the current look.
  const gone =
    app.saverLook !== 'same' && !listLooks().some((l) => `look:${l.id}` === app.saverLook);
  wanted = { prefs: gone ? { ...app, saverLook: 'same' } : app, target };
  void sendWanted();
}

/** What the desktop app keeps that a preset holds, or undefined outside it. */
export async function readAppPrefs(): Promise<AppPrefs | undefined> {
  const startup = (await getAppSetup())?.startup;
  if (!startup?.saverAvailable) return undefined;
  const { saverOn, saverAfter, saverLook, seeThrough } = startup;
  return { saverOn, saverAfter, saverLook, seeThrough };
}

/** The first preset that equals the current settings, or null. */
export function currentLookId(
  entries: readonly LookEntry[],
  settings: Readonly<Settings>,
): string | null {
  return activeLookId(entries, settings);
}

export type SaveLookOutcome =
  | { readonly status: 'saved'; readonly entries: LookEntry[]; readonly entry: LookEntry }
  /** The list already holds the most looks that are kept. */
  | { readonly status: 'full' }
  /** The name is empty once cleaned. */
  | { readonly status: 'name' }
  /** Storage refused the write; nothing changed. */
  | { readonly status: 'failed' };

/** Saves `look` as a new entry at the end of `entries` under a name nobody has yet. */
export function saveLook(
  entries: readonly LookEntry[],
  rawName: string,
  look: Look,
  every?: EveryData,
): SaveLookOutcome {
  if (entries.length >= LOOKS_MAX) return { status: 'full' };
  const name = uniqueLookName(
    rawName,
    entries.map((e) => e.name),
  );
  if (name === null) return { status: 'name' };
  const entry: LookEntry = {
    id: makeLookId(
      name,
      entries.map((e) => e.id),
    ),
    name,
    look,
    ...(every ? { every } : {}),
  };
  const next = [...entries, entry];
  if (!saveLooks(next)) return { status: 'failed' };
  return { status: 'saved', entries: next, entry };
}

export type DeleteLookOutcome =
  | { readonly status: 'deleted'; readonly entries: LookEntry[] }
  /** No look has that id (another window deleted it first); nothing was written. */
  | { readonly status: 'missing' }
  /** Storage refused the write; nothing changed. */
  | { readonly status: 'failed' };

/**
 * Deletes the look `id` from `entries` and writes the whole list once. The starters are
 * deleted the same way as the person's own looks. The last look leaves a stored empty list (the
 * key stays), so the starters never come back: they are only shown while nothing is stored.
 */
export function deleteLook(entries: readonly LookEntry[], id: string): DeleteLookOutcome {
  const next = entries.filter((e) => e.id !== id);
  if (next.length === entries.length) return { status: 'missing' };
  if (!saveLooks(next)) return { status: 'failed' };
  return { status: 'deleted', entries: next };
}

/**
 * A selector for `store.subscribe` that answers a number which changes only when a setting a
 * preset can hold changed. It compares the fields one by one against the last answer and builds
 * no text, so a store change that is not about the look costs a short loop and no allocation.
 */
export function createLookVersion(): (s: Readonly<Settings>) => number {
  const keys = [...LOOK_KEYS, ...EVERY_KEYS];
  const last: Record<string, unknown> = {};
  let version = 0;
  return (s) => {
    let changed = false;
    for (const key of keys) {
      if (!Object.is(last[key], s[key])) {
        last[key] = s[key];
        changed = true;
      }
    }
    if (changed) version += 1;
    return version;
  };
}
