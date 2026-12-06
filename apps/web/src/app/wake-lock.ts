import type { AppStore } from '../store/state.ts';

interface SentinelLike extends EventTarget {
  readonly released: boolean;
  release(): Promise<void>;
}

interface WakeLockApi {
  request(type: 'screen'): Promise<SentinelLike>;
}

/** Keeps one screen wake lock while the page is visible. Refusal is shown, never thrown. */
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

  private async request(): Promise<void> {
    const api = (navigator as unknown as { wakeLock?: WakeLockApi }).wakeLock;
    if (!api) {
      this.store.set({ wake: 'unsupported', wakeNote: 'not supported by this browser' });
      return;
    }
    if (document.visibilityState !== 'visible') {
      this.store.set({ wake: 'off', wakeNote: 'page hidden' });
      return;
    }
    if (this.requesting || (this.sentinel && !this.sentinel.released)) return;
    this.requesting = true;
    try {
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
      this.store.set({ wake: 'refused', wakeNote: message });
    } finally {
      this.requesting = false;
    }
  }
}
