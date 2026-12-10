import type { MediaController } from '../media/media-controller.ts';
import type { AppStore } from '../store/state.ts';
import { el, icon, setIcon } from './dom.ts';
import type { IconName } from './dom.ts';

export interface MusicBubble {
  readonly root: HTMLElement;
  /** True while the bubble is on screen (media active and the setting on). */
  isVisible(): boolean;
  /**
   * Left edge of the area the panel leaves free, in pixels (0 when the panel is closed). Sets one
   * CSS variable; `slide` lets the bubble glide with the panel instead of jumping.
   */
  setFreeLeft(px: number, slide: boolean): void;
}

function bubbleButton(label: string, name: IconName, className: string): HTMLButtonElement {
  const b = el('button', {
    class: `bubble-btn ${className}`,
    attrs: { type: 'button', 'aria-label': label, title: label },
  });
  b.append(icon(name));
  return b;
}

/**
 * The music bubble: the song title and three buttons. It is driven by store changes only, so it
 * costs nothing per frame. Every text goes in through `textContent`.
 */
export function createMusicBubble(store: AppStore, controller: MediaController): MusicBubble {
  const title = el('span', { class: 'bubble-title' });
  const artist = el('span', { class: 'bubble-artist' });
  const text = el('span', { class: 'bubble-text' }, title, artist);
  const previous = bubbleButton('Previous', 'skip-back', 'bubble-skip');
  const play = bubbleButton('Pause', 'pause', 'bubble-play');
  const next = bubbleButton('Next', 'skip-forward', 'bubble-skip');
  // `data-menu` keeps key presses on these buttons from counting as keyboard reactions.
  const root = el(
    'div',
    {
      class: 'bubble',
      attrs: {
        role: 'group',
        'aria-label': 'Music',
        'data-menu': '',
        'data-position': 'bottomRight',
      },
    },
    text,
    previous,
    play,
    next,
  );
  root.hidden = true;

  previous.addEventListener('click', () => {
    controller.previous();
  });
  play.addEventListener('click', () => {
    controller.toggle();
  });
  next.addEventListener('click', () => {
    controller.next();
  });

  const visible = (): boolean => {
    const s = store.get();
    return s.showBubble && s.mediaAvailable && s.mediaActive;
  };
  store.subscribe(
    (s) => s.showBubble && s.mediaAvailable && s.mediaActive,
    (on) => {
      root.hidden = !on;
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.bubblePosition,
    (position) => {
      root.dataset.position = position;
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.mediaTitle,
    (t) => {
      title.textContent = t ?? '';
      text.hidden = t === null;
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => (s.mediaTitle === null ? null : s.mediaArtist),
    (a) => {
      artist.textContent = a === null ? '' : `– ${a}`;
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => `${s.mediaTitle ?? ''}\u0000${s.mediaArtist ?? ''}`,
    () => {
      const s = store.get();
      const full =
        s.mediaTitle === null ? '' : `${s.mediaTitle}${s.mediaArtist ? ` – ${s.mediaArtist}` : ''}`;
      if (full === '') text.removeAttribute('title');
      else text.title = full;
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.mediaPlaying,
    (playing) => {
      const label = playing ? 'Pause' : 'Play';
      play.setAttribute('aria-label', label);
      play.title = label;
      setIcon(play, playing ? 'pause' : 'play');
    },
    { immediate: true },
  );

  let lastFreeLeft = 0;
  const setFreeLeft = (px: number, slide: boolean): void => {
    const next = Math.round(px);
    root.classList.toggle('is-sliding', slide);
    if (next === lastFreeLeft) return;
    lastFreeLeft = next;
    root.style.setProperty('--free-left', `${next}px`);
  };

  return { root, isVisible: visible, setFreeLeft };
}
