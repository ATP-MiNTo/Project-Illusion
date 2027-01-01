/** Continuous covering needed before the frame rate starts to fall. */
export const SLOW_HOLD_MS = 2000;
/** Time from the full rate down to the slow one. */
export const SLOW_DOWN_MS = 2000;
/** Time from the slow rate back to the full one. */
export const SLOW_UP_MS = 1000;
export const SLOW_TARGET_FPS = 10;

/**
 * The gradual frame cap of a covered wallpaper. A progress from 0 (full rate) to 1 (the slow rate)
 * rises only after `slow` has lasted the hold without a break, and falls otherwise, so it never
 * jumps: not on a reversal, and `slow` coming back keeps it rising only after a new hold. Pure:
 * time is passed in. Mutable on purpose, because it is stepped on every frame.
 */
export class SlowEase {
  private progress = 0;
  private heldMs = 0;

  /** The cap is in effect, easing included. */
  get active(): boolean {
    return this.progress > 0;
  }

  /**
   * Advances by `dtMs` and returns the cap in frames a second, 0 for no cap. `topFps` is the rate
   * without the slow cap.
   */
  step(dtMs: number, slow: boolean, topFps: number): number {
    const dt = dtMs > 0 ? dtMs : 0;
    let falling = dt;
    let rising = 0;
    if (slow) {
      // The part of this step that completes the hold still eases up; the rest eases down.
      falling = Math.min(dt, SLOW_HOLD_MS - this.heldMs);
      rising = dt - falling;
      this.heldMs += falling;
    } else {
      this.heldMs = 0;
    }
    this.progress = Math.max(0, this.progress - falling / SLOW_UP_MS);
    this.progress = Math.min(1, this.progress + rising / SLOW_DOWN_MS);
    // A sum of fractions does not quite reach either end.
    if (this.progress < 1e-9) this.progress = 0;
    if (this.progress > 1 - 1e-9) this.progress = 1;
    if (this.progress === 0 || !(topFps > SLOW_TARGET_FPS)) return 0;
    // Smoothstep, then a geometric mix, so each step looks as big as the last.
    const eased = this.progress * this.progress * (3 - 2 * this.progress);
    return topFps * (SLOW_TARGET_FPS / topFps) ** eased;
  }
}
