/** A CSS-style cubic bezier easing, solved without allocation. Matches `cubic-bezier(...)`. */
export class CubicBezier {
  constructor(
    private readonly x1: number,
    private readonly y1: number,
    private readonly x2: number,
    private readonly y2: number,
  ) {}

  private sample(a: number, b: number, t: number): number {
    const u = 1 - t;
    return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t;
  }

  private slope(a: number, b: number, t: number): number {
    const u = 1 - t;
    return 3 * u * u * a + 6 * u * t * (b - a) + 3 * t * t * (1 - b);
  }

  at(x: number): number {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i += 1) {
      const err = this.sample(this.x1, this.x2, t) - x;
      if (Math.abs(err) < 1e-5) break;
      const d = this.slope(this.x1, this.x2, t);
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    t = Math.min(1, Math.max(0, t));
    return this.sample(this.y1, this.y2, t);
  }
}
