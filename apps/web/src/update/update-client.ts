import { CLIENT_HEADERS } from '../media/media-poller.ts';

export type UpdateStateName =
  | 'idle'
  | 'checking'
  | 'none'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'deferred'
  | 'installing'
  | 'error';

/** When the download is meant to be installed: as soon as it is ready, or at the next start. */
export type UpdateMode = 'now' | 'next';

/** Bytes downloaded so far and the total, or `null` when the server did not say. */
export interface UpdateProgress {
  readonly done: number;
  readonly total: number | null;
}

/** The notes of the update that was just installed, merged from the old version to this one. */
export interface UpdateWhatsNew {
  readonly from: string;
  readonly entries: readonly UpdateEntry[];
}

export interface UpdateGroup {
  readonly title: string;
  readonly items: readonly string[];
}

export interface UpdateEntry {
  readonly version: string;
  /** `YYYY-MM-DD`, or '' when the release notes had none. */
  readonly date: string;
  readonly groups: readonly UpdateGroup[];
}

/** What `GET /api/update` and `POST /api/update/check` answer, after validation. */
export interface UpdateSnapshot {
  readonly supported: boolean;
  /** False when this copy must not install (started by HomeBase and not managed), or when unsupported. */
  readonly installable: boolean;
  readonly state: UpdateStateName;
  readonly latest: string | null;
  readonly entries: readonly UpdateEntry[];
  readonly mode: UpdateMode | null;
  /** Only while downloading. */
  readonly progress: UpdateProgress | null;
  readonly whatsNew: UpdateWhatsNew | null;
  /** True when HomeBase installs the update for this copy (a managed HomeBase run). */
  readonly homebase: boolean;
  /** True when the helper can pull the latest main into its own git checkout (browser build only). */
  readonly source: boolean;
}

/** The snapshot of a helper that does not update itself (the browser build). */
export const UNSUPPORTED: UpdateSnapshot = {
  supported: false,
  installable: false,
  state: 'idle',
  latest: null,
  entries: [],
  mode: null,
  progress: null,
  whatsNew: null,
  homebase: false,
  source: false,
};

export const GET_TIMEOUT_MS = 4000;
/** The backend gives a fetch 20 s; the page waits a little longer than that. */
export const CHECK_TIMEOUT_MS = 25000;
const POST_TIMEOUT_MS = 4000;
/** The helper gives the fetch 60 s; the page waits a little longer. */
export const PULL_TIMEOUT_MS = 75000;

const STATES: ReadonlySet<string> = new Set<UpdateStateName>([
  'idle',
  'checking',
  'none',
  'available',
  'downloading',
  'ready',
  'deferred',
  'installing',
  'error',
]);
const KEYS: ReadonlySet<string> = new Set([
  'supported',
  'installable',
  'state',
  'current',
  'latest',
  'entries',
  'mode',
  'progress',
  'whatsNew',
  'homebase',
  'source',
]);
const PROGRESS_KEYS: ReadonlySet<string> = new Set(['done', 'total']);
const WHATS_NEW_KEYS: ReadonlySet<string> = new Set(['from', 'entries']);
/** No installer is anywhere near this size; it only bounds what the page believes. */
const MAX_BYTES = 1e13;
const VERSION = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;
const DATE = /^(?:\d{4}-\d{2}-\d{2})?$/;
const MAX_ENTRIES = 30;
const MAX_GROUPS = 8;
const MAX_ITEMS = 40;
const MAX_TITLE = 40;
const MAX_ITEM = 600;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseGroup(value: unknown): UpdateGroup | null {
  if (!isRecord(value) || typeof value.title !== 'string' || !Array.isArray(value.items)) {
    return null;
  }
  if (value.title.length === 0 || value.title.length > MAX_TITLE) return null;
  if (value.items.length > MAX_ITEMS) return null;
  const items: string[] = [];
  for (const item of value.items as unknown[]) {
    if (typeof item !== 'string' || item.length === 0 || item.length > MAX_ITEM) return null;
    items.push(item);
  }
  return { title: value.title, items };
}

function parseEntry(value: unknown): UpdateEntry | null {
  if (!isRecord(value) || typeof value.version !== 'string' || typeof value.date !== 'string') {
    return null;
  }
  if (!VERSION.test(value.version) || !DATE.test(value.date) || !Array.isArray(value.groups)) {
    return null;
  }
  if (value.groups.length > MAX_GROUPS) return null;
  const groups: UpdateGroup[] = [];
  for (const raw of value.groups as unknown[]) {
    const group = parseGroup(raw);
    if (!group) return null;
    groups.push(group);
  }
  return { version: value.version, date: value.date, groups };
}

function parseEntries(value: unknown): UpdateEntry[] | null {
  if (!Array.isArray(value) || value.length > MAX_ENTRIES) return null;
  const entries: UpdateEntry[] = [];
  for (const raw of value as unknown[]) {
    const entry = parseEntry(raw);
    if (!entry) return null;
    entries.push(entry);
  }
  return entries;
}

function parseByteCount(value: unknown): number | null {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= MAX_BYTES
    ? value
    : null;
}

