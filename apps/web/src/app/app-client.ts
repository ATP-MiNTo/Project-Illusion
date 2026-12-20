import { LOOK_ID_PATTERN } from '@pi/schema';
import { CLIENT_HEADERS } from '../media/media-poller.ts';

export type AppMode = 'window' | 'background';

/** What `GET /api/app` and a `state` line of its stream say, after validation. */
export interface AppInfo {
  readonly available: boolean;
  readonly mode: AppMode;
  readonly fullscreenApp: boolean;
  readonly locked: boolean;
  readonly covered: boolean;
  readonly paused: boolean;
  /** The screensaver window is showing. */
  readonly saver: boolean;
}

/** Where the app starts: the mode it was last in, or always the window or the background. */
export type StartIn = 'last' | 'window' | 'background';

/** What a screen other than the main one shows: the same look, nothing, or a preset's look. */
export type ScreenShows = 'same' | 'nothing' | `look:${string}`;

/** One connected screen, in physical pixels (`GET /api/app`, background mode only). */
export interface ScreenInfo {
  /** 0 is the main screen; 1 to 7 are the others, in the order the app lists them. */
  readonly index: number;
  readonly primary: boolean;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly shows: ScreenShows;
}

/** The most screens the app lists, and the largest coordinate or size taken as sane. */
const MAX_SCREENS = 8;
const MAX_PIXELS = 100_000;

/** What the desktop app says about how it starts (`GET /api/app`, beyond the state). */
export interface AppStartup {
  /** The page runs in the desktop app (also true where background mode is not supported). */
  readonly desktop: boolean;
  /** The system starts the app at sign-in (read from the system each time). */
  readonly autostart: boolean;
  readonly startIn: StartIn;
  /** Window mode only, and only when the system started the app: the window stays hidden. */
  readonly startHidden: boolean;
  /** The connected screens (empty outside background mode and where there are none to list). */
  readonly screens: readonly ScreenInfo[];
  /** One scene across all the screens is on (it only takes effect where `canSpan`). */
  readonly span: boolean;
  /** One scene can span the screens (Windows, more than one screen). */
  readonly canSpan: boolean;
  /** The screensaver can run here (Windows and macOS desktop app). */
  readonly saverAvailable: boolean;
  readonly saverOn: boolean;
  readonly saverAfter: SaverAfter;
  readonly saverLook: SaverLook;
  /** Percent the settings window shows the desktop through (background mode). */
  readonly seeThrough: SeeThrough;
}

/** The minutes of idle time before the screensaver opens. */
export const SAVER_AFTER_CHOICES = [1, 5, 10, 15, 30] as const;
export type SaverAfter = (typeof SAVER_AFTER_CHOICES)[number];
/** The percent the settings window may be see-through: 0 to 75 in steps of 5. */
export const SEE_THROUGH_CHOICES = [
  0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75,
] as const;
export type SeeThrough = (typeof SEE_THROUGH_CHOICES)[number];
/** What the screensaver shows: the current look, or a preset's look. */
export type SaverLook = 'same' | `look:${string}`;

export type AppCommand = 'next-object' | 'next-background';

export type AppEvent =
  | { readonly kind: 'state'; readonly info: AppInfo }
  | { readonly kind: 'command'; readonly command: AppCommand };

/** The answer of a helper that has no app mode (the browser build). */
export const NO_APP: AppInfo = {
  available: false,
  mode: 'window',
  fullscreenApp: false,
  locked: false,
  covered: false,
  paused: false,
  saver: false,
};

const REQUEST_TIMEOUT_MS = 4000;
/** The longest stream line read; a longer one is dropped. */
const MAX_LINE = 1024;

/** Strict: exact keys and types, or null. */
export function parseAppInfo(data: unknown): AppInfo | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  if (
    typeof d.available !== 'boolean' ||
    (d.mode !== 'window' && d.mode !== 'background') ||
    typeof d.fullscreenApp !== 'boolean' ||
    typeof d.locked !== 'boolean' ||
    typeof d.covered !== 'boolean' ||
    typeof d.paused !== 'boolean' ||
    typeof d.saver !== 'boolean'
  ) {
    return null;
  }
  return {
    available: d.available,
    mode: d.mode,
    fullscreenApp: d.fullscreenApp,
    locked: d.locked,
    covered: d.covered,
    paused: d.paused,
    saver: d.saver,
  };
}

function isShows(value: unknown): value is ScreenShows {
  if (value === 'same' || value === 'nothing') return true;
  return (
    typeof value === 'string' && value.startsWith('look:') && LOOK_ID_PATTERN.test(value.slice(5))
  );
}

