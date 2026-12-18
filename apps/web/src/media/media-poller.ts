import { NO_MEDIA, parseMedia } from './media-state.ts';
import type { MediaSnapshot } from './media-state.ts';

const REQUEST_TIMEOUT_MS = 4000;
const INTERVAL_MS = 2000;
/** After a failed reading the wait doubles (2 s, 4 s, 8 s ...) up to this, and resets on a good one. */
const MAX_BACKOFF_MS = 30_000;

/** Every request to the helper's media endpoints carries this, and nothing else may. */
export const CLIENT_HEADERS = { 'X-Illusion-Client': '1' } as const;

/**
 * One media reading every 2 s while the tab is visible and the bubble is shown. Readings are
 * chained after the last one finishes, so two never overlap. A request for a fresh reading
 * (after a command) waits for the one in flight and then runs once more. A failed reading (network
 * error, a status that is not ok, or a timeout) backs the wait off to 2 s, 4 s, 8 s and so on up to
 * 30 s; the first good reading puts it back to 2 s.
 */
export class MediaPoller {
  private timer = 0;
  private inFlight = false;
  private again = false;
  private enabled = false;
  private started = false;
  private lastDone = -Infinity;
  /** The wait after the last reading: the interval, or longer while readings keep failing. */
  private waitMs = INTERVAL_MS;
  private failures = 0;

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
    let ok = false;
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
      if (response.ok) {
        state = parseMedia((await response.json()) as unknown);
        ok = true;
      }
    } catch {
      // The helper is missing or slow: no media.
    } finally {
      window.clearTimeout(timeout);
      this.inFlight = false;
    }
    this.lastDone = performance.now();
    // Failure n waits 2 s x 2^(n - 1): 2 s, 4 s, 8 s, 16 s, then 30 s. A good reading resets it.
    this.failures = ok ? 0 : this.failures + 1;
    this.waitMs =
      this.failures === 0
        ? INTERVAL_MS
        : Math.min(INTERVAL_MS * 2 ** Math.min(this.failures - 1, 5), MAX_BACKOFF_MS);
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
    const wait = Math.max(0, this.lastDone + this.waitMs - performance.now());
    this.timer = window.setTimeout(() => {
      this.requestReading();
    }, wait);
  }
}
