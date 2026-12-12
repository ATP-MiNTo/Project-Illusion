/**
 * What the frame loop reads each frame. One object, refilled in place, so nothing is allocated
 * per frame. Numbers only: no sound is ever kept.
 */
export interface SoundLevels {
  /** Smoothed loudness, bass, mid and treble, 0 to 1. */
  level: number;
  bass: number;
  mid: number;
  treble: number;
  /** A bass beat started in this frame. At most two a second. */
  beat: boolean;
  /** A treble peak started in this frame. At most two a second. */
  trebleBeat: boolean;
  /** True while audio numbers arrived in the last 500 ms. */
  fresh: boolean;
}

export function createSoundLevels(): SoundLevels {
  return { level: 0, bass: 0, mid: 0, treble: 0, beat: false, trebleBeat: false, fresh: false };
}

/** Values up to this pass through the soft curve unchanged. */
export const SOFT_KNEE = 0.7;
/** How wide the soft curve's bend is: the room above the knee, up to 1. */
const SOFT_RANGE = 1 - SOFT_KNEE;

/**
 * A soft limit to 0 to 1. Up to the knee the value is unchanged; above it the value bends towards
 * 1 and never reaches it, with the same value and slope at the knee, so loud music keeps its
 * shape instead of flattening against a hard ceiling. Negative and NaN values give 0.
 */
export function softCurve(value: number): number {
  if (!(value > 0)) return 0;
  if (value <= SOFT_KNEE) return value;
  return SOFT_KNEE + SOFT_RANGE * Math.tanh((value - SOFT_KNEE) / SOFT_RANGE);
}

/**
 * The inverse of `softCurve`: the raw value that curves to `y`. Identity up to the knee. The
 * result stays finite (the input to `atanh` is held below 1). Non-positive and NaN give 0.
 */
export function softCurveInverse(y: number): number {
  if (!(y > 0)) return 0;
  if (y <= SOFT_KNEE) return y;
  const t = Math.min((y - SOFT_KNEE) / SOFT_RANGE, 0.9999);
  return SOFT_KNEE + SOFT_RANGE * Math.atanh(t);
}

/**
 * Re-applies a gain to a value that is already on the soft curve. Equivalent to curving the raw
 * value times both gains, so a gain of 1 is an exact identity and nothing is curved twice.
 */
export function regain(y: number, gain: number): number {
  return gain === 1 ? y : softCurve(softCurveInverse(y) * gain);
}

/** One raw number times a sensitivity gain, passed through the soft curve to 0 to 1. */
export function applyGain(value: number, gain: number): number {
  return softCurve(value * gain);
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
/**
 * Time constant of the running mean, in ms. It was tuned as a follow of 0.05 per line at 30 lines
 * a second, which is 1 - exp(-33.3 / 650); with time deltas the lines can come at 60 a second
 * and the onsets stay the same.
 */
const MEAN_TAU_MS = 650;

/** Finds the start of a peak: a value well above its own running mean, then a pause. */
export class OnsetDetector {
  private mean = 0;
  private primed = false;
  private last = -Infinity;
  private lastAt = 0;

  reset(): void {
    this.mean = 0;
    this.primed = false;
    this.last = -Infinity;
    this.lastAt = 0;
  }

  /** One value in, true when it starts a beat. `nowMs` is passed in, never read. */
  update(value: number, nowMs: number): boolean {
    if (!this.primed) {
      this.primed = true;
      this.mean = value;
      this.lastAt = nowMs;
      return false;
    }
    const onset =
      value >= ONSET_MIN &&
      value - this.mean >= ONSET_RISE &&
      nowMs - this.last >= BEAT_REFRACTORY_MS;
    const follow = 1 - Math.exp(-Math.max(0, nowMs - this.lastAt) / MEAN_TAU_MS);
    this.lastAt = nowMs;
    this.mean += (value - this.mean) * follow;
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
  private rawMid = 0;
  private rawTreble = 0;
  private rawAt = -Infinity;
  private pendingBeat = false;
  private pendingTreble = false;
  private readonly bassOnsets = new OnsetDetector();
  private readonly trebleOnsets = new OnsetDetector();

  /** One validated frame from the stream. Runs outside the frame loop and allocates nothing. */
  push(level: number, bass: number, mid: number, treble: number, nowMs: number): void {
    this.rawLevel = level;
    this.rawBass = bass;
    this.rawMid = mid;
    this.rawTreble = treble;
    this.rawAt = nowMs;
    if (this.bassOnsets.update(bass, nowMs)) this.pendingBeat = true;
    if (this.trebleOnsets.update(treble, nowMs)) this.pendingTreble = true;
  }

  /** The stream stopped: forget everything so the values fall to rest. */
  reset(): void {
    this.rawLevel = 0;
    this.rawBass = 0;
    this.rawMid = 0;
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
    out.mid = follow(out.mid, fresh ? this.rawMid : 0, attack, release);
    out.treble = follow(out.treble, fresh ? this.rawTreble : 0, attack, release);
  }
}

function follow(current: number, target: number, attack: number, release: number): number {
  return current + (target - current) * (target > current ? attack : release);
}
