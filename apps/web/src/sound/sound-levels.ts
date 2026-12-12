/**
 * What the frame loop reads each frame. One object, refilled in place, so nothing is allocated
 * per frame. Numbers only: no sound is ever kept.
 */
export interface SoundLevels {
  /** Smoothed loudness, bass and treble, 0 to 1. */
  level: number;
  bass: number;
  treble: number;
  /** A bass beat started in this frame. At most two a second. */
  beat: boolean;
  /** A treble peak started in this frame. At most two a second. */
  trebleBeat: boolean;
  /** True while audio numbers arrived in the last 500 ms. */
  fresh: boolean;
}

export function createSoundLevels(): SoundLevels {
  return { level: 0, bass: 0, treble: 0, beat: false, trebleBeat: false, fresh: false };
}

/** One raw number times the Sound sensitivity gain, held to 0 to 1. */
export function applyGain(value: number, gain: number): number {
  const v = value * gain;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Seconds a value takes to follow a rise and a fall (time constants). */
export const ATTACK_S = 0.04;
export const RELEASE_S = 0.25;
/** Numbers older than this count as no audio. */
export const FRESH_MS = 500;
/** Two beats are never closer than this, so at most 2 a second. */
export const BEAT_REFRACTORY_MS = 500;

const ONSET_MIN = 0.4;
const ONSET_RISE = 0.25;
const MEAN_FOLLOW = 0.05;

/** Finds the start of a peak: a value well above its own running mean, then a pause. */
export class OnsetDetector {
  private mean = 0;
  private primed = false;
  private last = -Infinity;

  reset(): void {
    this.mean = 0;
    this.primed = false;
    this.last = -Infinity;
  }

  /** One value in, true when it starts a beat. `nowMs` is passed in, never read. */
  update(value: number, nowMs: number): boolean {
    if (!this.primed) {
      this.primed = true;
      this.mean = value;
      return false;
    }
    const onset =
      value >= ONSET_MIN &&
      value - this.mean >= ONSET_RISE &&
      nowMs - this.last >= BEAT_REFRACTORY_MS;
    this.mean += (value - this.mean) * MEAN_FOLLOW;
    if (onset) this.last = nowMs;
    return onset;
  }
}

/**
 * Takes the raw numbers as they arrive from the helper and gives the frame loop smoothed values
 * and beat flags. Fast attack, slower release, so a hit shows at once and fades gently.
 */
export class SoundAnalyser {
  private rawLevel = 0;
  private rawBass = 0;
  private rawTreble = 0;
  private rawAt = -Infinity;
  private pendingBeat = false;
  private pendingTreble = false;
  private readonly bassOnsets = new OnsetDetector();
  private readonly trebleOnsets = new OnsetDetector();

  /** One validated frame from the stream. Runs outside the frame loop and allocates nothing. */
  push(level: number, bass: number, treble: number, nowMs: number): void {
    this.rawLevel = level;
    this.rawBass = bass;
    this.rawTreble = treble;
    this.rawAt = nowMs;
    if (this.bassOnsets.update(bass, nowMs)) this.pendingBeat = true;
    if (this.trebleOnsets.update(treble, nowMs)) this.pendingTreble = true;
  }

  /** The stream stopped: forget everything so the values fall to rest. */
  reset(): void {
    this.rawLevel = 0;
    this.rawBass = 0;
    this.rawTreble = 0;
    this.rawAt = -Infinity;
    this.pendingBeat = false;
    this.pendingTreble = false;
    this.bassOnsets.reset();
    this.trebleOnsets.reset();
  }

  /** Fills `out` for this frame. `dt` is real seconds. */
  step(dt: number, nowMs: number, out: SoundLevels): void {
    const fresh = nowMs - this.rawAt <= FRESH_MS;
    out.fresh = fresh;
    out.beat = fresh && this.pendingBeat;
    out.trebleBeat = fresh && this.pendingTreble;
    this.pendingBeat = false;
    this.pendingTreble = false;
    const attack = 1 - Math.exp(-dt / ATTACK_S);
    const release = 1 - Math.exp(-dt / RELEASE_S);
    out.level = follow(out.level, fresh ? this.rawLevel : 0, attack, release);
    out.bass = follow(out.bass, fresh ? this.rawBass : 0, attack, release);
    out.treble = follow(out.treble, fresh ? this.rawTreble : 0, attack, release);
  }
}

function follow(current: number, target: number, attack: number, release: number): number {
  return current + (target - current) * (target > current ? attack : release);
}
