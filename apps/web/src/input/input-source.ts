import { KEY_LAYOUT } from './key-layout.ts';

/** Most key presses that wait for the next frame. Later ones are dropped. */
export const MAX_PENDING_KEYS = 8;

/**
 * One normalised view of cursor and keyboard. Positions run 0 to 1 from the top-left of the page.
 * Backgrounds read this and never DOM events, so more sources can be added later.
 */
export interface InputSource {
  x: number;
  y: number;
  present: boolean;
  /** Key presses waiting since the frame loop last cleared them, at most `MAX_PENDING_KEYS`. */
  readonly keyCount: number;
  /** Horizontal position of pending press `i`, 0 to 1 from the left. Only a layout position. */
  keyX(i: number): number;
  /** Vertical position of pending press `i`, 0 to 1 from the top. Only a layout position. */
  keyY(i: number): number;
  clearKeys(): void;
  /**
   * A sound beat: queues a reaction at (x, y) like a key press would, without any key. Dropped
   * unless sound beats are on.
   */
  pushBeat(x: number, y: number): void;
  /**
   * A notice reaction: queues a reaction at (x, y) like a key press would. Not gated by any
   * setting; the caller decides whether notices react.
   */
  pushNotice(x: number, y: number): void;
}

/** A source that never reacts. Used for thumbnails. */
export class NullInput implements InputSource {
  x = 0.5;
  y = 0.5;
  present = false;
  readonly keyCount = 0;
  keyX(): number {
    return 0.5;
  }
  keyY(): number {
    return 0.5;
  }
  clearKeys(): void {
    // Nothing is ever pending.
  }
  pushBeat(): void {
    // Thumbnails never react.
  }
  pushNotice(): void {
    // Thumbnails never react.
  }
}

const MENU_KEYS = new Set(['Tab', 'Escape', 'Enter', 'Shift', 'Control', 'Alt', 'Meta']);

/** Cursor and keyboard events of the page. */
export class DomInputSource implements InputSource {
  x = 0.5;
  y = 0.5;
  present = false;
  private cursorOn = true;
  private keyboardOn = true;
  private beatsOn = false;
  private count = 0;
  private readonly keys = new Float32Array(MAX_PENDING_KEYS * 2);

  get keyCount(): number {
    return this.count;
  }

  keyX(i: number): number {
    return this.keys[i * 2] ?? 0.5;
  }

  keyY(i: number): number {
    return this.keys[i * 2 + 1] ?? 0.5;
  }

  clearKeys(): void {
    this.count = 0;
  }

  /** Off: the cursor is never present, so cursor effects ease out as if it had left. */
  setCursorEnabled(on: boolean): void {
    this.cursorOn = on;
    if (!on) this.present = false;
  }

  /** Off: presses are not queued, and the ones waiting are dropped. */
  setKeyboardEnabled(on: boolean): void {
    this.keyboardOn = on;
    if (!on) this.count = 0;
  }

  /** Sound beats are queued only while the Sound frequency setting is on. */
  setBeatsEnabled(on: boolean): void {
    this.beatsOn = on;
  }

  pushBeat(x: number, y: number): void {
    if (!this.beatsOn) return;
    this.pushNotice(x, y);
  }

  pushNotice(x: number, y: number): void {
    if (this.count >= MAX_PENDING_KEYS) return;
    this.keys[this.count * 2] = x;
    this.keys[this.count * 2 + 1] = y;
    this.count += 1;
  }

  private readonly onMove = (e: PointerEvent): void => {
    if (!this.cursorOn) return;
    this.x = Math.min(1, Math.max(0, e.clientX / Math.max(1, window.innerWidth)));
    this.y = Math.min(1, Math.max(0, e.clientY / Math.max(1, window.innerHeight)));
    this.present = true;
  };

  private readonly onLeave = (): void => {
    this.present = false;
  };

  /** Keyboard reactions need window focus, so presses still waiting are dropped on blur. */
  private readonly onBlur = (): void => {
    this.present = false;
    this.count = 0;
  };

  private readonly onKey = (e: KeyboardEvent): void => {
    if (!this.keyboardOn || e.repeat || e.ctrlKey || e.metaKey || e.altKey || MENU_KEYS.has(e.key))
      return;
    const target = e.target;
    if (target instanceof Element && target.closest('[data-menu]')) return;
    if (this.count >= MAX_PENDING_KEYS) return;
    // Only the position on the layout is kept. Keys that are not on it get a random point.
    const at = KEY_LAYOUT.get(e.code);
    this.keys[this.count * 2] = at ? at.x : 0.1 + Math.random() * 0.8;
    this.keys[this.count * 2 + 1] = at ? at.y : 0.1 + Math.random() * 0.8;
    this.count += 1;
  };

  attach(): void {
    window.addEventListener('pointermove', this.onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', this.onLeave);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('keydown', this.onKey);
  }
}
