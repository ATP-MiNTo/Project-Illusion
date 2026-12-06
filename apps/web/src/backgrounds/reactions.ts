import { Vector4 } from 'three';
import type { InputSource } from '../input/input-source.ts';

/** Most key effects one background runs at once. A press while all are busy is dropped. */
export const MAX_INSTANCES = 8;

/** What `place` may read. One object, reused, so nothing is allocated per press. */
export interface ReactionContext {
  /** Time inside the loop, seconds. */
  time: number;
  /** Window size in CSS pixels. */
  width: number;
  height: number;
  /** Key position on the layout, 0 to 1 from the left and from the bottom. */
  keyX: number;
  keyY: number;
}

/** A phase offset driven on the CPU: the sum of the running envelopes moves it each frame. */
export interface PhaseSpec {
  /** The offset wraps here, the pattern's repeat, so it never grows and never visibly snaps. */
  readonly wrap: number;
  /** Offset units per scaled second at envelope 1. */
  readonly rate: number;
  /** Cap on the summed envelopes, so many presses cannot rush faster than this. */
  readonly limit: number;
}

export interface ReactionSpec {
  /** Scaled seconds an instance lives. A function gets the window size in CSS pixels. */
  readonly life: number | ((cssWidth: number, cssHeight: number) => number);
  /** Scaled seconds between two starts. Only for effects that flash. Presses inside it are dropped. */
  readonly gap?: number;
  /** Fills x, y and w of a new instance. z, the age, is set by the stack. */
  readonly place?: (slot: Vector4, ctx: ReactionContext) => void;
  readonly phase?: PhaseSpec;
}

/** Rises quickly, eases back, and is 0 at both ends. t runs 0 to 1 over the life. Peak 1 at 1/3. */
function surge(t: number): number {
  const u = 1 - t;
  return 6.75 * t * u * u;
}

/**
 * The running key effects of one background: a fixed array of instances, aged in scaled time.
 * A press adds an instance and never touches running ones. All memory is allocated once.
 */
export class ReactionStack {
  /** x, y, age in scaled seconds (-1 is free), w a per-instance value. The shader's `uKey`. */
  readonly slots: Vector4[] = [];
  /** Phase offset in 0 to `phase.wrap`. Stays 0 without a `phase` spec. */
  phase = 0;
  life = 1;
  private sinceStart = 0;
  private readonly ctx: ReactionContext = { time: 0, width: 1, height: 1, keyX: 0.5, keyY: 0.5 };

  constructor(private readonly spec: ReactionSpec) {
    for (let i = 0; i < MAX_INSTANCES; i += 1) this.slots.push(new Vector4(0.5, 0.5, -1, 0));
    this.sinceStart = spec.gap ?? 0;
    this.setSize(1, 1);
  }

  setSize(cssWidth: number, cssHeight: number): void {
    this.ctx.width = cssWidth;
    this.ctx.height = cssHeight;
    const life = this.spec.life;
    this.life = typeof life === 'function' ? life(cssWidth, cssHeight) : life;
  }

  /** Ages running instances, then starts one for every pending press while a slot is free. */
  update(dt: number, time: number, input: InputSource): void {
    const slots = this.slots;
    const life = this.life;
    let envelope = 0;
    for (let i = 0; i < MAX_INSTANCES; i += 1) {
      const slot = slots[i];
      if (!slot || slot.z < 0) continue;
      slot.z += dt;
      if (slot.z >= life) slot.z = -1;
      else envelope += surge(slot.z / life);
    }

    const phase = this.spec.phase;
    if (phase) {
      const step = Math.min(envelope, phase.limit) * phase.rate * dt;
      this.phase = (this.phase + step) % phase.wrap;
    }

    const gap = this.spec.gap ?? 0;
    this.sinceStart = Math.min(this.sinceStart + dt, gap);
    const ctx = this.ctx;
    ctx.time = time;
    for (let k = 0; k < input.keyCount; k += 1) {
      if (this.sinceStart < gap) break;
      let free: Vector4 | undefined;
      for (let i = 0; i < MAX_INSTANCES; i += 1) {
        const slot = slots[i];
        if (slot && slot.z < 0) {
          free = slot;
          break;
        }
      }
      if (!free) break;
      ctx.keyX = input.keyX(k);
      ctx.keyY = 1 - input.keyY(k);
      free.set(0.5, 0.5, 0, 0);
      this.spec.place?.(free, ctx);
      this.sinceStart = 0;
    }
  }
}
