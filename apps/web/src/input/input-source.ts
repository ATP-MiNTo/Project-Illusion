/**
 * One normalised view of cursor and keyboard. Positions run 0 to 1 from the top-left of the page.
 * Backgrounds read this and never DOM events, so more sources can be added later.
 */
export interface InputSource {
  x: number;
  y: number;
  present: boolean;
  /** Key presses since the frame loop last cleared the count. Key content is never kept. */
  pulses: number;
  clearPulses(): void;
}

/** A source that never reacts. Used for thumbnails. */
export class NullInput implements InputSource {
  x = 0.5;
  y = 0.5;
  present = false;
  pulses = 0;
  clearPulses(): void {
    this.pulses = 0;
  }
}

const MAX_PENDING_PULSES = 8;
const MENU_KEYS = new Set(['Tab', 'Escape', 'Enter', ' ', 'Shift', 'Control', 'Alt', 'Meta']);

/** Cursor and keyboard events of the page. */
export class DomInputSource implements InputSource {
  x = 0.5;
  y = 0.5;
  present = false;
  pulses = 0;

  private readonly onMove = (e: PointerEvent): void => {
    this.x = Math.min(1, Math.max(0, e.clientX / Math.max(1, window.innerWidth)));
    this.y = Math.min(1, Math.max(0, e.clientY / Math.max(1, window.innerHeight)));
    this.present = true;
  };

  private readonly onLeave = (): void => {
    this.present = false;
  };

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || MENU_KEYS.has(e.key)) return;
    const target = e.target;
    if (target instanceof Element && target.closest('[data-menu]')) return;
    if (this.pulses < MAX_PENDING_PULSES) this.pulses += 1;
  };

  attach(): void {
    window.addEventListener('pointermove', this.onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', this.onLeave);
    window.addEventListener('blur', this.onLeave);
    window.addEventListener('keydown', this.onKey);
  }

  clearPulses(): void {
    this.pulses = 0;
  }
}
