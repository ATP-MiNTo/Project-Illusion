import { CubicBezier } from './easing.ts';

/** Same curve and duration as the panel's CSS transition. */
export const PANEL_TRANSITION_MS = 320;
export const PANEL_EASING = [0.2, 0.8, 0.2, 1] as const;

/** Where the object is: centre offset from the window centre in pixels (y up) and radius. */
export class Placement {
  x = 0;
  y = 0;
  radius = 100;

  private fromX = 0;
  private fromY = 0;
  private fromR = 100;
  private toX = 0;
  private toY = 0;
  private toR = 100;
  private elapsed = PANEL_TRANSITION_MS;
  private readonly ease = new CubicBezier(...PANEL_EASING);

  get moving(): boolean {
    return this.elapsed < PANEL_TRANSITION_MS;
  }

  /** Moves to a new target, with the panel's transition or at once. */
  setTarget(x: number, y: number, radius: number, animate: boolean): void {
    if (x === this.toX && y === this.toY && radius === this.toR) return;
    this.fromX = this.x;
    this.fromY = this.y;
    this.fromR = this.radius;
    this.toX = x;
    this.toY = y;
    this.toR = radius;
    if (animate) {
      this.elapsed = 0;
    } else {
      this.elapsed = PANEL_TRANSITION_MS;
      this.x = x;
      this.y = y;
      this.radius = radius;
    }
  }

  /** Advances in real time, whatever the motion speeds are. */
  step(dtMs: number): void {
    if (this.elapsed >= PANEL_TRANSITION_MS) return;
    this.elapsed = Math.min(PANEL_TRANSITION_MS, this.elapsed + dtMs);
    const k = this.ease.at(this.elapsed / PANEL_TRANSITION_MS);
    this.x = this.fromX + (this.toX - this.fromX) * k;
    this.y = this.fromY + (this.toY - this.fromY) * k;
    this.radius = this.fromR + (this.toR - this.fromR) * k;
  }
}
