import type { AppStore } from '../store/state.ts';
import { CLIENT_HEADERS } from './media-poller.ts';
import type { MediaPoller } from './media-poller.ts';

type Action = 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'restart';

const REQUEST_TIMEOUT_MS = 4000;
/** Past this many seconds, Previous restarts the song instead of skipping back. */
const RESTART_AFTER_S = 3;
/** A second Previous within this time of a restart goes to the previous song. */
const DOUBLE_PRESS_MS = 5000;

/** Sends the player commands. One at a time: presses during a command are ignored. */
export class MediaController {
  private busy = false;
  private restartAt = -Infinity;

  constructor(
    private readonly store: AppStore,
    private readonly poller: MediaPoller,
  ) {}

  toggle(): void {
    void this.run(async () => {
      await this.post('toggle');
    });
  }

  next(): void {
    void this.run(async () => {
      const wasPaused = !this.store.get().mediaPlaying;
      if (!(await this.post('next'))) return;
      // A skipped song should not leave the player paused.
      if (wasPaused) await this.post('play');
    });
  }

  previous(): void {
    void this.run(async () => {
      const s = this.store.get();
      const now = performance.now();
      const farIn = s.mediaCanSeek && s.mediaPosition !== null && s.mediaPosition > RESTART_AFTER_S;
      if (farIn && now - this.restartAt > DOUBLE_PRESS_MS) {
        this.restartAt = now;
        await this.post('restart');
      } else {
        this.restartAt = -Infinity;
        await this.post('previous');
      }
    });
  }

  private async run(job: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await job();
    } finally {
      this.busy = false;
      this.poller.requestReading();
    }
  }

  private async post(action: Action): Promise<boolean> {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`/api/media/${action}`, {
        method: 'POST',
        headers: CLIENT_HEADERS,
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      });
      return response.ok;
    } catch {
      return false;
    } finally {
      window.clearTimeout(timeout);
    }
  }
}
