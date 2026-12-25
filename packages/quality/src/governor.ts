import {
  CALM_MS,
  CPU_LIMITS,
  FAILED_LIFT_MS,
  IGNORE_AFTER_CHANGE_MS,
  IGNORE_AFTER_DISTURB_MS,
  AUTO_ORDER,
  MAX_CALM_MS,
  MEMORY_LIMIT,
  OVERLOAD_MS,
  RAISE_MARGIN,
  RAISE_READINGS,
} from './levels.ts';
import { RICH_CAP, frameCapFor } from './rich.ts';
import type { RichFps } from './rich.ts';
import type { Level, Power, PressureState, QualityMode } from './levels.ts';

/** Places on the Auto ladder (`AUTO_ORDER`), 0 the best. Ultra is not on it. */
const HIGH = AUTO_ORDER.indexOf('high');
const LOWEST = AUTO_ORDER.length - 1;

function indexForCpu(cpu: number, margin: number): number {
  if (cpu < CPU_LIMITS[0] - margin) return 0;
  if (cpu < CPU_LIMITS[1] - margin) return 1;
  if (cpu < CPU_LIMITS[2] - margin) return 2;
  return LOWEST;
}

function targetIndex(cpu: number | null, memory: number | null, margin: number): number {
  const base = cpu === null ? HIGH : indexForCpu(cpu, margin);
  const penalty = memory !== null && memory > MEMORY_LIMIT - margin ? 1 : 0;
  return Math.min(LOWEST, base + penalty);
}

/**
 * Decides the quality level in use. Pure: time is passed in, nothing is allocated per frame.
 * Mutable on purpose, because frame samples arrive every frame.
 */
export class QualityGovernor {
  private mode: QualityMode = 'auto';
  private power: Power = 'unknown';
  private cpuKnown = false;
  private readingIndex = HIGH;
  private raiseStreak = 0;
  private pressure: PressureState = 'nominal';
  private frameOffset = 0;
  private overloadMs = 0;
  private calmMs = 0;
  private waitMs = CALM_MS;
  private ignoreUntil = 0;
  private liftedAt = -Infinity;
  private current: Level = 'high';
  private degraded = false;
  /** The place on the Auto ladder Auto may not go above, or -1 for no cap. */
  private capIndex = -1;
  /** Enchant or a finish is in use: its frame cap applies at High and above. */
  private rich = false;
  /** The rate asked for Enchant and the finishes at Max and Ultra. */
  private fps: RichFps = RICH_CAP;

  constructor() {
    this.recompute();
  }

  /** The level in use. */
  get level(): Level {
    return this.current;
  }

  /** Max and Ultra are allowed only on mains power. */
  get maxAllowed(): boolean {
    return this.power === 'mains';
  }

  /** Manual Max or Ultra is chosen but runs High until mains power is confirmed. */
  get maxDegraded(): boolean {
    return this.degraded;
  }

  get powerState(): Power {
    return this.power;
  }

  /**
   * A level Auto never goes above (the wallpaper, where Max and Ultra would only spend power), or
   * null for no cap. Ultra is not on the Auto ladder, so it is no cap. A manual Max or Ultra is
   * left alone. Returns true when the level in use changed.
   */
  setCap(level: Level | null): boolean {
    this.capIndex = level === null ? -1 : AUTO_ORDER.indexOf(level);
    return this.recompute();
  }

  /**
   * Whether Enchant or a finish is in use. It changes the frame cap of High and above, so the
   * overload budget follows the real cap. The overload and calm times start again.
   */
  setRichActive(on: boolean): void {
    if (on === this.rich) return;
    this.rich = on;
    this.overloadMs = 0;
    this.calmMs = 0;
  }

  /** The rich frame rate asked for. A change starts the overload and calm times again. */
  setRichFps(fps: RichFps): void {
    if (fps === this.fps) return;
    this.fps = fps;
    this.overloadMs = 0;
    this.calmMs = 0;
  }

  /** Returns true when the level in use or the degraded flag changed. */
  setMode(mode: QualityMode): boolean {
    this.mode = mode;
    return this.recompute();
  }

