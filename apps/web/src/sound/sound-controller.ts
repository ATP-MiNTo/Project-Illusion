import { PaceTracker } from '@pi/pace';
import { CLIENT_HEADERS } from '../media/media-poller.ts';
import type { AppState, AppStore, SoundReason } from '../store/state.ts';
import { AudioStream } from './audio-stream.ts';
import { SoundAnalyser, applyGain, createSoundLevels } from './sound-levels.ts';

const AVAILABILITY_TIMEOUT_MS = 4000;
const RECHECK_MS = 30_000;
const BACKOFF_START_MS = 2000;
const BACKOFF_MAX_MS = 30_000;
/** Eases Match pace back to 1x, and over a restart of the tracker. */
const PACE_SWITCH_S = 0.6;

/** Parses `{available, reason}` from the helper. Anything unexpected means not available. */
export function parseAvailability(data: unknown): { available: boolean; reason: SoundReason } {
  if (typeof data !== 'object' || data === null) return { available: false, reason: 'unsupported' };
  const d = data as Record<string, unknown>;
  if (d.available === true) return { available: true, reason: null };
  const reason: SoundReason =
    d.reason === 'needs-permission' || d.reason === 'needs-swiftc' ? d.reason : 'unsupported';
  return { available: false, reason };
}

/** True when a sound effect that is on needs the audio numbers. */
export function wantsSound(s: Readonly<AppState>): boolean {
  return (
    s.soundLevel ||
    s.soundFrequency ||
    s.soundPulseObject ||
    s.soundHueObject ||
    s.soundPulseBackground ||
    s.soundHueBackground
  );
}

/** True when the stream is needed: for a sound effect or for Match pace. */
export function wantsStream(s: Readonly<AppState>): boolean {
  return s.soundPace || wantsSound(s);
}

/**
 * Owns the one audio stream. It runs only while something needs it, the tab is visible, the
 * helper says audio is available, the quality level in use is not Low and the wallpaper is not
 * paused. Otherwise the fetch is
 * aborted, which stops the capture in the helper. A failed stream is retried after 2, 4, 8 s and
 * so on up to 30 s.
 */
export class SoundController {
  /** Refilled every frame by `step`. */
  readonly levels = createSoundLevels();
  private readonly analyser = new SoundAnalyser();
  /** What the loop multiplies the two layers' motion time by. */
  pace = 1;
  private readonly tracker = new PaceTracker();
  /** What is left between `pace` and the tracker after a restart. It fades out. */
  private carry = 0;
  private readonly stream: AudioStream;
  private retryTimer = 0;
  private backoff = BACKOFF_START_MS;
  private lastCheck = -Infinity;
  private checking = false;

  constructor(private readonly store: AppStore) {
    this.stream = new AudioStream({
      onFrame: (level, bass, mid, treble) => {
        // Sound sensitivity scales the numbers before anything reads them, so the beats, the
        // Sound level, Sound pulse and Sound hue all follow it. The store read allocates nothing.
        const { soundSensitivity: gain, soundPace } = this.store.get();
        const now = performance.now();
        // Match pace takes the numbers as they came, so sensitivity does not change it.
        if (soundPace) this.tracker.push(level, bass, mid, treble, now);
        this.analyser.push(
          applyGain(level, gain),
          applyGain(bass, gain),
          applyGain(mid, gain),
          applyGain(treble, gain),
          now,
        );
        this.backoff = BACKOFF_START_MS;
        if (!this.store.get().soundListening) this.store.set({ soundListening: true });
      },
      onEnd: (gotFrames) => {
        this.analyser.reset();
        this.forgetPace();
        this.store.set({ soundListening: false });
        if (!this.shouldRun()) return;
        // A stream that gave nothing may mean the helper cannot capture: ask again why.
        if (!gotFrames) void this.checkAvailability();
        this.scheduleRetry();
      },
    });
  }

  start(): void {
    this.store.subscribe(
      (s) =>
        `${String(wantsStream(s))}|${String(s.soundAvailable)}|${s.level}|${String(s.wallPaused)}`,
      () => {
        this.sync();
      },
    );
    // Switched either way, the tracker starts with no history.
    this.store.subscribe(
      (s) => s.soundPace,
      () => {
        this.forgetPace();
      },
    );
    document.addEventListener('visibilitychange', () => {
      if (
        document.visibilityState === 'visible' &&
        !this.store.get().soundAvailable &&
        performance.now() - this.lastCheck >= RECHECK_MS
      ) {
        void this.checkAvailability();
      }
      this.sync();
    });
    void this.checkAvailability();
    this.sync();
  }

  /** Smooths the latest numbers into `levels`. Called once a frame, allocates nothing. */
  step(nowMs: number, dt: number): void {
    this.analyser.step(dt, nowMs, this.levels);
    const keep = Math.exp(-dt / PACE_SWITCH_S);
    if (this.store.get().soundPace) {
      this.carry *= keep;
      this.pace = this.tracker.step(nowMs, dt) + this.carry;
    } else {
      this.pace = 1 + (this.pace - 1) * keep;
      this.carry = this.pace - 1;
    }
  }

  /** Drops the tracker's history without a jump in `pace`. */
  private forgetPace(): void {
    this.tracker.reset();
    this.carry = this.pace - 1;
  }

  private shouldRun(): boolean {
    const s = this.store.get();
    return (
      wantsStream(s) &&
      s.soundAvailable &&
      s.level !== 'low' &&
      !s.wallPaused &&
      document.visibilityState === 'visible'
    );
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
      this.analyser.reset();
      this.forgetPace();
      this.store.set({ soundListening: false });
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
    let result: { available: boolean; reason: SoundReason } = {
      available: false,
      reason: 'unsupported',
    };
    try {
      const response = await fetch('/api/audio', {
        method: 'GET',
        headers: CLIENT_HEADERS,
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      });
      if (response.ok) result = parseAvailability((await response.json()) as unknown);
    } catch {
      // The helper is missing or slow: no audio.
    } finally {
      window.clearTimeout(timeout);
      this.checking = false;
    }
    this.store.set({ soundAvailable: result.available, soundReason: result.reason });
  }
}
