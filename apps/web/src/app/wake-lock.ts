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
 * Keeps one screen wake lock while the page is visible. Refusal is shown, never thrown. Where the
 * page cannot hold one itself (the macOS desktop app's WKWebView refuses it), the app may keep
 * the display awake instead and says so on `GET /api/wake`; that is asked once per request and
 * only when the page's own lock is missing or refused.
 */
export class WakeLockController {
  private sentinel: SentinelLike | null = null;
  private requesting = false;

  constructor(private readonly store: AppStore) {}

  start(): void {
    document.addEventListener('visibilitychange', () => {
      void this.request();
    });
    void this.request();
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
    const api = (navigator as unknown as { wakeLock?: WakeLockApi }).wakeLock;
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
      this.sentinel = sentinel;
      sentinel.addEventListener('release', () => {
        if (this.sentinel === sentinel) this.sentinel = null;
        this.store.set({ wake: 'off', wakeNote: 'released by the system' });
        if (document.visibilityState === 'visible') void this.request();
      });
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
