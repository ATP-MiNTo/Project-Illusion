import { SEE_THROUGH_CHOICES, setSeeThrough } from './app-client.ts';
import type { AppMode, AppStartup, SeeThrough } from './app-client.ts';
import { el } from './dom.ts';
import { createSlider } from './sliders.ts';

/** The CSS custom property the settings window's surface reads (1 is opaque). */
const ALPHA_PROPERTY = '--settings-alpha';

/** The least time between two sends: the app's one-a-second limit, with a margin. */
const SEND_GAP_MS = 1100;

/**
 * The "Window" group of the General page (desktop app, background mode only): how much of the
 * desktop shows through the settings window. Dragging only changes the window's look; the value is
 * sent at the end of the drag. The app accepts one change a second, so a release that comes sooner
 * waits for one trailing send of the latest value (never more than one timer). While a value waits,
 * a fresh state does not put the older saved value back. If the app refuses a send, the page asks
 * for the state again and puts the saved value back. Outside background mode the group is hidden
 * and the window is opaque.
 */
export function createWindowGroup(refresh: () => Promise<void>): {
  readonly root: HTMLElement;
  /** Shows what the app says, and applies it while in background mode. */
  show(startup: AppStartup, mode: AppMode): void;
  /** The mode changed: shows or hides the group and the effect. */
  setMode(mode: AppMode): void;
} {
  let mode: AppMode = 'window';
  let saved: SeeThrough = 0;
  /** The latest value waiting for the trailing send, if any. */
  let pending: SeeThrough | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastSend = -Infinity;

  const apply = (percent: number): void => {
    const alpha = mode === 'background' ? 1 - percent / 100 : 1;
    document.documentElement.style.setProperty(ALPHA_PROPERTY, String(alpha));
  };

  const clearTimer = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const send = (percent: SeeThrough): void => {
    clearTimer();
    pending = undefined;
    lastSend = performance.now();
    void setSeeThrough(percent).then((ok) => {
      if (ok) {
        saved = percent;
      } else {
        // Refused: the fresh state puts the saved value back.
        void refresh();
      }
    });
  };

  const slider = createSlider({
    label: 'See-through',
    className: 'see-through',
    min: 0,
    max: 75,
    step: 5,
    value: 0,
    format: (v) => `${String(v)}%`,
    onInput: (v) => {
      apply(v);
    },
    onChange: (v) => {
      const percent = SEE_THROUGH_CHOICES.find((n) => n === v);
      if (percent === undefined) return;
      if (v === saved) {
        // Back at the saved value: nothing to send, and any waiting value is dropped.
        if (pending !== undefined) {
          pending = undefined;
          clearTimer();
        }
        return;
      }
      const wait = SEND_GAP_MS - (performance.now() - lastSend);
      if (wait <= 0) {
        send(percent);
        return;
      }
      pending = percent;
      clearTimer();
      timer = setTimeout(() => {
        timer = undefined;
        if (pending !== undefined) send(pending);
      }, wait);
    },
  });

  const root = el(
    'section',
    { class: 'section', attrs: { 'aria-labelledby': 'window-heading' } },
    el(
      'div',
      { class: 'section-head' },
      el('h3', { class: 'section-title', text: 'Window', attrs: { id: 'window-heading' } }),
    ),
    slider.root,
    el('p', {
      class: 'note',
      text: 'Lets the desktop show through this window. Text and controls stay solid.',
    }),
  );
  root.hidden = true;

  const setMode = (next: AppMode): void => {
    mode = next;
    root.hidden = mode !== 'background';
    apply(pending ?? saved);
  };

  return {
    root,
    show: (startup, next) => {
      saved = startup.seeThrough;
      slider.setValue(pending ?? saved);
      setMode(next);
    },
    setMode,
  };
}
