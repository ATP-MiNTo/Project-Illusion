const TAU = Math.PI * 2;
/** Seconds of one Breathe cycle at 1x. */
export const BREATHE_SECONDS = 8;
/** Lowest strength multiplier Breathe reaches. */
export const BREATHE_MIN = 0.45;
/** Breathe runs no faster than this, so a cycle is never shorter than two seconds. */
export const BREATHE_SPEED_CAP = 4;
/** Seconds the hue wheel takes for one turn at 1x. */
export const RAINBOW_SECONDS = 60;
/** The hue never moves faster than this many degrees a second. */
export const HUE_RATE_CAP = 60;
/** How fast a change of mode eases in, per second. */
const EASE_RATE = 8;
const SETTLED = 0.002;

/** One Breathe clock step at `speed`, capped at 4x. */
function advanceBreathe(clock: number, dt: number, speed: number): number {
  return (clock + dt * Math.min(speed, BREATHE_SPEED_CAP)) % BREATHE_SECONDS;
}

/** One hue clock step at `speed`, never faster than 60 degrees a second. */
function advanceHue(clock: number, dt: number, speed: number): number {
  return (clock + dt * Math.min(speed / RAINBOW_SECONDS, HUE_RATE_CAP / 360)) % 1;
}

/** The strength multiplier at a point of the Breathe clock. */
function breathing(clock: number): number {
  const wave = 0.5 + 0.5 * Math.cos((TAU * clock) / BREATHE_SECONDS);
  return BREATHE_MIN + (1 - BREATHE_MIN) * wave;
}

/** One object the loop refills each frame, so reading the settings allocates nothing. */
export interface ColourSettings {
  breatheObject: boolean;
  breatheBackground: boolean;
  rainbowObject: boolean;
  rainbowBackground: boolean;
  /** Effective colour speed of each layer: 0 while held. */
  speedObject: number;
  speedBackground: number;
}

interface Uniform {
  value: number;
}

/**
 * The colour animation. Its six uniforms are shared by reference with every shader that reads
 * them, so a frame changes a few numbers and nothing else: no theme change, no allocation.
 * Each layer has its own `strength` multiplier (Breathe moves it) and its own rainbow value (how
 * much of the turn of the colour wheel, `hue`, the layer takes). The panel never reads these:
 * only the scenes move. Thumbnails use an instance that never steps, so they keep the base colour.
 */
export class ColourFx {
  readonly strengthObject: Uniform = { value: 1 };
  readonly strengthBackground: Uniform = { value: 1 };
  readonly hueObject: Uniform = { value: 0 };
  readonly hueBackground: Uniform = { value: 0 };
  readonly rainbowObject: Uniform = { value: 0 };
  readonly rainbowBackground: Uniform = { value: 0 };
  private breatheClockObject = 0;
  private breatheClockBackground = 0;
  private hueClockObject = 0;
  private hueClockBackground = 0;
  private wasSettling = false;

  /** True while a value is still easing towards its target. */
  get settling(): boolean {
    return this.wasSettling;
  }

  /** Whether the colour moves now, so the frame loop must not idle. */
  animating(c: ColourSettings): boolean {
    const object = c.speedObject > 0 && (c.breatheObject || c.rainbowObject);
    const background = c.speedBackground > 0 && (c.breatheBackground || c.rainbowBackground);
    return object || background || this.wasSettling;
  }

  /** Back to the base colour, at once. For reduced motion and for the first frame. */
  reset(c: { readonly rainbowObject: boolean; readonly rainbowBackground: boolean }): void {
    this.breatheClockObject = 0;
    this.breatheClockBackground = 0;
    this.hueClockObject = 0;
    this.hueClockBackground = 0;
    this.strengthObject.value = 1;
    this.strengthBackground.value = 1;
    this.hueObject.value = 0;
    this.hueBackground.value = 0;
    this.rainbowObject.value = c.rainbowObject ? 1 : 0;
    this.rainbowBackground.value = c.rainbowBackground ? 1 : 0;
    this.wasSettling = false;
  }

  /** Advances by `dt` real seconds. */
  step(dt: number, c: ColourSettings): void {
    const movingObject = c.speedObject > 0;
    const movingBackground = c.speedBackground > 0;
    if (movingObject) {
      this.breatheClockObject = advanceBreathe(this.breatheClockObject, dt, c.speedObject);
      this.hueClockObject = advanceHue(this.hueClockObject, dt, c.speedObject);
    }
    if (movingBackground) {
      this.breatheClockBackground = advanceBreathe(
        this.breatheClockBackground,
        dt,
        c.speedBackground,
      );
      this.hueClockBackground = advanceHue(this.hueClockBackground, dt, c.speedBackground);
    }
    const follow = 1 - Math.exp(-dt * EASE_RATE);
    const so = this.ease(
      this.strengthObject,
      c.breatheObject ? breathing(this.breatheClockObject) : 1,
      follow,
    );
    const sb = this.ease(
      this.strengthBackground,
      c.breatheBackground ? breathing(this.breatheClockBackground) : 1,
      follow,
    );
    const ro = this.ease(this.rainbowObject, c.rainbowObject ? 1 : 0, follow);
    const rb = this.ease(this.rainbowBackground, c.rainbowBackground ? 1 : 0, follow);
    this.hueObject.value = this.hueClockObject;
    this.hueBackground.value = this.hueClockBackground;
    // A breathing strength always trails its target a little; it does not count as settling.
    this.wasSettling =
      (so && !(c.breatheObject && movingObject)) ||
      (sb && !(c.breatheBackground && movingBackground)) ||
      ro ||
      rb;
  }

  /** Moves `u` towards `target`. Returns true while it is still apart. */
  private ease(u: Uniform, target: number, follow: number): boolean {
    const gap = target - u.value;
    if (Math.abs(gap) < SETTLED * 0.5) {
      u.value = target;
      return false;
    }
    u.value += gap * follow;
    return Math.abs(target - u.value) >= SETTLED;
  }
}
