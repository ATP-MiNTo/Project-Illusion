import { NO_MEDIA, parseMedia } from './media-state.ts';
import type { MediaSnapshot } from './media-state.ts';

const REQUEST_TIMEOUT_MS = 4000;
const INTERVAL_MS = 2000;

/** Every request to the helper's media endpoints carries this, and nothing else may. */
export const CLIENT_HEADERS = { 'X-Illusion-Client': '1' } as const;

/**
 * One media reading every 2 s while the tab is visible and the bubble is shown. Readings are
 * chained after the last one finishes, so two never overlap. A request for a fresh reading
 * (after a command) waits for the one in flight and then runs once more.
 */
export class MediaPoller {
  private timer = 0;
  private inFlight = false;
  private again = false;
  private enabled = false;
  private started = false;
  private lastDone = -Infinity;

  constructor(private readonly onState: (state: MediaSnapshot) => void) {}

  start(): void {
    if (this.started) return;
    this.started = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.schedule();
      else window.clearTimeout(this.timer);
    });
    this.schedule();
  }

  /** The bubble was switched on or off. Off stops all requests. */
  setEnabled(on: boolean): void {
    if (this.enabled === on) return;
    this.enabled = on;
    if (on) this.schedule();
    else window.clearTimeout(this.timer);
  }

  /** Asks for a reading now. When one is already running, one more follows it. */
  requestReading(): void {
    if (!this.active()) return;
    if (this.inFlight) {
      this.again = true;
      return;
    }
    window.clearTimeout(this.timer);
    void this.read();
  }

  private active(): boolean {
    return this.started && this.enabled && document.visibilityState === 'visible';
  }

  private async read(): Promise<void> {
    this.inFlight = true;
    let state: MediaSnapshot = { ...NO_MEDIA };
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch('/api/media', {
        method: 'GET',
        headers: CLIENT_HEADERS,
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      });
      if (response.ok) state = parseMedia((await response.json()) as unknown);
    } catch {
      // The helper is missing or slow: no media.
    } finally {
      window.clearTimeout(timeout);
      this.inFlight = false;
    }
    this.lastDone = performance.now();
    if (this.enabled) this.onState(state);
    if (this.again) {
      this.again = false;
      this.requestReading();
    } else {
      this.schedule();
    }
  }

  private schedule(): void {
    window.clearTimeout(this.timer);
    if (!this.active() || this.inFlight) return;
    const wait = Math.max(0, this.lastDone + INTERVAL_MS - performance.now());
    this.timer = window.setTimeout(() => {
      this.requestReading();
    }, wait);
  }
}
