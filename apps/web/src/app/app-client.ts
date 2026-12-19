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
}

/** Where the app starts: the mode it was last in, or always the window or the background. */
export type StartIn = 'last' | 'window' | 'background';

/** What the desktop app says about how it starts (`GET /api/app`, beyond the state). */
export interface AppStartup {
  /** The page runs in the desktop app (also true where background mode is not supported). */
  readonly desktop: boolean;
  /** The system starts the app at sign-in (read from the system each time). */
  readonly autostart: boolean;
  readonly startIn: StartIn;
  /** Window mode only, and only when the system started the app: the window stays hidden. */
  readonly startHidden: boolean;
}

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
    typeof d.paused !== 'boolean'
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
  };
}

/** The start-up fields of the `GET /api/app` body, or the plain defaults when they are absent. */
export function parseAppStartup(data: unknown): AppStartup {
  const d = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  return {
    desktop: d.desktop === true,
    autostart: d.autostart === true,
    startIn: d.startIn === 'window' || d.startIn === 'background' ? d.startIn : 'last',
    startHidden: d.startHidden === true,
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
