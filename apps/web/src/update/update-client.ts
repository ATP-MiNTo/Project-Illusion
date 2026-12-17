import { CLIENT_HEADERS } from '../media/media-poller.ts';

export type UpdateStateName = 'idle' | 'checking' | 'none' | 'available' | 'installing' | 'error';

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
  /** False when this copy must not install (started by HomeBase), or when unsupported. */
  readonly installable: boolean;
  readonly state: UpdateStateName;
  readonly latest: string | null;
  readonly entries: readonly UpdateEntry[];
}

/** The snapshot of a helper that does not update itself (the browser build). */
export const UNSUPPORTED: UpdateSnapshot = {
  supported: false,
  installable: false,
  state: 'idle',
  latest: null,
  entries: [],
};

export const GET_TIMEOUT_MS = 4000;
/** The backend gives a fetch 20 s; the page waits a little longer than that. */
export const CHECK_TIMEOUT_MS = 25000;
const POST_TIMEOUT_MS = 4000;

const STATES: ReadonlySet<string> = new Set<UpdateStateName>([
  'idle',
  'checking',
  'none',
  'available',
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
]);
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

/**
 * Checks a response strictly before anything uses it. `{"supported":false}` (the browser build)
 * and the unsupported desktop answer both give `UNSUPPORTED`. Anything malformed gives `null`.
 */
export function parseUpdate(body: unknown): UpdateSnapshot | null {
  if (!isRecord(body) || typeof body.supported !== 'boolean') return null;
  if (!body.supported) return UNSUPPORTED;
  if (Object.keys(body).some((k) => !KEYS.has(k))) return null;
  if (typeof body.installable !== 'boolean') return null;
  if (typeof body.state !== 'string' || !STATES.has(body.state)) return null;
  if (typeof body.current !== 'string' || !VERSION.test(body.current)) return null;
  const latest = body.latest;
  if (latest !== null && (typeof latest !== 'string' || !VERSION.test(latest))) return null;
  if (!Array.isArray(body.entries) || body.entries.length > MAX_ENTRIES) return null;
  const entries: UpdateEntry[] = [];
  for (const raw of body.entries as unknown[]) {
    const entry = parseEntry(raw);
    if (!entry) return null;
    entries.push(entry);
  }
  return {
    supported: true,
    installable: body.installable,
    state: body.state as UpdateStateName,
    latest,
    entries,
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

/** `POST /api/update/install`: true when the app started the install (202). */
export async function startInstall(): Promise<boolean> {
  const response = await request('/api/update/install', 'POST', POST_TIMEOUT_MS);
  return response?.status === 202;
}
