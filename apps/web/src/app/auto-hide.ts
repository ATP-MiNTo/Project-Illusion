import type { AppState, AppStore } from '../store/state.ts';

export const AUTO_HIDE_MS = 3000;

/**
 * An element that fades after 3 s without pointer movement or a key press, and returns on
 * movement, a key press or focus inside it. `isOn` says when fading applies. One timer,
 * re-armed from the last activity time. Used for the menu button and the music bubble.
 */
export class AutoHide {
  private lastActivity = performance.now();
  private timer = 0;
  private hidden = false;

  constructor(
    private readonly store: AppStore,
    private readonly element: HTMLElement,
    private readonly isOn: (state: Readonly<AppState>) => boolean,
  ) {}

  start(): void {
    const wake = (): void => {
      this.lastActivity = performance.now();
      if (this.hidden) this.show();
      if (this.timer === 0) this.arm();
    };
    window.addEventListener('pointermove', wake, { passive: true });
    window.addEventListener('keydown', wake);
    this.element.addEventListener('focusin', wake);
    // Any change of the on-state restarts the idle time.
    this.store.subscribe(this.isOn, () => {
      this.nudge();
    });
    this.arm();
  }

  /** Counts as activity: shows the element and restarts the idle time. */
  nudge(): void {
    this.lastActivity = performance.now();
    if (this.hidden) this.show();
    this.arm();
  }

  private arm(): void {
    window.clearTimeout(this.timer);
    this.timer = 0;
    if (!this.isOn(this.store.get())) {
      if (this.hidden) this.show();
      return;
    }
    const wait = Math.max(0, AUTO_HIDE_MS - (performance.now() - this.lastActivity));
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      const idle = performance.now() - this.lastActivity;
      if (this.isOn(this.store.get()) && idle >= AUTO_HIDE_MS - 5) {
        if (!this.hasKeyboardFocus()) this.hide();
      } else {
        this.arm();
      }
    }, wait);
  }

  private hasKeyboardFocus(): boolean {
    return (
      this.element.matches(':focus-visible') ||
      this.element.querySelector(':focus-visible') !== null
    );
  }

  private hide(): void {
    this.hidden = true;
    this.element.classList.add('is-faded');
  }

  private show(): void {
    this.hidden = false;
    this.element.classList.remove('is-faded');
  }
}
