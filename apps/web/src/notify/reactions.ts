import type { NoticeType } from '@pi/schema';
import type { InputSource } from '../input/input-source.ts';

export interface Press {
  readonly x: number;
  readonly y: number;
  /** Milliseconds after the notice. */
  readonly at: number;
}

/** Least time between two presses, so they stay under 3 flashes a second. */
export const MIN_GAP_MS = 550;

/** Where and when each kind of notice presses the background's key reaction. */
export const REACTION_PLANS: Readonly<Record<NoticeType, readonly Press[]>> = {
  'pr.merged': [
    { x: 0.35, y: 0.5, at: 0 },
    { x: 0.5, y: 0.5, at: 550 },
    { x: 0.65, y: 0.5, at: 1100 },
  ],
  'pr.new': [{ x: 0.5, y: 0.5, at: 0 }],
  'ticket.moved': [{ x: 0.7, y: 0.4, at: 0 }],
  'ci.failed': [
    { x: 0.5, y: 0.5, at: 0 },
    { x: 0.5, y: 0.5, at: 550 },
  ],
};

/**
 * Plays a notice as key presses at fixed points. One sequence at a time: a new notice cancels the
 * presses the last one had left. No two presses are closer than `MIN_GAP_MS`, across notices too:
 * a sequence that starts too soon after the last press waits. Timers only, so nothing runs in the
 * frame loop, and each press wakes the loop so it is not dropped while the scene is idle.
 */
export class NoticeReactions {
  private readonly timers: number[] = [];
  private lastPress = -Infinity;

  constructor(
    private readonly input: InputSource,
    private readonly wake: () => void,
  ) {}

  play(type: NoticeType): void {
    this.cancel();
    const delay = Math.max(0, this.lastPress + MIN_GAP_MS - performance.now());
    for (const press of REACTION_PLANS[type]) {
      const at = press.at + delay;
      if (at <= 0) this.press(press);
      else this.timers.push(window.setTimeout(() => this.press(press), at));
    }
  }

  /** Fired timer ids stay in the list; clearing one that has already run does nothing. */
  cancel(): void {
    for (const id of this.timers) window.clearTimeout(id);
    this.timers.length = 0;
  }

  private press(p: Press): void {
    this.lastPress = performance.now();
    this.input.pushNotice(p.x, p.y);
    this.wake();
  }
}
