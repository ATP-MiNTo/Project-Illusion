import { regain } from '../sound/sound-levels.ts';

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
/** Most the Sound hue shift moves from the base colour, in degrees either way. */
export const SOUND_HUE_RANGE = 60;
/** How deep the Sound pulse dips at silence: 0.55 was the old depth, now x1.5. */
export const SOUND_PULSE_DEPTH = 0.55 * 1.5;
/** Strength Sound pulse starts from at silence (0.175); it rises to 1 at full loudness. */
export const LEVEL_STRENGTH_MIN = 1 - SOUND_PULSE_DEPTH;
/** How fast a change of mode eases in, per second. */
const EASE_RATE = 8;
const SETTLED = 0.002;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * The Sound pulse strength multiplier for a loudness, after the layer's own sensitivity. The level
 * is already on the soft curve from the global gain, so the layer gain is re-applied with `regain`
 * and a layer gain of 1 changes nothing.
 */
function loudness(level: number, gain: number): number {
  return LEVEL_STRENGTH_MIN + (1 - LEVEL_STRENGTH_MIN) * regain(level, gain);
}

/**
 * The Sound hue shift, in turns, for the bass and treble after the layer's own sensitivity. Each
 * is re-gained on the soft curve (`regain`) before the difference, so a loud bass cannot hide a treble peak.
 */
function hueShift(treble: number, bass: number, gain: number): number {
  const difference = clamp(regain(treble, gain) - regain(bass, gain), -1, 1);
  return (difference * SOUND_HUE_RANGE) / 360;
}

/** One Breathe clock step at `speed`, capped at 4x. */
function advanceBreathe(clock: number, dt: number, speed: number): number {
  return (clock + dt * Math.min(speed, BREATHE_SPEED_CAP)) % BREATHE_SECONDS;
}

/** One hue clock step at `speed`, never faster than 60 degrees a second. */
export function advanceHue(clock: number, dt: number, speed: number): number {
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
  /** The per-layer sound switches: Sound pulse follows loudness, Sound hue follows bass and treble. */
  soundPulseObject: boolean;
  soundHueObject: boolean;
  soundPulseBackground: boolean;
  soundHueBackground: boolean;
  /** Each layer's own Sound sensitivity, on top of the global one already in the levels. */
  sensitivityObject: number;
  sensitivityBackground: number;
  /** True while fresh audio numbers arrive and the layer's colour is not held. */
  listeningObject: boolean;
  listeningBackground: boolean;
  /** Smoothed loudness, bass and treble, 0 to 1. */
  level: number;
  bass: number;
  treble: number;
}

interface Uniform {
  value: number;
}

/**
 * The colour animation. Its eight uniforms are shared by reference with every shader that reads
 * them, so a frame changes a few numbers and nothing else: no theme change, no allocation.
 * Each layer has its own `strength` multiplier (Breathe and Sound pulse move it), its own rainbow
 * value (how much of the turn of the colour wheel, `hue`, the layer takes) and its own sound hue
 * (the Sound hue shift, which the rainbow overrides). The panel never reads these: only the
 * scenes move. Thumbnails use an instance that never steps, so they keep the base colour.
 */
export class ColourFx {
  readonly strengthObject: Uniform = { value: 1 };
  readonly strengthBackground: Uniform = { value: 1 };
  readonly hueObject: Uniform = { value: 0 };
  readonly hueBackground: Uniform = { value: 0 };
  readonly rainbowObject: Uniform = { value: 0 };
  readonly rainbowBackground: Uniform = { value: 0 };
  /** Sound hue shift of each layer, in turns. */
  readonly soundHueObject: Uniform = { value: 0 };
  readonly soundHueBackground: Uniform = { value: 0 };
  private breatheClockObject = 0;
  private breatheClockBackground = 0;
  private hueClockObject = 0;
  private hueClockBackground = 0;
  private wasSettling = false;

  /** True while a value is still easing towards its target. */
  get settling(): boolean {
    return this.wasSettling;
  }

  /**
   * Whether the colour moves now, so the frame loop must not idle. A sound switch keeps it awake
   * only while fresh audio arrives; when the audio stops the values ease back and it sleeps.
   */
  animating(c: ColourSettings): boolean {
    const object =
      (c.speedObject > 0 && (c.breatheObject || c.rainbowObject)) ||
      (c.listeningObject && (c.soundPulseObject || c.soundHueObject));
    const background =
      (c.speedBackground > 0 && (c.breatheBackground || c.rainbowBackground)) ||
      (c.listeningBackground && (c.soundPulseBackground || c.soundHueBackground));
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
    this.soundHueObject.value = 0;
    this.soundHueBackground.value = 0;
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
    // Sound colour ignores the colour speed slider: it follows the audio, and only while the
    // layer's colour is not held. Without it each value eases back to its base.
    const pulseObject = c.listeningObject && c.soundPulseObject;
    const hueSoundObject = c.listeningObject && c.soundHueObject;
    const pulseBackground = c.listeningBackground && c.soundPulseBackground;
    const hueSoundBackground = c.listeningBackground && c.soundHueBackground;
    const loudObject = pulseObject ? loudness(c.level, c.sensitivityObject) : 1;
    const loudBackground = pulseBackground ? loudness(c.level, c.sensitivityBackground) : 1;
    const shiftObject = hueSoundObject ? hueShift(c.treble, c.bass, c.sensitivityObject) : 0;
    const shiftBackground = hueSoundBackground
      ? hueShift(c.treble, c.bass, c.sensitivityBackground)
      : 0;
    const slewLimit = (HUE_RATE_CAP / 360) * dt;

    let breatheO = c.breatheObject ? breathing(this.breatheClockObject) : 1;
    breatheO *= loudObject;
    let breatheB = c.breatheBackground ? breathing(this.breatheClockBackground) : 1;
    breatheB *= loudBackground;
    const so = this.ease(this.strengthObject, breatheO, follow);
    const sb = this.ease(this.strengthBackground, breatheB, follow);
    // Bass pulls the hue warmer (down the wheel), treble cooler (up it).
    const ho = this.slew(this.soundHueObject, shiftObject, follow, slewLimit);
    const hb = this.slew(this.soundHueBackground, shiftBackground, follow, slewLimit);
    const ro = this.ease(this.rainbowObject, c.rainbowObject ? 1 : 0, follow);
    const rb = this.ease(this.rainbowBackground, c.rainbowBackground ? 1 : 0, follow);
    this.hueObject.value = this.hueClockObject;
    this.hueBackground.value = this.hueClockBackground;
    // A breathing or sound-driven value always trails its target a little; it does not count as
    // settling, because the loop already stays awake for it. Once the sound stops it does count,
    // and the loop sleeps when the value is back at its base.
    this.wasSettling =
      (so && !((c.breatheObject && movingObject) || pulseObject)) ||
      (sb && !((c.breatheBackground && movingBackground) || pulseBackground)) ||
      (ho && !hueSoundObject) ||
      (hb && !hueSoundBackground) ||
      ro ||
      rb;
  }

  /** Like `ease`, but never moves more than `limit` in one step. */
  private slew(u: Uniform, target: number, follow: number, limit: number): boolean {
    const gap = target - u.value;
    if (Math.abs(gap) < SETTLED * 0.05) {
      u.value = target;
      return false;
    }
    u.value += clamp(gap * follow, -limit, limit);
    return Math.abs(target - u.value) >= SETTLED * 0.05;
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
