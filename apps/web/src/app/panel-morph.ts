// The menu card grows and shrinks between Home and Customise. The panel takes its new size at once
// and a clip-path reveals it, so the content is laid out once. While shrinking, the box stays big
// and the right padding takes up the extra width, so Home does not move when the box lets go.

import { PANEL_EASING, PANEL_TRANSITION_MS } from '../viewport/placement.ts';
import { el } from './dom.ts';

/** The corner radius of the open panel, as in styles.css. */
const RADIUS = 16;

interface Size {
  readonly width: number;
  readonly height: number;
}

export interface PanelMorph {
  /** The size of the card as it looks now. Read it before the view changes. */
  shown(): Size;
  /** Animates from `from` to the size the panel has now. Call it after the view changed. */
  play(from: Size): void;
  /** The panel is closing: stop, but keep the box until the closing transition is over. */
  stop(): void;
  /** Back to the rest state at once. */
  release(): void;
  /** The right edge the panel has at rest, whatever is animating. */
  restingRight(): number;
}

export function createPanelMorph(panel: HTMLElement): PanelMorph {
  // The clip cuts the panel's border off the moving edges, so this draws it there.
  const edge = el('div', { class: 'panel-edge', attrs: { 'aria-hidden': 'true' } });
  edge.hidden = true;
  panel.append(edge);

  let running: { clip: Animation; edge: Animation; from: Size; to: Size } | null = null;
  /** How much wider than at rest the box is held. */
  let extra = 0;
  let timer = 0;

  const cancel = (): void => {
    window.clearTimeout(timer);
    if (!running) return;
    running.clip.cancel();
    running.edge.cancel();
    running = null;
    edge.hidden = true;
  };
  const release = (): void => {
    cancel();
    extra = 0;
    panel.style.width = panel.style.height = panel.style.paddingRight = '';
  };
  // Before anything reads the panel's edge for the new window size.
  window.addEventListener('resize', release, { capture: true });

  return {
    release,
    shown() {
      if (!running) return panel.getBoundingClientRect();
      const { from, to, clip } = running;
      const k = clip.effect?.getComputedTiming().progress ?? 1;
      return {
        width: from.width + (to.width - from.width) * k,
        height: from.height + (to.height - from.height) * k,
      };
    },
    play(from) {
      release();
      const to = panel.getBoundingClientRect();
      if (from.width === to.width && from.height === to.height) return;
      const width = Math.max(from.width, to.width);
      const height = Math.max(from.height, to.height);
      if (width > to.width || height > to.height) {
        extra = width - to.width;
        const padding = parseFloat(getComputedStyle(panel).paddingRight);
        panel.style.width = `${String(width)}px`;
        panel.style.height = `${String(height)}px`;
        panel.style.paddingRight = `${String(padding + extra)}px`;
      }
      const inset = (s: Size): string =>
        `inset(0px ${String(width - s.width)}px ${String(height - s.height)}px 0px round ${String(RADIUS)}px)`;
      const box = (s: Size): Keyframe => ({
        width: `${String(s.width)}px`,
        height: `${String(s.height)}px`,
      });
      const timing: KeyframeAnimationOptions = {
        duration: PANEL_TRANSITION_MS,
        easing: `cubic-bezier(${PANEL_EASING.join(',')})`,
        // Held until the rest state is back, so no frame shows the whole held box.
        fill: 'forwards',
      };
      edge.hidden = false;
      running = {
        clip: panel.animate([{ clipPath: inset(from) }, { clipPath: inset(to) }], timing),
        edge: edge.animate([box(from), box(to)], timing),
        from: { width: from.width, height: from.height },
        to: { width: to.width, height: to.height },
      };
      running.clip.onfinish = release;
    },
    stop() {
      if (!running) return;
      // Chrome starts no closing transition from a cancelled animation, so what shows now is first
      // made the style the transition starts from.
      const clip = getComputedStyle(panel).clipPath;
      cancel();
      panel.style.transition = 'none';
      panel.style.clipPath = clip;
      void getComputedStyle(panel).clipPath;
      panel.style.transition = panel.style.clipPath = '';
      timer = window.setTimeout(release, PANEL_TRANSITION_MS);
    },
    restingRight() {
      return panel.getBoundingClientRect().right - extra;
    },
  };
}