function isSaverAfter(value: unknown): value is SaverAfter {
  return SAVER_AFTER_CHOICES.some((n) => n === value);
}

export function isSeeThrough(value: unknown): value is SeeThrough {
  return SEE_THROUGH_CHOICES.some((n) => n === value);
}

function isSaverLook(value: unknown): value is SaverLook {
  return (
    value === 'same' ||
    (typeof value === 'string' && value.startsWith('look:') && LOOK_ID_PATTERN.test(value.slice(5)))
  );
}

function pixels(value: unknown, min: number): value is number {
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= MAX_PIXELS
  );
}

/** The `screens` array: at most eight entries, each exact, or an empty list for anything else. */
export function parseScreens(data: unknown): readonly ScreenInfo[] {
  if (!Array.isArray(data) || data.length > MAX_SCREENS) return [];
  const out: ScreenInfo[] = [];
  for (const [at, item] of (data as unknown[]).entries()) {
    if (typeof item !== 'object' || item === null) return [];
    const d = item as Record<string, unknown>;
    if (
      d.index !== at ||
      d.primary !== (at === 0) ||
      !pixels(d.x, -MAX_PIXELS) ||
      !pixels(d.y, -MAX_PIXELS) ||
      !pixels(d.width, 1) ||
      !pixels(d.height, 1) ||
      !isShows(d.shows) ||
      (at === 0 && d.shows !== 'same')
    ) {
      return [];
    }
    out.push({
      index: at,
      primary: at === 0,
      x: d.x,
      y: d.y,
      width: d.width,
      height: d.height,
      shows: d.shows,
    });
  }
  return out;
}

/** The start-up fields of the `GET /api/app` body, or the plain defaults when they are absent. */
export function parseAppStartup(data: unknown): AppStartup {
  const d = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  return {
    desktop: d.desktop === true,
    autostart: d.autostart === true,
    startIn: d.startIn === 'window' || d.startIn === 'background' ? d.startIn : 'last',
    startHidden: d.startHidden === true,
    screens: parseScreens(d.screens),
    span: d.span === true,
    canSpan: d.canSpan === true,
    saverAvailable: d.saverAvailable === true,
    saverOn: d.saverOn === true,
    saverAfter: isSaverAfter(d.saverAfter) ? d.saverAfter : 10,
    saverLook: isSaverLook(d.saverLook) ? d.saverLook : 'same',
    seeThrough: isSeeThrough(d.seeThrough) ? d.seeThrough : 0,
  };
}

/** One stream line: an event, `'heartbeat'` for `{}`, or null for anything else. */
export function parseAppLine(line: string): AppEvent | 'heartbeat' | null {
  if (line.length === 0 || line.length > MAX_LINE) return null;
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  if (Object.keys(d).length === 0) return 'heartbeat';
  if (d.type === 'state') {
    const info = parseAppInfo(d);
    return info ? { kind: 'state', info } : null;
  }
  if (d.type === 'command' && (d.command === 'next-object' || d.command === 'next-background')) {
    return { kind: 'command', command: d.command };
  }
  return null;
}

async function request(path: string, method: 'GET' | 'POST'): Promise<Response | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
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

/** `GET /api/app`: the state and how the app starts. `null` when the helper does not answer. */
export async function getAppSetup(): Promise<{
  readonly info: AppInfo;
  readonly startup: AppStartup;
} | null> {
  const response = await request('/api/app', 'GET');
  if (!response?.ok) return null;
  try {
    const data = (await response.json()) as unknown;
    const info = parseAppInfo(data);
    return info ? { info, startup: parseAppStartup(data) } : null;
  } catch {
    return null;
  }
}

/** `GET /api/app`. `null` when the helper does not answer or answers something else. */
export async function getAppInfo(): Promise<AppInfo | null> {
  return (await getAppSetup())?.info ?? null;
}

/** `POST /api/app/autostart/on|off`: true when the app took it (202). */
export async function setAutostart(on: boolean): Promise<boolean> {
  return (await request(`/api/app/autostart/${on ? 'on' : 'off'}`, 'POST'))?.status === 202;
}

/** `POST /api/app/start-in/<where>`: true when the app took it (202). */
export async function setStartIn(where: StartIn): Promise<boolean> {
  return (await request(`/api/app/start-in/${where}`, 'POST'))?.status === 202;
}

/** `POST /api/app/start-hidden/on|off`: true when the app took it (202). */
export async function setStartHidden(on: boolean): Promise<boolean> {
  return (await request(`/api/app/start-hidden/${on ? 'on' : 'off'}`, 'POST'))?.status === 202;
}

/**
 * `POST /api/app/screen/<n>/same|nothing|look/<id>`: what screen `index` (1 to 7) shows. True when
 * the app took it (202).
 */
