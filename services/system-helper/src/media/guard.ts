import { isAllowedHost } from '../handler.ts';
import { isMediaAction } from './types.ts';
import type { MediaAction } from './types.ts';

export const MEDIA_PATH = '/api/media';
export const AUDIO_PATH = '/api/audio';
export const AUDIO_STREAM_PATH = '/api/audio/stream';
export const WAKE_PATH = '/api/wake';
export const WAKE_ON_PATH = '/api/wake/on';
export const WAKE_OFF_PATH = '/api/wake/off';
export const UPDATE_PATH = '/api/update';
export const UPDATE_CHECK_PATH = '/api/update/check';
export const UPDATE_INSTALL_PATH = '/api/update/install';
export const UPDATE_DOWNLOAD_PATH = '/api/update/download';
export const UPDATE_DEFER_PATH = '/api/update/defer';
export const UPDATE_SEEN_PATH = '/api/update/seen';
export const UPDATE_PULL_PATH = '/api/update/pull';
export const NOTIFY_API_PATH = '/api/notify';
export const NOTIFY_STREAM_PATH = '/api/notify/stream';
export const APP_PATH = '/api/app';
export const APP_STREAM_PATH = '/api/app/stream';
export const APP_MODE_WINDOW_PATH = '/api/app/mode/window';
export const APP_MODE_BACKGROUND_PATH = '/api/app/mode/background';
export const APP_SETTINGS_PATH = '/api/app/settings';
/**
 * The other `POST /api/app/...` routes the desktop app has (start at sign-in, one scene across the
 * screens, the screensaver switches, the overlay, the shortcut and deleting its data). Here they
 * pass the same checks and answer 404.
 */
export const APP_PREF_PATHS: ReadonlySet<string> = new Set([
  '/api/app/autostart/on',
  '/api/app/autostart/off',
  '/api/app/span/on',
  '/api/app/span/off',
  '/api/app/saver/on',
  '/api/app/saver/off',
  '/api/app/saver/preview',
  '/api/app/delete-data',
  '/api/app/overlay/close',
  '/api/app/overlay/drag',
  '/api/app/shortcut/off',
  '/api/app/shortcut/default',
  '/api/app/shortcut/record/on',
  '/api/app/shortcut/record/off',
]);
/**
 * `POST /api/app/shortcut/set/<combo>`: `ctrl alt shift cmd` in that order, then one key; a key
 * without Ctrl, Alt or Cmd is an F-key. Desktop-only, 404 here.
 */
const APP_SHORTCUT_PATH =
  /^\/api\/app\/shortcut\/set\/(?:(?:ctrl-(?:alt-)?(?:shift-)?(?:cmd-)?|alt-(?:shift-)?(?:cmd-)?|(?:shift-)?cmd-)(?:[a-z0-9]|f(?:1[0-9]|2[0-4]|[1-9])|space|up|down|left|right|home|end|pageup|pagedown|insert|delete|minus|equal|bracketleft|bracketright|semicolon|quote|backquote|backslash|comma|period|slash)|(?:shift-)?f(?:1[0-9]|2[0-4]|[1-9]))$/;
/**
 * `POST /api/app/apply/<on|off>/<minutes>/<same|id>/<see-through>`: desktop-only, 404 here.
 */
const APP_APPLY_PATH =
  /^\/api\/app\/apply\/(?:on|off)\/(?:1|5|10|15|30)\/(?:same|[a-z0-9-]{1,40})\/(?:0|5|10|15|20|25|30|35|40|45|50|55|60|65|70|75)$/;
/**
 * `POST /api/app/screen/<1 to 7>/same`, `/nothing`, `/look/<id>` and `/<0 to 7>/number`:
 * desktop-only, 404 here.
 */
const APP_SCREEN_PATH =
  /^\/api\/app\/screen\/(?:[1-7]\/(?:same|nothing|look\/[a-z0-9-]{1,40})|[0-7]\/number)$/;
/** `POST /api/app/saver/after/<1|5|10|15|30>` and `/look/same|<id>`: desktop-only, 404 here. */
const APP_SAVER_PATH =
  /^\/api\/app\/saver\/(?:after\/(?:1|5|10|15|30)|look\/(?:same|[a-z0-9-]{1,40}))$/;
/** `POST /api/app/see-through/<0 to 75, step 5>`: desktop-only, 404 here. */
const APP_SEE_THROUGH_PATH =
  /^\/api\/app\/see-through\/(?:0|5|10|15|20|25|30|35|40|45|50|55|60|65|70|75)$/;
export const CLIENT_HEADER = 'x-illusion-client';

