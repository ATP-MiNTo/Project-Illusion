import { PRESETS } from '@pi/colour';
import type { PresetId } from '@pi/colour';
import { parseAppPrefs } from './desktop.ts';
import type { AppPrefs } from './desktop.ts';
import { LOOK_ID_PATTERN } from './id.ts';
import { DEFAULT_SETTINGS, fieldSchemas } from './settings.ts';
import type { BackgroundId, ObjectId, Settings } from './settings.ts';
import { cleanText } from './text.ts';

/**
 * The settings a look holds: what the person sees (the two shapes, the two colours, the motion,
 * the colour animation, the reactions and the sound effects, the shape effects and the size).
 * Everything else (quality, the update check, the sensitivities, the notice and the Background
 * mode rules, the bubble and the auto hide) is global and never part of a look.
 */
export const LOOK_KEYS = [
  'object',
  'background',
  'objectPreset',
  'objectHue',
  'objectStrength',
  'backgroundPreset',
  'backgroundHue',
  'backgroundStrength',
  'objectSpeed',
  'backgroundSpeed',
  'spin',
  'cubeSpin',
  'wheelSpin',
  'floating',
  'whiteDwarf',
  'enchant',
  'finish',
  'dustDetail',
  'reflection',
  'aura',
  'gravity',
  'breatheObject',
  'breatheBackground',
  'rainbowObject',
  'rainbowBackground',
  'objectColourSpeed',
  'backgroundColourSpeed',
  'backgroundDirection',
  'cursorReactions',
  'keyboardReactions',
  'soundLevel',
  'soundPace',
  'soundFrequency',
  'soundPulseObject',
  'soundHueObject',
  'soundPulseBackground',
  'soundHueBackground',
  'hidden',
  'size',
] as const satisfies readonly (keyof Settings)[];

export type LookKey = (typeof LOOK_KEYS)[number];
export type Look = Pick<Settings, LookKey>;

/** Every setting that is not part of a look: with `LOOK_KEYS` it is all of them. */
export const EVERY_KEYS = [
  'soundSensitivity',
  'soundSensitivityObject',
  'soundSensitivityBackground',
  'notifications',
  'notificationReactions',
  'autoHide',
  'showBubble',
  'bubbleAutoHide',
  'bubblePosition',
  'quality',
  'updateCheck',
  'screenAwake',
  'bgPauseFullscreen',
  'bgPauseBattery',
  'bgSlowCovered',
  'richFps',
] as const satisfies readonly (keyof Settings)[];

export type EveryKey = (typeof EVERY_KEYS)[number];
export type EverySettings = Pick<Settings, EveryKey>;

/** What an "Every setting" preset holds beyond the picture. */
export interface EveryData {
  readonly settings: EverySettings;
  /** Only when it was saved in the desktop app. */
  readonly app?: AppPrefs;
}

/** One saved look: a stable id, the name the person gave it and the settings it holds. */
export interface LookEntry {
  readonly id: string;
  readonly name: string;
  readonly look: Look;
  /** Present for an "Every setting" preset. A screen or the screensaver uses `look` only. */
  readonly every?: EveryData;
}

/** The most looks that are kept. */
export const LOOKS_MAX = 24;
/** The longest name, in characters. */
export const LOOK_NAME_MAX = 40;
export const LOOKS_STORAGE_KEY = 'project-illusion:looks';
export const LOOKS_STORAGE_VERSION = 1;

function pick(settings: Readonly<Settings>, keys: readonly (keyof Settings)[]): unknown {
  const out: Record<string, unknown> = {};
  for (const key of keys) out[key] = settings[key];
  return out;
}

/** The look the settings hold now. */
export function lookOf(settings: Readonly<Settings>): Look {
  return pick(settings, LOOK_KEYS) as Look;
}

/** What an "Every setting" preset keeps of the settings (and of the desktop app) now. */
export function everyOf(settings: Readonly<Settings>, app?: AppPrefs): EveryData {
  const data = pick(settings, EVERY_KEYS) as EverySettings;
  return app ? { settings: data, app } : { settings: data };
}

/** The one change that applying `entry` makes to the settings. */
export function presetPatch(entry: LookEntry): Partial<Settings> {
  return { ...entry.look, ...entry.every?.settings };
}

