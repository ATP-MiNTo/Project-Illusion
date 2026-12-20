import { SEE_THROUGH_CHOICES, setSeeThrough } from './app-client.ts';
import type { AppMode, AppStartup, SeeThrough } from './app-client.ts';
import { el } from './dom.ts';
import { createSlider } from './sliders.ts';

/** The CSS custom property the settings window's surface reads (1 is opaque). */
const ALPHA_PROPERTY = '--settings-alpha';

/** On `<html>` while the slider is dragged, so the surface follows at once (no fade). */
const DRAGGING_CLASS = 'settings-dragging';

/** Below this opacity the text may be harder to read: the slider marks it and a warning shows. */
const READABLE_FROM = 85;

/** The least time between two sends: the app's one-a-second limit, with a margin. */
const SEND_GAP_MS = 1100;

/**
 * The "Window" group of the General page (desktop app, background mode only): the window's
 * opacity (25 to 100%, right end solid). It is kept and sent as see-through (100 minus the
 * opacity), so the app's route and `app.json` are unchanged. A change of mode or of the saved
 * value fades in CSS (`.settings` transitions its colour); while dragging the window follows at
 * once. Dragging only changes the window's look; the value is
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

  const opacityOf = (seeThrough: number): number => 100 - seeThrough;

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

  const warning = el('p', {
    class: 'settings-title-warn opacity-warn',
    text: 'Below 85%, text may be harder to read.',
    attrs: { role: 'status' },
  });
  warning.hidden = true;
  /** Toggles only when the value crosses the mark, so a screen reader hears it once. */
  const showWarning = (v: number): void => {
    const low = v < READABLE_FROM;
    if (warning.hidden === low) warning.hidden = !low;
  };

  const slider = createSlider({
    label: 'Opacity',
    className: 'opacity',
    min: 25,
    max: 100,
    step: 5,
    value: 100,
    mark: READABLE_FROM,
    format: (v) => `${String(v)}%`,
    onInput: (v) => {
      document.documentElement.classList.add(DRAGGING_CLASS);
      slider.setValueText(`${String(v)}%`);
      showWarning(v);
      apply(100 - v);
    },
    onChange: (v) => {
      document.documentElement.classList.remove(DRAGGING_CLASS);
      slider.setValueText(`${String(v)}%`);
      showWarning(v);
      const percent = SEE_THROUGH_CHOICES.find((n) => n === 100 - v);
      if (percent === undefined) return;
      if (percent === saved) {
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
    warning,
  );
  root.hidden = true;

  const showValue = (seeThrough: number): void => {
    slider.setValue(opacityOf(seeThrough));
    slider.setValueText(`${String(opacityOf(seeThrough))}%`);
    showWarning(opacityOf(seeThrough));
  };

  const setMode = (next: AppMode): void => {
    mode = next;
    root.hidden = mode !== 'background';
    apply(pending ?? saved);
  };

  return {
    root,
    show: (startup, next) => {
      saved = startup.seeThrough;
      showValue(pending ?? saved);
      setMode(next);
    },
    setMode,
  };
}
