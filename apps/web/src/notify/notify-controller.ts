import { CLIENT_HEADERS } from '../media/media-poller.ts';
import type { AppState, AppStore } from '../store/state.ts';
import { NoticeStream } from './notify-stream.ts';
import type { PageNotice } from './notice.ts';

const AVAILABILITY_TIMEOUT_MS = 4000;
const RECHECK_MS = 30_000;
const BACKOFF_START_MS = 2000;
const BACKOFF_MAX_MS = 30_000;

/** Parses `{available}` from the helper. Anything unexpected means not available. */
export function parseNotifyAvailability(data: unknown): boolean {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { available?: unknown }).available === true
  );
}

/** The stream runs only while notices are on, the helper has a HomeBase token and the tab shows. */
export function shouldStream(s: Readonly<AppState>, visible: boolean): boolean {
  return s.notifications && s.notifyAvailable && visible;
}

/**
 * Owns the one notice stream. Availability is asked once at start and again, at most every 30 s,
 * when the tab becomes visible while it is unavailable. A failed stream is retried after 2, 4, 8 s
 * and so on up to 30 s. Nothing here runs in the frame loop.
 */
export class NotifyController {
  private readonly stream: NoticeStream;
  private retryTimer = 0;
  private backoff = BACKOFF_START_MS;
  private lastCheck = -Infinity;
  private checking = false;

  constructor(
    private readonly store: AppStore,
    private readonly onNotice: (notice: PageNotice) => void,
  ) {
    this.stream = new NoticeStream({
      onOpen: () => {
        this.store.set({ notifyConnected: true });
      },
      onNotice: (notice) => {
        this.backoff = BACKOFF_START_MS;
        this.onNotice(notice);
      },
      onAlive: () => {
        this.backoff = BACKOFF_START_MS;
      },
      onEnd: (opened) => {
        this.store.set({ notifyConnected: false });
        if (!this.shouldRun()) return;
        // A stream that never opened may mean the helper changed: ask again.
        if (!opened) void this.checkAvailability();
        this.scheduleRetry();
      },
    });
  }

  start(): void {
    this.store.subscribe(
      (s) => `${String(s.notifications)}|${String(s.notifyAvailable)}`,
      () => {
        this.sync();
      },
    );
    document.addEventListener('visibilitychange', () => {
      if (
        document.visibilityState === 'visible' &&
        !this.store.get().notifyAvailable &&
        performance.now() - this.lastCheck >= RECHECK_MS
      ) {
        void this.checkAvailability();
      }
      this.sync();
    });
    void this.checkAvailability();
    this.sync();
  }

  private shouldRun(): boolean {
    return shouldStream(this.store.get(), document.visibilityState === 'visible');
  }

  private sync(): void {
    if (this.shouldRun()) {
      if (!this.stream.running && this.retryTimer === 0) this.stream.start();
      return;
    }
    window.clearTimeout(this.retryTimer);
    this.retryTimer = 0;
    this.backoff = BACKOFF_START_MS;
    if (this.stream.running) {
      this.stream.stop();
      this.store.set({ notifyConnected: false });
    }
  }

  private scheduleRetry(): void {
    window.clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = 0;
      this.sync();
    }, this.backoff);
    this.backoff = Math.min(this.backoff * 2, BACKOFF_MAX_MS);
  }

  private async checkAvailability(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    this.lastCheck = performance.now();
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
    }, AVAILABILITY_TIMEOUT_MS);
    let available = false;
    try {
      const response = await fetch('/api/notify', {
        method: 'GET',
        headers: CLIENT_HEADERS,
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      });
      if (response.ok) available = parseNotifyAvailability((await response.json()) as unknown);
    } catch {
      // The helper is missing or slow: no notices.
    } finally {
      window.clearTimeout(timeout);
      this.checking = false;
    }
    this.store.set({ notifyAvailable: available });
  }
}