  /** Returns true when the level in use or the degraded flag changed. */
  setReading(cpu: number | null, memory: number | null, power: Power): boolean {
    this.power = power;
    this.cpuKnown = cpu !== null;
    const target = targetIndex(cpu, memory, 0);
    if (target > this.readingIndex) {
      this.readingIndex = target;
      this.raiseStreak = 0;
    } else if (target < this.readingIndex) {
      const raiseTarget = targetIndex(cpu, memory, RAISE_MARGIN);
      if (raiseTarget < this.readingIndex) {
        this.raiseStreak += 1;
        if (this.raiseStreak >= RAISE_READINGS) {
          this.readingIndex -= 1;
          this.raiseStreak = 0;
        }
      } else {
        this.raiseStreak = 0;
      }
    } else {
      this.raiseStreak = 0;
    }
    return this.recompute();
  }

  /** Compute Pressure state, where the browser has it. */
  setPressure(state: PressureState): boolean {
    this.pressure = state;
    return this.recompute();
  }

  /** Call after a resize, a tab return or a level change: frame samples are ignored for a while. */
  disturb(nowMs: number): void {
    this.ignoreUntil = nowMs + IGNORE_AFTER_DISTURB_MS;
    this.overloadMs = 0;
    this.calmMs = 0;
  }

  /**
   * One frame sample: the time since the previous rendered frame. The caller does not send
   * samples while hidden or while both speeds are 0. Returns true when the level changed.
   */
  frameSample(dtMs: number, nowMs: number): boolean {
    if (this.mode !== 'auto') return false;
    if (nowMs < this.ignoreUntil) {
      this.overloadMs = 0;
      return false;
    }
    const cap = frameCapFor(this.current, this.rich, this.fps);
    const budget = cap > 0 ? 1000 / cap : 1000 / 55;
    if (dtMs > budget * 1.5) {
      this.calmMs = 0;
      this.overloadMs += dtMs;
      if (this.overloadMs >= OVERLOAD_MS) {
        this.overloadMs = 0;
        if (nowMs - this.liftedAt < FAILED_LIFT_MS) {
          this.waitMs = Math.min(this.waitMs * 2, MAX_CALM_MS);
        }
        // Already at the lowest level: the offset stays put, so recovery is not made longer.
        if (this.baseIndex() + this.frameOffset < LOWEST) this.frameOffset += 1;
        this.ignoreUntil = nowMs + IGNORE_AFTER_CHANGE_MS;
        return this.recompute();
      }
      return false;
    }
    this.overloadMs = 0;
    if (this.frameOffset > 0) {
      this.calmMs += dtMs;
      if (this.calmMs >= this.waitMs) {
        this.calmMs = 0;
        this.frameOffset -= 1;
        this.liftedAt = nowMs;
        if (this.frameOffset === 0) this.waitMs = CALM_MS;
        this.ignoreUntil = nowMs + IGNORE_AFTER_CHANGE_MS;
        return this.recompute();
      }
    }
    return false;
  }

  /** The level index the readings alone ask for. */
  private baseIndex(): number {
    let index = this.readingIndex;
    if (!this.cpuKnown) index = Math.max(index, HIGH);
    if (index === AUTO_ORDER.indexOf('max') && this.power !== 'mains') index = HIGH;
    if (this.capIndex >= 0) index = Math.max(index, this.capIndex);
    return index;
  }

  private recompute(): boolean {
    let next: Level;
    let degraded = false;
    if (this.mode === 'auto') {
      // Readings may have lowered the base: keep base plus offset within the lowest level.
      this.frameOffset = Math.min(this.frameOffset, LOWEST - this.baseIndex());
      const index = this.baseIndex() + this.frameOffset;
      let result = index;
      if (this.pressure === 'serious') result = Math.max(result, AUTO_ORDER.indexOf('medium'));
      if (this.pressure === 'critical') result = LOWEST;
      next = AUTO_ORDER[result] ?? 'low';
    } else if ((this.mode === 'max' || this.mode === 'ultra') && this.power !== 'mains') {
      next = 'high';
      degraded = true;
    } else {
      next = this.mode;
    }
    const changed = next !== this.current || degraded !== this.degraded;
    this.current = next;
    this.degraded = degraded;
    return changed;
  }
}
