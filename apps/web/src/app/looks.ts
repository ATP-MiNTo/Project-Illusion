import { LOOKS_MAX, LOOK_KEYS, activeLookId, lookOf, makeLookId, uniqueLookName } from '@pi/schema';
import type { Look, LookEntry, Settings } from '@pi/schema';
import { loadLooks, saveLooks } from '../persistence/storage.ts';

/**
 * The rules of the saved looks, in one place for the Home page of the menu and the Presets page
 * of the settings window: where the list comes from (the person's own, or the four starters while
 * they have saved none), how a look is applied (one saved commit) and how the current look is
 * saved under a new name (a unique name, a unique id, at most 24, the whole list written once).
 * The storage format is not touched here: `persistence/` reads and writes the key.
 */

/** The saved looks, or the starters while nothing is saved. One storage read per call. */
export function listLooks(): LookEntry[] {
  return loadLooks();
}

/** Applies a look as one saved commit, so a tray or another window sees one change. */
export function applyLook(
  target: { commit(patch: Partial<Settings>): void },
  entry: LookEntry,
): void {
  target.commit({ ...entry.look });
}

/** The first look that equals the current settings, or null. */
export function currentLookId(
  entries: readonly LookEntry[],
  settings: Readonly<Settings>,
): string | null {
  return activeLookId(entries, lookOf(settings));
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
 * A selector for `store.subscribe` that answers a number which changes only when a field of a
 * look changed. It compares the fields one by one against the last answer and builds no text, so
 * a store change that is not about the look costs a short loop and no allocation.
 */
export function createLookVersion(): (s: Readonly<Settings>) => number {
  const last: Record<string, unknown> = {};
  let version = 0;
  return (s) => {
    let changed = false;
    for (const key of LOOK_KEYS) {
      if (!Object.is(last[key], s[key])) {
        last[key] = s[key];
        changed = true;
      }
    }
    if (changed) version += 1;
    return version;
  };
}
