import type { AppStore } from '../store/state.ts';
import { checkUpdate, getUpdate, startInstall } from './update-client.ts';
import type { UpdateSnapshot } from './update-client.ts';

export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
export const POLL_MS = 2000;

/**
 * Drives the desktop app's updater from the page, so the "Check for updates" setting is honoured:
 * one check at start, then one every 24 hours while the page is open. One timer holds the 24 h
 * wait; a check that falls due while the tab is hidden runs when it shows again. A check never
 * overlaps another, and nothing runs while the setting is off. While an install runs the state is
 * read every 2 s, chained after each answer, and stops as soon as the state leaves "installing".
 * Where the helper cannot update (the browser build) nothing is shown and nothing more is asked.
 * Never runs in the frame loop.
 */
export class UpdateController {
  private known: 'unknown' | 'yes' | 'no' = 'unknown';
  private timer = 0;
  private pollTimer = 0;
  private busy = false;
  private due = true;
  private lastCheckAt: number | null = null;
  private started = false;
  private unsubscribe: (() => void) | null = null;
  private readonly onVisibility = (): void => {
    if (document.visibilityState !== 'visible') return;
    this.run();
    this.pollSoon();
  };

  constructor(private readonly store: AppStore) {}

  start(): void {
    if (this.started) return;
    this.started = true;
    document.addEventListener('visibilitychange', this.onVisibility);
    this.unsubscribe = this.store.subscribe(
      (s) => s.updateCheck,
      (on) => {
        if (on) this.turnedOn();
        else this.turnedOff();
      },
    );
    this.arm();
    // With the setting off nothing is checked, but one read of the state tells whether updates
    // exist here at all, so the switch shows in the app and not in the browser.
    if (this.store.get().updateCheck) this.run();
    else void this.sync();
  }

  /** Clears the timers and listeners. */
  dispose(): void {
    this.started = false;
    window.clearTimeout(this.timer);
    window.clearTimeout(this.pollTimer);
    this.timer = 0;
    this.pollTimer = 0;
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  /** The user chose "Update and restart". */
  async install(): Promise<void> {
    const s = this.store.get();
    if (s.updateState !== 'available') return;
    this.store.set({ updateState: 'installing', updateMessage: '' });
    if (await startInstall()) {
      this.pollSoon();
      return;
    }
    this.store.set({ updateState: 'available', updateMessage: 'The update could not start.' });
    void this.sync();
  }

  private turnedOn(): void {
    if (this.lastCheckAt === null || Date.now() - this.lastCheckAt >= CHECK_EVERY_MS) {
      this.due = true;
    }
    this.arm();
    this.run();
  }

  private turnedOff(): void {
    window.clearTimeout(this.timer);
    this.timer = 0;
  }

  /** The one 24 h wait. Re-armed after every check. */
  private arm(): void {
    window.clearTimeout(this.timer);
    this.timer = 0;
    if (!this.started || this.known === 'no' || !this.store.get().updateCheck) return;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      this.due = true;
      this.arm();
      this.run();
    }, CHECK_EVERY_MS);
  }

  /** Runs the check when it is due, the setting is on, the tab shows and none is running. */
  private run(): void {
    if (!this.started || this.busy || !this.due || this.known === 'no') return;
    if (document.visibilityState !== 'visible') return;
    if (!this.store.get().updateCheck) return;
    this.busy = true;
    this.due = false;
    void this.check();
  }

  private async check(): Promise<void> {
    try {
      const snapshot = await checkUpdate();
      this.lastCheckAt = Date.now();
      this.apply(snapshot);
    } finally {
      this.busy = false;
    }
  }

  /** One state read, for the install poll and after a failed start. */
  private async sync(): Promise<void> {
    this.apply(await getUpdate());
  }

  private apply(snapshot: UpdateSnapshot | null): void {
    if (snapshot === null) return;
    if (!snapshot.supported) {
      this.known = 'no';
      window.clearTimeout(this.timer);
      window.clearTimeout(this.pollTimer);
      this.timer = 0;
      this.pollTimer = 0;
      this.store.set({
        updateSupported: false,
        updateInstallable: false,
        updateState: 'idle',
        updateLatest: null,
        updateEntries: [],
      });
      return;
    }
    this.known = 'yes';
    const previous = this.store.get();
    // Installing went back to available: the install did not finish.
    const failed = previous.updateState === 'installing' && snapshot.state === 'available';
    this.store.set({
      updateSupported: true,
      updateInstallable: snapshot.installable,
      updateState: snapshot.state,
      updateLatest: snapshot.latest,
      updateEntries: snapshot.entries,
      updateMessage: failed ? 'The update did not finish. Try again.' : previous.updateMessage,
    });
  }

  /** Starts the install poll when one is needed and none waits. */
  private pollSoon(): void {
    if (this.pollTimer !== 0 || !this.started) return;
    if (this.store.get().updateState !== 'installing') return;
    if (document.visibilityState !== 'visible') return;
    this.pollTimer = window.setTimeout(() => {
      this.pollTimer = 0;
      void this.sync().then(() => {
        this.pollSoon();
      });
    }, POLL_MS);
  }
}