/** The slice of a request the checks read. A plain object works, so the checks are testable. */
export interface GuardInput {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly rawHeaders?: readonly string[];
  readonly port: number | undefined;
}

export type Route =
  | { readonly kind: 'state' }
  | { readonly kind: 'action'; action: MediaAction }
  | { readonly kind: 'audio' }
  | { readonly kind: 'audio-stream' }
  | { readonly kind: 'wake' }
  | { readonly kind: 'wake-on' }
  | { readonly kind: 'wake-off' }
  | { readonly kind: 'update' }
  | { readonly kind: 'update-check' }
  | { readonly kind: 'update-install' }
  | { readonly kind: 'update-download' }
  | { readonly kind: 'update-defer' }
  | { readonly kind: 'update-seen' }
  | { readonly kind: 'update-pull' }
  | { readonly kind: 'notify' }
  | { readonly kind: 'notify-stream' }
  | { readonly kind: 'app' }
  | { readonly kind: 'app-stream' }
  | { readonly kind: 'app-mode-window' }
  | { readonly kind: 'app-mode-background' }
  | { readonly kind: 'app-settings' }
  | { readonly kind: 'app-pref' };

export type Verdict =
  | { readonly ok: true; readonly route: Route }
  | { readonly ok: false; readonly status: 400 | 403 | 404 | 405; readonly allow?: string };

const deny = (status: 400 | 403 | 404 | 405, allow?: string): Verdict =>
  allow === undefined ? { ok: false, status } : { ok: false, status, allow };

/** True when the request is for a path under `/api/media`, whatever else is wrong with it. */
export function isMediaPath(url: string | undefined): boolean {
  const path = (url ?? '').split('?')[0] ?? '';
  return path === MEDIA_PATH || path.startsWith(`${MEDIA_PATH}/`);
}

/** True when the request is for a path under `/api/audio`, whatever else is wrong with it. */
export function isAudioPath(url: string | undefined): boolean {
  const path = (url ?? '').split('?')[0] ?? '';
  return path === AUDIO_PATH || path.startsWith(`${AUDIO_PATH}/`);
}

/** True when the request is for a path under `/api/notify`, whatever else is wrong with it. */
export function isNotifyApiPath(url: string | undefined): boolean {
  const path = (url ?? '').split('?')[0] ?? '';
  return path === NOTIFY_API_PATH || path.startsWith(`${NOTIFY_API_PATH}/`);
}

/** True when the request is for `/api/wake`, whatever else is wrong with it. */
export function isWakePath(url: string | undefined): boolean {
  const path = (url ?? '').split('?')[0] ?? '';
  return path === WAKE_PATH || path.startsWith(`${WAKE_PATH}/`);
}

/** True when the request is for a path under `/api/update`, whatever else is wrong with it. */
export function isUpdatePath(url: string | undefined): boolean {
  const path = (url ?? '').split('?')[0] ?? '';
  return path === UPDATE_PATH || path.startsWith(`${UPDATE_PATH}/`);
}

/** True when the request is for a path under `/api/app`, whatever else is wrong with it. */
export function isAppPath(url: string | undefined): boolean {
  const path = (url ?? '').split('?')[0] ?? '';
  return path === APP_PATH || path.startsWith(`${APP_PATH}/`);
}

/** The routes that are POSTs; every other route is a read-only GET. */
const POST_KINDS: ReadonlySet<Route['kind']> = new Set([
  'action',
  'wake-on',
  'wake-off',
  'update-check',
  'update-install',
  'update-download',
  'update-defer',
  'update-seen',
  'update-pull',
  'app-mode-window',
  'app-mode-background',
  'app-settings',
  'app-pref',
]);

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * Zero-trust checks for every page request to the helper's media, audio, notice and app routes, in a
 * fixed order, failing closed: path, Host, method, query, client header, Origin, Sec-Fetch-Site,
 * body. The audio, wake, update-state and notice paths are read-only GETs and get exactly the
 * checks of the media state GET; the wake switch and the update actions are POSTs like the media actions. (HomeBase's `POST /homebase/notify` is not a page request and has its own checks in
 * `notify/webhook-guard.ts`.)
 */
