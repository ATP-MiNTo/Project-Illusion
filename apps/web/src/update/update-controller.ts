import { loadUpdateCheckedAt, saveUpdateCheckedAt } from '../persistence/storage.ts';
import type { AppStore } from '../store/state.ts';
import { isCheckDue, nextCheckAfter } from './check-schedule.ts';
import {
  checkUpdate,
  deferUpdate,
  getUpdate,
  installUpdate,
  markSeen,
  startDownload,
} from './update-client.ts';
import type { UpdateEntry, UpdateSnapshot } from './update-client.ts';

/** After an automatic check that failed, the next try waits at least this long. */
export const RETRY_AFTER_MS = 30 * 60 * 1000;
/** How often the state is read while a download or an install runs. */
export const POLL_MS = 1000;
/** How long the pill shows "Up to date" or "Couldn't check" after a manual check. */
export const FLASH_MS = 3000;
/** Seconds between a finished download and the install it starts. */
export const COUNTDOWN_FROM = 5;
/** The weight of the newest speed sample in the moving average. */
const SPEED_WEIGHT = 0.4;
/** Fewer milliseconds between two polls than this give no new speed sample. */
const MIN_SAMPLE_MS = 200;
/** After "Update on next start" from a ready update, the state is read this many more times. */
const DEFER_READS = 5;

const FAILED = 'The update did not finish. Try again.';
const NOT_STARTED = 'The update could not start.';

/** What the pill and the dialogs ask of the updater. */
export interface UpdateActions {
  /** A manual check (the pill): runs even when "Check for updates" is off. */
  checkNow(): void;
  /** "Update now" on an available update: downloads it. */
  download(): void;
  /** "Update on next start". */
  defer(): void;
  /** Installs a ready or deferred update and restarts. */
  install(): void;
  /** "Update now" on a ready update: a short countdown, then the install. */
  startCountdown(): void;
  cancelCountdown(): void;
  /** The what's-new dialog was shown and closed. */
  seen(): void;
}

function sameEntries(a: readonly UpdateEntry[], b: readonly UpdateEntry[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (x?.version !== y?.version || x?.date !== y?.date) return false;
    if (!x || !y) return false;
    if (x.groups.length !== y.groups.length) return false;
    for (let g = 0; g < x.groups.length; g += 1) {
      const gx = x.groups[g];
      const gy = y.groups[g];
      if (gx?.title !== gy?.title || gx?.items.length !== gy?.items.length) return false;
      if (!gx || !gy) return false;
      for (let n = 0; n < gx.items.length; n += 1) {
        if (gx.items[n] !== gy.items[n]) return false;
      }
    }
  }
  return true;
}

/**
 * Drives the desktop app's updater from the page. The automatic check honours the "Check for
 * updates" setting and is due at 03:00 in the computer's local time (see `check-schedule.ts`). One
 * timer waits for the next 03:00 and is re-armed after it fires and when the tab shows again (a
 * sleep, a time-zone or a clock change). A check that was missed (the app was closed or asleep at
 * the last 03:00, or none ever ran) runs at start. The time of the last finished check is kept in
 * `persistence/`. A check that falls due while the tab is hidden runs when it shows again, and
 * none overlaps another. Only the controller made with `schedule: true` (the main window) does
 * this; the settings window's one only reads the state and runs manual checks.
 * The pill's manual check runs whatever the setting says. A check puts the state at "checking"
 * while it is in flight (only from idle, none or error, so an offer never flickers) and, for a
 * manual one, flashes "Up to date" or "Couldn't check" for 3 s (one timer).
 *
 * While a download or an install runs, the state is read every second, chained after each answer,
 * paused while the tab is hidden, and the download speed is a moving average of the bytes between
 * reads. A finished download that the person started opens the dialog with a 5 s countdown (one
 * 1 s timer) that ends in the install; Cancel stops it and the update stays ready. A newly found
 * version opens the dialog once per page session. Where the helper cannot update (the browser
 * build) nothing is shown and nothing more is asked. Never runs in the frame loop.
 */
