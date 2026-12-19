import type { Power } from '@pi/quality';

export interface SystemSample {
  cpu: number | null;
  memory: number | null;
  power: Power;
}

const REQUEST_TIMEOUT_MS = 6000;
const POWERS: readonly string[] = ['mains', 'battery', 'unknown'];

interface BatteryLike extends EventTarget {
  charging: boolean;
}

function percent(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? v : null;
}

export function parseSystem(data: unknown): SystemSample {
  const d = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  const power =
    typeof d.power === 'string' && POWERS.includes(d.power) ? (d.power as Power) : 'unknown';
  return { cpu: percent(d.cpu), memory: percent(d.memory), power };
}

/**
 * One reading per interval, chained after the last one finishes so two never overlap. It does
 * not run while the tab is hidden. Battery events ask for a reading through the same chain.
 */
export class SystemPoller {
  private timer = 0;
  private inFlight = false;
  private again = false;
  private running = false;
  private intervalMs = 15_000;
  /** When the last reading finished, in `performance.now()` time. */
  private lastDone = -Infinity;

  constructor(private readonly onSample: (sample: SystemSample) => void) {}

  private watching = false;

  start(intervalSeconds: number): void {
    this.running = true;
    this.intervalMs = intervalSeconds * 1000;
    // The listeners are added once, however often it is started and stopped.
    if (!this.watching) {
      this.watching = true;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          // Read at once only when a full interval has passed since the last reading, and never
          // while one is still running (`schedule` checks).
          this.schedule();
        } else {
          window.clearTimeout(this.timer);
        }
      });
      this.watchBattery();
    }
    // The first start reads at once; a start after a stop waits out the rest of the interval.
    this.schedule();
  }

  /** Stops reading: the timer is cleared and a reading that is running is not followed. */
  stop(): void {
    this.running = false;
    this.again = false;
    window.clearTimeout(this.timer);
  }

  /** The saved interval changed: the next reading waits the new time. */
  setInterval(seconds: number): void {
    this.intervalMs = seconds * 1000;
    if (!this.inFlight && document.visibilityState === 'visible') this.schedule();
  }

  /** Asks for a reading now. When one is already running, one more follows it. */
  requestReading(): void {
    if (!this.running || document.visibilityState !== 'visible') return;
    if (this.inFlight) {
      this.again = true;
      return;
    }
    window.clearTimeout(this.timer);
    void this.read();
  }

  private async read(): Promise<void> {
    this.inFlight = true;
    let sample: SystemSample = { cpu: null, memory: null, power: 'unknown' };
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch('/api/system', {
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      });
      if (response.ok) sample = parseSystem((await response.json()) as unknown);
    } catch {
      // The helper is missing or slow: the sample stays empty.
    } finally {
      window.clearTimeout(timeout);
      this.inFlight = false;
    }
    this.lastDone = performance.now();
    this.onSample(sample);
    if (this.again) {
      this.again = false;
      this.requestReading();
    } else {
      this.schedule();
    }
  }

  private schedule(): void {
    window.clearTimeout(this.timer);
    // A read in flight schedules the next one itself when it ends, so a return to the tab during
    // a slow read cannot queue a second read right behind it.
    if (!this.running || this.inFlight || document.visibilityState !== 'visible') return;
    // The wait counts from the end of the last reading, so a quick tab switch adds none.
    const wait = Math.max(0, this.lastDone + this.intervalMs - performance.now());
    this.timer = window.setTimeout(() => {
      this.requestReading();
    }, wait);
  }

  private watchBattery(): void {
    const nav = navigator as unknown as { getBattery?: () => Promise<BatteryLike> };
    if (typeof nav.getBattery !== 'function') return;
    nav.getBattery().then(
      (battery) => {
        battery.addEventListener('chargingchange', () => {
          this.requestReading();
        });
      },
      () => {
        // No battery information: the interval still applies.
      },
    );
  }
}