export function checkRequest(req: GuardInput): Verdict {
  const url = req.url ?? '';
  const queryAt = url.indexOf('?');
  const path = queryAt === -1 ? url : url.slice(0, queryAt);

  // 1. Path: exactly one of the allow-listed paths.
  let route: Route;
  if (path === MEDIA_PATH) {
    route = { kind: 'state' };
  } else if (path.startsWith(`${MEDIA_PATH}/`)) {
    const name = path.slice(MEDIA_PATH.length + 1);
    if (!isMediaAction(name)) return deny(404);
    route = { kind: 'action', action: name };
  } else if (path === AUDIO_PATH) {
    route = { kind: 'audio' };
  } else if (path === AUDIO_STREAM_PATH) {
    route = { kind: 'audio-stream' };
  } else if (path === WAKE_PATH) {
    route = { kind: 'wake' };
  } else if (path === WAKE_ON_PATH) {
    route = { kind: 'wake-on' };
  } else if (path === WAKE_OFF_PATH) {
    route = { kind: 'wake-off' };
  } else if (path === UPDATE_PATH) {
    route = { kind: 'update' };
  } else if (path === UPDATE_CHECK_PATH) {
    route = { kind: 'update-check' };
  } else if (path === UPDATE_INSTALL_PATH) {
    route = { kind: 'update-install' };
  } else if (path === UPDATE_DOWNLOAD_PATH) {
    route = { kind: 'update-download' };
  } else if (path === UPDATE_DEFER_PATH) {
    route = { kind: 'update-defer' };
  } else if (path === UPDATE_SEEN_PATH) {
    route = { kind: 'update-seen' };
  } else if (path === UPDATE_PULL_PATH) {
    route = { kind: 'update-pull' };
  } else if (path === NOTIFY_API_PATH) {
    route = { kind: 'notify' };
  } else if (path === NOTIFY_STREAM_PATH) {
    route = { kind: 'notify-stream' };
  } else if (path === APP_PATH) {
    route = { kind: 'app' };
  } else if (path === APP_STREAM_PATH) {
    route = { kind: 'app-stream' };
  } else if (path === APP_MODE_WINDOW_PATH) {
    route = { kind: 'app-mode-window' };
  } else if (path === APP_MODE_BACKGROUND_PATH) {
    route = { kind: 'app-mode-background' };
  } else if (path === APP_SETTINGS_PATH) {
    route = { kind: 'app-settings' };
  } else if (
    APP_PREF_PATHS.has(path) ||
    APP_SCREEN_PATH.test(path) ||
    APP_SAVER_PATH.test(path) ||
    APP_SEE_THROUGH_PATH.test(path) ||
    APP_SHORTCUT_PATH.test(path) ||
    APP_APPLY_PATH.test(path)
  ) {
    route = { kind: 'app-pref' };
  } else {
    return deny(404);
  }
  const readOnly = !POST_KINDS.has(route.kind);

  // 2. Host: this machine's loopback name with the served port. One Host header only.
  const hostCount = req.rawHeaders
    ? req.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === 'host').length
    : 1;
  if (hostCount !== 1 || !isAllowedHost(single(req.headers.host), req.port)) return deny(403);

  // 3. Method: GET for a read, POST for an action. OPTIONS is refused like the rest.
  const wanted = readOnly ? 'GET' : 'POST';
  if (req.method !== wanted) return deny(405, wanted);

  // 4. No query string.
  if (queryAt !== -1) return deny(400);

  // 5. A header no plain form or image request can send. It forces a CORS preflight, which fails.
  if (single(req.headers[CLIENT_HEADER]) !== '1') return deny(403);

  // 6. Origin: this page only. A POST must carry one.
  const origin = req.headers.origin;
  if (origin === undefined) {
    if (!readOnly) return deny(403);
  } else {
    const port = req.port;
    if (port === undefined) return deny(403);
    if (
      origin !== `http://127.0.0.1:${String(port)}` &&
      origin !== `http://localhost:${String(port)}`
    ) {
      return deny(403);
    }
  }

  // 7. Fetch metadata: same-origin only. A direct GET (no page) reports `none`.
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined) {
    const value = single(site);
    if (value !== 'same-origin' && !(readOnly && value === 'none')) {
      return deny(403);
    }
  }

  // 8. No body: no Content-Length above 0 and no Transfer-Encoding.
  const length = req.headers['content-length'];
  if (req.headers['transfer-encoding'] !== undefined) return deny(400);
  if (length !== undefined && length !== '0') return deny(400);

  return { ok: true, route };
}

/** At most one command at a time and at most `max` starts in any one `windowMs`. */
export class ActionLimiter {
  private busy = false;
  private readonly starts: number[] = [];

  constructor(
    private readonly max = 5,
    private readonly windowMs = 1000,
  ) {}

  tryStart(now: number): boolean {
    if (this.busy) return false;
    while (this.starts.length > 0 && now - (this.starts[0] ?? 0) >= this.windowMs) {
      this.starts.shift();
    }
    if (this.starts.length >= this.max) return false;
    this.starts.push(now);
    this.busy = true;
    return true;
  }

  finish(): void {
    this.busy = false;
  }
}