export class UpdateController implements UpdateActions {
  private known: 'unknown' | 'yes' | 'no' = 'unknown';
  private timer = 0;
  private pollTimer = 0;
  private pollBusy = false;
  private flashTimer = 0;
  private countdownTimer = 0;
  private busy = false;
  private lastCheckAt: number | null = null;
  /** After a failed automatic check: no new automatic try before this time. */
  private retryAt = 0;
  private started = false;
  private unsubscribe: (() => void) | null = null;
  /** Versions whose dialog already opened by itself in this page session. */
  private readonly autoShown = new Set<string>();
  private whatsNewTaken = false;
  private lastDone = -1;
  private lastAt = 0;
  private deferReads = 0;
  private readonly onVisibility = (): void => {
    if (document.visibilityState !== 'visible') return;
    // The computer may have slept, or its clock or time zone changed: wait for the right 03:00.
    this.arm();
    this.run();
    this.pollSoon();
  };

  /** `schedule`: this window owns the automatic check. Only one window may. */
  constructor(
    private readonly store: AppStore,
    private readonly schedule: boolean,
  ) {}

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
    if (this.schedule) this.lastCheckAt = loadUpdateCheckedAt();
    this.arm();
    // Without a schedule, or with the setting off, nothing is checked by itself, but one read of
    // the state tells whether updates exist here at all, so the pill shows in the app and not in
    // the browser.
    // A check that is not due yet starts nothing, so the state is read once here too.
    if (this.schedule && this.store.get().updateCheck) this.run();
    if (!this.busy) void this.sync();
  }

  /** Clears the timers and listeners. */
  dispose(): void {
    this.started = false;
    window.clearTimeout(this.timer);
    window.clearTimeout(this.pollTimer);
    window.clearTimeout(this.flashTimer);
    window.clearInterval(this.countdownTimer);
    this.timer = 0;
    this.pollTimer = 0;
    this.flashTimer = 0;
    this.countdownTimer = 0;
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  checkNow(): void {
    if (!this.started || this.busy || this.known === 'no') return;
    const state = this.store.get().updateState;
    if (state !== 'idle' && state !== 'none' && state !== 'error') return;
    this.busy = true;
    void this.check(true);
  }

  download(): void {
    if (this.store.get().updateState !== 'available') return;
    this.store.set({
      updateState: 'downloading',
      updateMode: 'now',
      updateProgress: { done: 0, total: null },
      updateSpeed: 0,
      updateMessage: '',
    });
    this.resetSpeed();
    void startDownload().then((started) => {
      if (started) this.pollSoon();
      else this.notStarted();
    });
  }

  defer(): void {
    const before = this.store.get().updateState;
    if (before !== 'available' && before !== 'ready') return;
    this.stopCountdown();
    if (before === 'available') {
      this.store.set({
        updateState: 'downloading',
        updateMode: 'next',
        updateProgress: { done: 0, total: null },
        updateSpeed: 0,
        updateMessage: '',
      });
      this.resetSpeed();
    } else {
      this.store.set({ updateMessage: '' });
    }
    void deferUpdate().then((started) => {
      if (!started) {
        this.notStarted();
        return;
      }
      // A ready update is written to disk a moment later: read the state a few times.
      if (before === 'ready') this.deferReads = DEFER_READS;
      this.pollSoon();
    });
  }

  install(): void {
    const before = this.store.get().updateState;
    if (before !== 'ready' && before !== 'deferred') return;
    this.stopCountdown();
    this.store.set({ updateState: 'installing', updateMessage: '' });
    void installUpdate().then((started) => {
      if (started) this.pollSoon();
      else this.notStarted();
    });
  }

  startCountdown(): void {
    const s = this.store.get();
    if (s.updateState !== 'ready' || !s.updateInstallable || this.countdownTimer !== 0) return;
    this.store.set({ updateCountdown: COUNTDOWN_FROM, updateMessage: '' });
    this.countdownTimer = window.setInterval(() => {
      const left = (this.store.get().updateCountdown ?? 0) - 1;
      if (left > 0) {
        this.store.set({ updateCountdown: left });
        return;
      }
      this.install();
    }, 1000);
  }

  cancelCountdown(): void {
    this.stopCountdown();
  }

  seen(): void {
    if (this.store.get().updateWhatsNew === null) return;
    this.store.set({ updateWhatsNew: null });
    void markSeen();
  }

  private stopCountdown(): void {
    if (this.countdownTimer !== 0) {
      window.clearInterval(this.countdownTimer);
      this.countdownTimer = 0;
    }
    this.store.set({ updateCountdown: null });
  }

  /** A start was refused or never answered: say so and read the real state. */
  private notStarted(): void {
    this.store.set({ updateMessage: NOT_STARTED });
    void this.sync().finally(() => {
      this.pollSoon();
    });
  }

  private turnedOn(): void {
    if (!this.schedule) return;
    this.arm();
    this.run();
  }

  private turnedOff(): void {
    window.clearTimeout(this.timer);
    this.timer = 0;
  }

  /** The one wait, until the next 03:00 local time. Re-armed after it fires and when the tab shows. */
  private arm(): void {
    window.clearTimeout(this.timer);
    this.timer = 0;
    if (!this.schedule || !this.started || this.known === 'no' || !this.store.get().updateCheck) {
      return;
    }
    const target = nextCheckAfter(Date.now());
    this.timer = window.setTimeout(
      () => {
        this.timer = 0;
        this.arm();
        // A timer may fire a few milliseconds early; the slot it waited for has come.
        this.run(Math.max(Date.now(), target));
      },
      Math.max(0, target - Date.now()),
    );
  }

  /** Runs the automatic check when it is due, the setting is on, the tab shows and none is running. */
  private run(now: number = Date.now()): void {
    if (!this.schedule || !this.started || this.busy || this.known === 'no') return;
    if (document.visibilityState !== 'visible') return;
    if (now < this.retryAt || !isCheckDue(this.lastCheckAt, now)) return;
    const s = this.store.get();
    if (!s.updateCheck) return;
    // A download, a saved update or an install owns the state; the app would not look anyway.
    if (['downloading', 'ready', 'deferred', 'installing'].includes(s.updateState)) return;
    this.busy = true;
    void this.check(false);
  }

  private async check(manual: boolean): Promise<void> {
    const before = this.store.get().updateState;
    const quiet = before === 'idle' || before === 'none' || before === 'error';
    if (quiet) this.store.set({ updateState: 'checking' });
    if (manual) this.setFlash('none');
    try {
      const snapshot = await checkUpdate();
      if (snapshot === null && quiet) this.store.set({ updateState: 'error' });
      this.apply(snapshot, true);
      this.record(snapshot !== null && snapshot.state !== 'error', manual);
      if (manual) {
        const after = this.store.get().updateState;
        if (after === 'none') this.setFlash('uptodate');
        else if (after === 'error') this.setFlash('failed');
      }
    } finally {
      this.busy = false;
    }
  }

  /**
   * Keeps the time of a check that reached an answer (a failed one is retried at the next start,
   * after a pause). Every window writes it; only the one that schedules reads it back.
   */
  private record(answered: boolean, manual: boolean): void {
    const now = Date.now();
    if (answered) {
      this.lastCheckAt = now;
      saveUpdateCheckedAt(now);
    } else if (!manual) {
      this.retryAt = now + RETRY_AFTER_MS;
    }
  }

  private setFlash(flash: 'none' | 'uptodate' | 'failed'): void {
    window.clearTimeout(this.flashTimer);
    this.flashTimer = 0;
    this.store.set({ updateFlash: flash });
    if (flash === 'none') return;
    this.flashTimer = window.setTimeout(() => {
      this.flashTimer = 0;
      this.store.set({ updateFlash: 'none' });
    }, FLASH_MS);
  }

  /** One state read, for the first look, the polls and after a refused start. */
  private async sync(): Promise<void> {
    this.apply(await getUpdate(), false);
  }

  private resetSpeed(): void {
    this.lastDone = -1;
    this.lastAt = 0;
  }

  /** The speed after a poll: a moving average of the bytes since the last sample. */
  private speedAfter(done: number, previous: number): number {
    const now = performance.now();
    if (this.lastDone < 0) {
      this.lastDone = done;
      this.lastAt = now;
      return previous;
    }
    const ms = now - this.lastAt;
    if (ms < MIN_SAMPLE_MS) return previous;
    const sample = Math.max(0, done - this.lastDone) / (ms / 1000);
    this.lastDone = done;
    this.lastAt = now;
    return previous > 0 ? previous + (sample - previous) * SPEED_WEIGHT : sample;
  }

  private apply(snapshot: UpdateSnapshot | null, fromCheck: boolean): void {
    if (snapshot === null) return;
    if (!snapshot.supported) {
      this.known = 'no';
      window.clearTimeout(this.timer);
      window.clearTimeout(this.pollTimer);
      this.timer = 0;
      this.pollTimer = 0;
      this.stopCountdown();
      this.store.set({
        updateSupported: false,
        updateSource: snapshot.source,
        updateInstallable: false,
        updateManaged: false,
        updateState: 'idle',
        updateLatest: null,
        updateEntries: [],
        updateMode: null,
        updateProgress: null,
        updateSpeed: 0,
        updateDialogOpen: false,
      });
      return;
    }
    this.known = 'yes';
    const previous = this.store.get();
    const state = snapshot.state;

    // A download or an install that went back a step did not finish. Starting one clears it.
    let message = previous.updateMessage;
    if (state === 'downloading' || state === 'installing') {
      message = '';
    } else if (
      (previous.updateState === 'installing' &&
        (state === 'ready' || state === 'deferred' || state === 'available')) ||
      (previous.updateState === 'downloading' && state === 'available')
    ) {
      message = FAILED;
    }

    let speed = 0;
    if (state === 'downloading' && snapshot.progress) {
      speed = this.speedAfter(snapshot.progress.done, previous.updateSpeed);
    } else {
      this.resetSpeed();
    }
    const old = previous.updateProgress;
    const progress =
      old?.done === snapshot.progress?.done && old?.total === snapshot.progress?.total
        ? old
        : snapshot.progress;

    this.store.set({
      updateSupported: true,
      updateSource: false,
      updateInstallable: snapshot.installable,
      updateManaged: snapshot.homebase,
      updateState: state,
      updateLatest: snapshot.latest,
      // The same notes keep the same array, so the dialog does not rebuild them on every poll.
      updateEntries: sameEntries(previous.updateEntries, snapshot.entries)
        ? previous.updateEntries
        : snapshot.entries,
      updateMode: snapshot.mode,
      updateProgress: progress,
      updateSpeed: speed,
      updateMessage: message,
    });

    if (state !== 'ready') this.stopCountdownIfRunning();
    if (snapshot.whatsNew && !this.whatsNewTaken) {
      this.whatsNewTaken = true;
      this.store.set({ updateWhatsNew: snapshot.whatsNew });
    }
    // The download the person started finished: show it and count down to the install.
    if (
      previous.updateState === 'downloading' &&
      state === 'ready' &&
      snapshot.mode === 'now' &&
      snapshot.installable
    ) {
      this.startCountdown();
      this.store.set({ updateDialogOpen: true });
    }
    // A newly found version opens the dialog by itself, once per version and page session.
    if (fromCheck && state === 'available' && snapshot.latest !== null) {
      if (!this.autoShown.has(snapshot.latest)) {
        this.autoShown.add(snapshot.latest);
        this.store.set({ updateDialogOpen: true });
      }
    }
    this.pollSoon();
  }

  private stopCountdownIfRunning(): void {
    if (this.countdownTimer !== 0 || this.store.get().updateCountdown !== null)
      this.stopCountdown();
  }

  private needsPoll(): boolean {
    const state = this.store.get().updateState;
    return state === 'downloading' || state === 'installing' || this.deferReads > 0;
  }

  /** Starts the next read when one is needed and none waits. One at a time, chained. */
  private pollSoon(): void {
    if (this.pollTimer !== 0 || this.pollBusy || !this.started) return;
    if (document.visibilityState !== 'visible' || !this.needsPoll()) return;
    this.pollTimer = window.setTimeout(() => {
      this.pollTimer = 0;
      if (this.deferReads > 0) this.deferReads -= 1;
      this.pollBusy = true;
      void this.sync().finally(() => {
        this.pollBusy = false;
        this.pollSoon();
      });
    }, POLL_MS);
  }
}