/** The default look: the look fields of the default settings. */
export function defaultLook(): Look {
  return lookOf(DEFAULT_SETTINGS);
}

export function lookEquals(a: Readonly<Look>, b: Readonly<Look>): boolean {
  for (const key of LOOK_KEYS) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

/** A short text that changes whenever any field of the look changes. For redrawing a thumbnail. */
export function lookKey(look: Readonly<Look>): string {
  let out = '';
  for (const key of LOOK_KEYS) out += `${String(look[key])}|`;
  return out;
}

/** The first preset whose saved settings all equal `current`, or null. */
export function activeLookId(
  entries: readonly LookEntry[],
  current: Readonly<Look & Partial<EverySettings>>,
): string | null {
  for (const entry of entries) {
    if (!lookEquals(entry.look, current)) continue;
    const every = entry.every?.settings;
    if (every && EVERY_KEYS.some((key) => every[key] !== current[key])) continue;
    return entry.id;
  }
  return null;
}

/** An id from a name: lowercase letters, digits and hyphens, made unique among `existing`. */
export function makeLookId(name: string, existing: Iterable<string>): string {
  // "same" is how the screensaver's route says "the current look".
  const taken = new Set(existing).add('same');
  let base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36)
    .replace(/-+$/g, '');
  if (base === '') base = 'look';
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${String(n)}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * A name nobody has yet: `name` cleaned and cut to 40 characters, with " (2)", " (3)" and so on
 * added when another look has it (case does not matter). Null when `name` is empty once cleaned.
 */
export function uniqueLookName(name: string, existing: Iterable<string>): string | null {
  const clean = cleanText(name, LOOK_NAME_MAX);
  if (clean === null) return null;
  const taken = new Set<string>();
  for (const n of existing) taken.add(n.toLowerCase());
  if (!taken.has(clean.toLowerCase())) return clean;
  for (let n = 2; ; n += 1) {
    const suffix = ` (${String(n)})`;
    const candidate = `${clean.slice(0, LOOK_NAME_MAX - suffix.length).trimEnd()}${suffix}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Each field alone: a bad or missing one takes the default. */
function lenientFields(raw: unknown, keys: readonly (keyof Settings)[]): unknown {
  const source = isObject(raw) ? raw : {};
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const result = fieldSchemas[key].safeParse(source[key]);
    out[key] = result.success ? result.data : DEFAULT_SETTINGS[key];
  }
  return out;
}

/**
 * Strict: every key known and every value valid, or null. A missing key takes the default (a
 * file from an older release has fewer fields).
 */
function strictFields(raw: unknown, keys: readonly (keyof Settings)[]): unknown {
  if (!isObject(raw)) return null;
  const out: Record<string, unknown> = {};
  const known = new Set<string>(keys);
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) return null;
  }
  for (const key of keys) {
    if (!(key in raw)) {
      out[key] = DEFAULT_SETTINGS[key];
      continue;
    }
    const result = fieldSchemas[key].safeParse(raw[key]);
    if (!result.success) return null;
    out[key] = result.data;
  }
  return out;
}

/** A stored `every`: not an object leaves a picture-only preset; a bad field takes its default. */
function lenientEvery(raw: unknown): EveryData | undefined {
  if (!isObject(raw)) return undefined;
  const settings = lenientFields(raw.settings, EVERY_KEYS) as EverySettings;
  const app = isObject(raw.app) ? parseAppPrefs(raw.app, false) : null;
  return app ? { settings, app } : { settings };
}

const EVERY_DATA_KEYS: ReadonlySet<string> = new Set(['settings', 'app']);

function strictEvery(raw: unknown): EveryData | null {
  if (!isObject(raw) || Object.keys(raw).some((k) => !EVERY_DATA_KEYS.has(k))) return null;
  const settings = strictFields(raw.settings, EVERY_KEYS) as EverySettings | null;
  if (settings === null) return null;
  if (raw.app === undefined) return { settings };
  const app = isObject(raw.app) ? parseAppPrefs(raw.app, true) : null;
  return app ? { settings, app } : null;
}

const ENTRY_KEYS: ReadonlySet<string> = new Set(['id', 'name', 'look', 'every']);

/**
 * The strict check of a list of looks from an imported file: at most 24, each with exactly an id,
 * a name, a look and (where `allowEvery`) an optional `every`, ids valid and unique, names already
 * clean, every field valid. All or null.
 */
export function parseLooksStrict(raw: unknown, allowEvery = true): LookEntry[] | null {
  if (!Array.isArray(raw) || raw.length > LOOKS_MAX) return null;
  const ids = new Set<string>();
  const out: LookEntry[] = [];
  for (const item of raw as unknown[]) {
    if (!isObject(item) || Object.keys(item).some((k) => !ENTRY_KEYS.has(k))) return null;
    const { id, name } = item;
    if (typeof id !== 'string' || !LOOK_ID_PATTERN.test(id) || ids.has(id)) return null;
    if (typeof name !== 'string' || cleanText(name, LOOK_NAME_MAX) !== name) return null;
    const look = strictFields(item.look, LOOK_KEYS) as Look | null;
    if (look === null) return null;
    let every: EveryData | null = null;
    if (item.every !== undefined) {
      every = allowEvery ? strictEvery(item.every) : null;
      if (every === null) return null;
    }
    ids.add(id);
    out.push(every ? { id, name, look, every } : { id, name, look });
  }
  return out;
}

/**
 * What the page keeps: the starters when nothing is stored (or the text is not ours), otherwise
 * the stored list with each bad entry dropped and each bad field of a look put back to its
 * default. At most 24; the first of two equal ids wins. Never throws.
 */
export function parseLooksStored(text: string | null): LookEntry[] {
  if (text === null) return starterLooks();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return starterLooks();
  }
  if (!isObject(data) || data.version !== LOOKS_STORAGE_VERSION || !Array.isArray(data.looks)) {
    return starterLooks();
  }
  const ids = new Set<string>();
  const out: LookEntry[] = [];
  for (const item of data.looks as unknown[]) {
    if (out.length >= LOOKS_MAX) break;
    if (!isObject(item)) continue;
    const { id } = item;
    if (typeof id !== 'string' || !LOOK_ID_PATTERN.test(id) || ids.has(id)) continue;
    const name = cleanText(item.name, LOOK_NAME_MAX);
    if (name === null) continue;
    ids.add(id);
    const look = lenientFields(item.look, LOOK_KEYS) as Look;
    const every = lenientEvery(item.every);
    out.push(every ? { id, name, look, every } : { id, name, look });
  }
  return out;
}

export function serialiseLooks(entries: readonly LookEntry[]): string {
  return JSON.stringify({ version: LOOKS_STORAGE_VERSION, looks: entries.slice(0, LOOKS_MAX) });
}

/** A starter look with the words the welcome shows for it. */
export interface StarterLook extends LookEntry {
  /** What it is made of, in words. */
  readonly summary: string;
}

function starter(
  id: string,
  name: string,
  summary: string,
  object: ObjectId,
  background: BackgroundId,
  colour: PresetId,
): StarterLook {
  const c = PRESETS[colour];
  return {
    id,
    name,
    summary,
    look: {
      ...defaultLook(),
      object,
      background,
      objectPreset: colour,
      objectHue: c.hue,
      objectStrength: c.strength,
      backgroundPreset: colour,
      backgroundHue: c.hue,
      backgroundStrength: c.strength,
    },
  };
}

/** The four starting looks: the welcome offers them and the Presets page starts with them. */
export const STARTER_LOOKS: readonly StarterLook[] = [
  starter('graphite', 'Graphite', 'Cube and tunnel', 'cube', 'tunnel', 'graphite'),
  starter('night-calm', 'Night calm', 'Triangle and waves', 'triangle', 'waves', 'midnight'),
  starter('focus', 'Focus', 'Möbius and moiré', 'mobius', 'moire', 'lagoon'),
  starter('sunday', 'Sunday', 'Square and café', 'square', 'cafe', 'ember'),
];

/** A fresh list of the starters (what is shown while nothing of the person's own is stored). */
export function starterLooks(): LookEntry[] {
  return STARTER_LOOKS.map((s) => ({ id: s.id, name: s.name, look: { ...s.look } }));
}