export async function setScreenShows(index: number, shows: ScreenShows): Promise<boolean> {
  if (!Number.isInteger(index) || index < 1 || index > 7) return false;
  let tail: string;
  if (shows === 'same' || shows === 'nothing') tail = shows;
  else if (isShows(shows)) tail = `look/${shows.slice(5)}`;
  else return false;
  return (await request(`/api/app/screen/${String(index)}/${tail}`, 'POST'))?.status === 202;
}

/** `POST /api/app/span/on|off`: true when the app took it (202). */
export async function setSpan(on: boolean): Promise<boolean> {
  return (await request(`/api/app/span/${on ? 'on' : 'off'}`, 'POST'))?.status === 202;
}

/** `POST /api/app/saver/on|off`: true when the app took it (202). */
export async function setSaverOn(on: boolean): Promise<boolean> {
  return (await request(`/api/app/saver/${on ? 'on' : 'off'}`, 'POST'))?.status === 202;
}

/** `POST /api/app/saver/after/<minutes>`: true when the app took it (202). */
export async function setSaverAfter(minutes: SaverAfter): Promise<boolean> {
  if (!isSaverAfter(minutes)) return false;
  return (await request(`/api/app/saver/after/${String(minutes)}`, 'POST'))?.status === 202;
}

/** `POST /api/app/see-through/<percent>`: true when the app took it (202). */
export async function setSeeThrough(percent: SeeThrough): Promise<boolean> {
  if (!isSeeThrough(percent)) return false;
  return (await request(`/api/app/see-through/${String(percent)}`, 'POST'))?.status === 202;
}

/** `POST /api/app/saver/look/same|<id>`: true when the app took it (202). */
export async function setSaverLook(look: SaverLook): Promise<boolean> {
  if (!isSaverLook(look)) return false;
  const tail = look === 'same' ? 'same' : look.slice(5);
  return (await request(`/api/app/saver/look/${tail}`, 'POST'))?.status === 202;
}

/** `POST /api/app/saver/preview`: true when the app took it (202) and opens the saver. */
export async function previewSaver(): Promise<boolean> {
  return (await request('/api/app/saver/preview', 'POST'))?.status === 202;
}

/** `POST /api/app/delete-data`: true when the app took it (202) and is about to quit. */
export async function deleteAppData(): Promise<boolean> {
  return (await request('/api/app/delete-data', 'POST'))?.status === 202;
}

/** `POST /api/app/mode/<mode>`: true when the app took it (202). */
export async function setAppMode(mode: AppMode): Promise<boolean> {
  return (await request(`/api/app/mode/${mode}`, 'POST'))?.status === 202;
}

/** `POST /api/app/settings`: true when the app is showing the settings window (202). */
export async function openSettingsWindow(): Promise<boolean> {
  return (await request('/api/app/settings', 'POST'))?.status === 202;
}

export interface AppStreamHandlers {
  onEvent(event: AppEvent): void;
  /** The stream ended without the page asking for it. `opened` is false when it never started. */
  onEnd(opened: boolean): void;
}

/**
 * The one app stream (only the main window opens it, in either mode): `fetch` with a stream reader, because an
 * `EventSource` cannot send the client header. Aborting the fetch closes the connection.
 */
export class AppStream {
  private controller: AbortController | null = null;

  constructor(private readonly handlers: AppStreamHandlers) {}

  get running(): boolean {
    return this.controller !== null;
  }

  start(): void {
    if (this.controller) return;
    const controller = new AbortController();
    this.controller = controller;
    void this.run(controller);
  }

  stop(): void {
    this.controller?.abort();
    this.controller = null;
  }

  private async run(controller: AbortController): Promise<void> {
    let opened = false;
    try {
      const response = await fetch('/api/app/stream', {
        method: 'GET',
        headers: CLIENT_HEADERS,
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      });
      const body = response.body;
      if (!response.ok || body === null) return;
      opened = true;
      const reader = body.getReader();
      const decoder = new TextDecoder();
      let pending = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        let nl = pending.indexOf('\n');
        while (nl !== -1) {
          const parsed = parseAppLine(pending.slice(0, nl));
          if (parsed !== null && parsed !== 'heartbeat') this.handlers.onEvent(parsed);
          pending = pending.slice(nl + 1);
          nl = pending.indexOf('\n');
        }
        // A line that never ends is dropped, so the buffer cannot grow.
        if (pending.length > MAX_LINE) pending = '';
      }
    } catch {
      // The app is missing or the connection dropped.
    } finally {
      if (this.controller === controller) {
        this.controller = null;
        this.handlers.onEnd(opened);
      }
    }
  }
}
