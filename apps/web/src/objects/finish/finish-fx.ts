import { TUNNEL_LOOP, TUNNEL_SPEED } from '../../backgrounds/rich/tunnel.ts';
import { ScenePalette } from '../../backgrounds/rich/palette.ts';
import type { ColourFx } from '../../viewport/colour-fx.ts';
import type { RenderTheme } from '../../viewport/theme.ts';

/** Seconds of one seamless loop of the finishes at 1x. */
export const FINISH_PERIOD = 240;
/** Seconds from one dissolve of the dust to the next. Six fit a loop. */
export const DUST_CYCLE = 40;
/** When in a cycle the dust leaves the shape, and how long until it is back. */
export const DUST_LEAVES = 26;
export const DUST_AWAY = 10;
/** A time with the shape whole: where a finish starts, and rests with reduced motion. */
const STILL = 6;

/**
 * What the two finishes share: the object's palette, their own clock, the tunnel they mirror and
 * the white dwarf. One per stage, its uniforms shared by reference. Allocation free.
 */
export class FinishFx {
  readonly palette: ScenePalette;
  readonly time = { value: STILL };
  /** Distance flown down Deep tunnel, and 1 while it is the background. */
  readonly scroll = { value: 0 };
  readonly tunnel = { value: 0 };
  /** How much the surface mirrors the black hole (0: not at all), and the black hole's time. */
  readonly hole = { value: 0 };
  readonly holeTime = { value: 0 };
  /** Turns CSS pixels from the window centre into screen units (half the height is 1). */
  readonly screen = { value: 0.002 };
  /** How far the dust is through one dissolve and return, 0 (whole) to 1. */
  readonly phase = { value: 0 };
  private clock = STILL;

  constructor(
    theme: RenderTheme,
    fx: ColourFx,
    /** The white dwarf's face value. */
    readonly star: { value: number },
  ) {
    this.palette = new ScenePalette(theme, fx, 'object');
  }

  /** `dt` is seconds already multiplied by the object's speed. */
  step(dt: number): void {
    this.clock = (this.clock + dt) % FINISH_PERIOD;
    this.apply(this.clock);
  }

  /** Reduced motion shows the good still, whatever the clock was doing. */
  rest(): void {
    this.clock = STILL;
    this.apply(STILL);
  }

  private apply(t: number): void {
    this.time.value = t;
    const into = ((t % DUST_CYCLE) - DUST_LEAVES) / DUST_AWAY;
    this.phase.value = into > 0 && into < 1 ? into : 0;
  }

  /** Before a draw: the colours and the room. `scene` is Deep tunnel's time, `hole` the black hole's. */
  sync(halfHeight: number, scene: number | null, hole: number | null, amount: number): void {
    this.palette.sync();
    this.screen.value = 1 / Math.max(1, halfHeight);
    this.tunnel.value = scene === null ? 0 : 1;
    this.hole.value = hole === null ? 0 : amount;
    if (hole !== null) this.holeTime.value = hole;
    if (scene !== null) this.scroll.value = (scene * TUNNEL_SPEED) % TUNNEL_LOOP;
  }
}
