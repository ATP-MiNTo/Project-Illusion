import type { AppStore } from '../store/state.ts';

export const AUTO_HIDE_MS = 3000;

/**
 * With auto-hide on and the panel closed, the menu button fades after 3 s without movement and
 * returns on movement or focus. One timer, re-armed from the last activity time.
 */
export class AutoHide {
  private lastActivity = performance.now();
  private timer = 0;
  private hidden = false;

  constructor(
    private readonly store: AppStore,
    private readonly button: HTMLElement,
  ) {}

  start(): void {
    const wake = (): void => {
      this.lastActivity = performance.now();
      if (this.hidden) this.show();
      if (this.timer === 0) this.arm();
    };
    window.addEventListener('pointermove', wake, { passive: true });
    window.addEventListener('keydown', wake);
    this.button.addEventListener('focus', wake);
    const refresh = (): void => {
      this.lastActivity = performance.now();
      this.arm();
    };
    this.store.subscribe((s) => s.autoHide, refresh);
    this.store.subscribe((s) => s.panelOpen, refresh);
    this.arm();
  }

  private arm(): void {
    window.clearTimeout(this.timer);
    this.timer = 0;
    const s = this.store.get();
    if (!s.autoHide || s.panelOpen) {
      if (this.hidden) this.show();
      return;
    }
    const wait = Math.max(0, AUTO_HIDE_MS - (performance.now() - this.lastActivity));
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      const now = this.store.get();
      const idle = performance.now() - this.lastActivity;
      if (now.autoHide && !now.panelOpen && idle >= AUTO_HIDE_MS - 5) {
        if (!this.button.matches(':focus-visible')) this.hide();
      } else {
        this.arm();
      }
    }, wait);
  }

  private hide(): void {
    this.hidden = true;
    this.button.classList.add('is-faded');
  }

  private show(): void {
    this.hidden = false;
    this.button.classList.remove('is-faded');
  }
}
