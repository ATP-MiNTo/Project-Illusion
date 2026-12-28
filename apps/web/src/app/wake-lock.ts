import { CLIENT_HEADERS } from '../media/media-poller.ts';
import type { AppStore } from '../store/state.ts';

interface SentinelLike extends EventTarget {
  readonly released: boolean;
  release(): Promise<void>;
}

interface WakeLockApi {
  request(type: 'screen'): Promise<SentinelLike>;
}

const APP_TIMEOUT_MS = 2000;

/**
 * Keeps one screen wake lock while the page is visible and the "Screen awake" setting is on.
 * Refusal is shown, never thrown. Where the page cannot hold one itself (the macOS desktop app's
 * WKWebView refuses it), the app may keep the display awake instead and says so on
 * `GET /api/wake`; that is asked once per request and only when the page's own lock is missing or
 * refused. With the setting off the lock is released, nothing is requested (also on
 * `visibilitychange`) and the status is "off" with the note "turned off". The desktop app is told
 * of each change (`POST /api/wake/on` or `/off`) and once at start when the setting is off; one
 * such request is in flight at a time and the latest wish goes out after it.
 *
 * With `appOnly` (the wallpaper) the page never takes a lock of its own: the app keeps the display
 * awake, and is told the setting once at start, whatever it is.
 */
export class WakeLockController {
  private sentinel: SentinelLike | null = null;
  private requesting = false;
  /** What the app was last told. It starts wanting the lock, so only "off" needs sending first. */
  private told: boolean | null = true;
  private wish: boolean | null = null;
  private telling: Promise<void> | null = null;

  constructor(
    private readonly store: AppStore,
    private readonly appOnly = false,
  ) {
    if (appOnly) this.told = null;
  }

  start(): void {
    document.addEventListener('visibilitychange', () => {
      void this.request();
    });
    this.store.subscribe(
      (s) => s.screenAwake,
      (on) => {
        if (on) {
          // The app must hold again before the page asks it whether it does.
          void this.tellApp(true).then(() => this.request());
        } else {
          this.release();
          this.store.set({ wake: 'off', wakeNote: 'turned off' });
          void this.tellApp(false);
        }
      },
    );
    if (this.store.get().screenAwake) {
      void (this.appOnly ? this.tellApp(true) : Promise.resolve()).then(() => this.request());
    } else {
      this.store.set({ wake: 'off', wakeNote: 'turned off' });
      void this.tellApp(false);
    }
  }

  /** Lets go of the page's own lock, if it holds one. */
  private release(): void {
    const sentinel = this.sentinel;
    if (!sentinel) return;
    // Forgotten first, so its release event is not taken for the system's.
    this.sentinel = null;
    void sentinel.release().catch(() => undefined);
  }

  /** Sends the latest wish, one request at a time. Resolves when nothing is left to send. */
  private tellApp(on: boolean): Promise<void> {
    this.wish = on;
    this.telling ??= this.drain();
    return this.telling;
  }

  private async drain(): Promise<void> {
    // Lets `tellApp` store this promise before anything below can clear it.
    await Promise.resolve();
    try {
      while (this.wish !== null) {
        const on = this.wish;
        this.wish = null;
        if (on === this.told) continue;
        this.told = on;
        await this.post(on ? '/api/wake/on' : '/api/wake/off');
      }
    } finally {
      this.telling = null;
    }
  }

  /** `POST` with no body. The answer is not used and a failure is ignored. */
  private async post(path: string): Promise<void> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      controller.abort();
    }, APP_TIMEOUT_MS);
    try {
      await fetch(path, {
        method: 'POST',
        headers: CLIENT_HEADERS,
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      });
    } catch {
      // Nothing to do: the browser build has nothing to tell, and the next change tries again.
    } finally {
      window.clearTimeout(timer);
    }
  }

  /** True when the desktop app says it holds a display-sleep assertion. Never throws. */
  private async appHolds(): Promise<boolean> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      controller.abort();
    }, APP_TIMEOUT_MS);
    try {
      const response = await fetch('/api/wake', {
        headers: CLIENT_HEADERS,
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      });
      if (!response.ok) return false;
      const body: unknown = await response.json();
      return (
        typeof body === 'object' &&
        body !== null &&
        Object.keys(body).length === 1 &&
        (body as { held?: unknown }).held === true
      );
    } catch {
      return false;
    } finally {
      window.clearTimeout(timer);
    }
  }

  private async request(): Promise<void> {
    if (!this.store.get().screenAwake) {
      this.store.set({ wake: 'off', wakeNote: 'turned off' });
      return;
    }
    const api = this.appOnly
      ? undefined
      : (navigator as unknown as { wakeLock?: WakeLockApi }).wakeLock;
    if (document.visibilityState !== 'visible') {
      this.store.set(
        api
          ? { wake: 'off', wakeNote: 'page hidden' }
          : { wake: 'unsupported', wakeNote: 'not supported by this browser' },
      );
      return;
    }
    if (this.requesting || (this.sentinel && !this.sentinel.released)) return;
    this.requesting = true;
    try {
      if (!api) {
        this.store.set(
          (await this.appHolds())
            ? { wake: 'on', wakeNote: 'kept by the app' }
            : { wake: 'unsupported', wakeNote: 'not supported by this browser' },
        );
        return;
      }
      const sentinel = await api.request('screen');
      sentinel.addEventListener('release', () => {
        // Released by this page (the setting went off): nothing to report or ask again.
        if (this.sentinel !== sentinel) return;
        this.sentinel = null;
        this.store.set({ wake: 'off', wakeNote: 'released by the system' });
        if (document.visibilityState === 'visible') void this.request();
      });
      // The setting may have gone off while the request was pending.
      if (!this.store.get().screenAwake) {
        void sentinel.release().catch(() => undefined);
        return;
      }
      this.sentinel = sentinel;
      this.store.set({ wake: 'on', wakeNote: '' });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'refused';
      this.store.set(
        (await this.appHolds())
          ? { wake: 'on', wakeNote: 'kept by the app' }
          : { wake: 'refused', wakeNote: message },
      );
    } finally {
      this.requesting = false;
    }
  }
}