/** `undefined` for a malformed value, `null` for none. */
function parseProgress(value: unknown): UpdateProgress | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || Object.keys(value).some((k) => !PROGRESS_KEYS.has(k))) return undefined;
  const done = parseByteCount(value.done);
  if (done === null) return undefined;
  if (value.total === null) return { done, total: null };
  const total = parseByteCount(value.total);
  return total === null ? undefined : { done, total };
}

/** `undefined` for a malformed value, `null` for none. */
function parseWhatsNew(value: unknown): UpdateWhatsNew | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || Object.keys(value).some((k) => !WHATS_NEW_KEYS.has(k))) return undefined;
  if (typeof value.from !== 'string' || !VERSION.test(value.from)) return undefined;
  const entries = parseEntries(value.entries);
  return entries === null ? undefined : { from: value.from, entries };
}

/**
 * Checks a response strictly before anything uses it. `{"supported":false}` (the browser build)
 * and the unsupported desktop answer both give `UNSUPPORTED`. Anything malformed gives `null`.
 */
export function parseUpdate(body: unknown): UpdateSnapshot | null {
  if (!isRecord(body) || typeof body.supported !== 'boolean') return null;
  if (!body.supported) return body.source === true ? { ...UNSUPPORTED, source: true } : UNSUPPORTED;
  if (Object.keys(body).some((k) => !KEYS.has(k))) return null;
  if (typeof body.installable !== 'boolean' || typeof body.homebase !== 'boolean') return null;
  if (typeof body.state !== 'string' || !STATES.has(body.state)) return null;
  if (typeof body.current !== 'string' || !VERSION.test(body.current)) return null;
  const latest = body.latest;
  if (latest !== null && (typeof latest !== 'string' || !VERSION.test(latest))) return null;
  const entries = parseEntries(body.entries);
  if (entries === null) return null;
  const mode = body.mode;
  if (mode !== null && mode !== 'now' && mode !== 'next') return null;
  const progress = parseProgress(body.progress);
  const whatsNew = parseWhatsNew(body.whatsNew);
  if (progress === undefined || whatsNew === undefined) return null;
  return {
    supported: true,
    installable: body.installable,
    state: body.state as UpdateStateName,
    latest,
    entries,
    mode,
    progress,
    whatsNew,
    homebase: body.homebase,
    source: false,
  };
}

async function request(
  path: string,
  method: 'GET' | 'POST',
  timeoutMs: number,
): Promise<Response | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    return await fetch(path, {
      method,
      headers: CLIENT_HEADERS,
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    });
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

async function readSnapshot(response: Response | null): Promise<UpdateSnapshot | null> {
  if (!response?.ok) return null;
  try {
    return parseUpdate((await response.json()) as unknown);
  } catch {
    return null;
  }
}

/** `GET /api/update`: the state the app already has. Never starts a fetch. `null` on failure. */
export async function getUpdate(): Promise<UpdateSnapshot | null> {
  return readSnapshot(await request('/api/update', 'GET', GET_TIMEOUT_MS));
}

/** `POST /api/update/check`: runs or joins the one check. `null` on failure. */
export async function checkUpdate(): Promise<UpdateSnapshot | null> {
  return readSnapshot(await request('/api/update/check', 'POST', CHECK_TIMEOUT_MS));
}

/** A POST with no body: true when the app answered with `expected`. */
async function post(path: string, expected: number): Promise<boolean> {
  const response = await request(path, 'POST', POST_TIMEOUT_MS);
  return response?.status === expected;
}

/** `POST /api/update/download`: true when the app started the download (202). */
export function startDownload(): Promise<boolean> {
  return post('/api/update/download', 202);
}

/** `POST /api/update/defer`: true when the app started keeping the update for the next start. */
export function deferUpdate(): Promise<boolean> {
  return post('/api/update/defer', 202);
}

/** `POST /api/update/install`: true when the app started the install (202). */
export function installUpdate(): Promise<boolean> {
  return post('/api/update/install', 202);
}

/** `POST /api/update/seen`: true when the app cleared the what's-new notes (204). */
export function markSeen(): Promise<boolean> {
  return post('/api/update/seen', 204);
}

export type PullResult = 'updated' | 'up-to-date' | 'not-repo' | 'not-main' | 'dirty' | 'failed';

const PULL_RESULTS: ReadonlySet<string> = new Set<PullResult>([
  'updated',
  'up-to-date',
  'not-repo',
  'not-main',
  'dirty',
  'failed',
]);

/**
 * `POST /api/update/pull` (browser build only): the helper fast-forwards its own `main` checkout.
 * Anything unknown or malformed is `failed`; `null` when there was no answer.
 */
export async function pullSource(): Promise<PullResult | null> {
  const response = await request('/api/update/pull', 'POST', PULL_TIMEOUT_MS);
  if (!response) return null;
  if (!response.ok) return 'failed';
  try {
    const body = (await response.json()) as unknown;
    if (isRecord(body) && typeof body.result === 'string' && PULL_RESULTS.has(body.result)) {
      return body.result as PullResult;
    }
  } catch {
    // fall through
  }
  return 'failed';
}
