import type { NoticeType } from '@pi/schema';
import type { PageNotice } from '../notify/notice.ts';
import { el, icon } from './dom.ts';

/** Most notices waiting behind the one on screen. The oldest is dropped first. */
export const MAX_QUEUED = 5;
export const SHOW_MS = 8000;
export const FADE_MS = 400;

export const TYPE_LABELS: Readonly<Record<NoticeType, string>> = {
  'pr.merged': 'PR merged',
  'pr.new': 'PR opened',
  'ticket.moved': 'Ticket moved',
  'ci.failed': 'CI failed',
};

export interface NoticeToast {
  readonly root: HTMLElement;
  /** Always-present visually hidden live region that announces each notice. Append it too. */
  readonly liveRegion: HTMLElement;
  show(notice: PageNotice): void;
  /** Dismisses the notice on screen and the ones waiting. */
  clear(): void;
}

/**
 * One toast element, created once and reused for every notice, one at a time. Each notice shows
 * for 8 s, fades out and gives way to the next. Every text goes in through `textContent`. It runs
 * on timers only, never in the frame loop, and is not modal: nothing takes focus.
 */
export function createNoticeToast(): NoticeToast {
  const label = el('span', { class: 'notice-label' });
  const title = el('span', { class: 'notice-title' });
  const body = el('span', { class: 'notice-body' });
  const text = el('span', { class: 'notice-text' }, title, body);
  const close = el(
    'button',
    { class: 'notice-close', attrs: { type: 'button', 'aria-label': 'Dismiss', title: 'Dismiss' } },
    icon('close'),
  );
  // `data-menu` keeps key presses on the button from counting as keyboard reactions.
  const root = el(
    'div',
    {
      class: 'notice',
      attrs: { 'data-menu': '' },
    },
    label,
    text,
    close,
  );
  root.hidden = true;
  // Announced from a region that is never hidden, so a screen reader sees the text change.
  const liveRegion = el('div', {
    class: 'notice-live',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });

  const queue: PageNotice[] = [];
  let showing = false;
  let hideTimer = 0;
  let fadeTimer = 0;

  const next = (): void => {
    const notice = queue.shift();
    if (notice === undefined) {
      showing = false;
      root.hidden = true;
      liveRegion.textContent = '';
      return;
    }
    showing = true;
    root.dataset.type = notice.type;
    root.dataset.priority = notice.priority;
    const kind = TYPE_LABELS[notice.type];
    label.textContent = `${notice.from} · ${kind}`;
    title.textContent = notice.title;
    body.textContent = notice.body ?? '';
    body.hidden = notice.body === null;
    liveRegion.textContent =
      notice.body === null
        ? `${notice.from}, ${kind}: ${notice.title}`
        : `${notice.from}, ${kind}: ${notice.title}. ${notice.body}`;
    root.title = notice.body === null ? notice.title : `${notice.title}\n${notice.body}`;
    root.classList.remove('is-fading');
    root.hidden = false;
    hideTimer = window.setTimeout(fade, SHOW_MS);
  };

  function fade(): void {
    window.clearTimeout(hideTimer);
    root.classList.add('is-fading');
    fadeTimer = window.setTimeout(next, FADE_MS);
  }

  const dismiss = (): void => {
    if (!showing) return;
    window.clearTimeout(hideTimer);
    window.clearTimeout(fadeTimer);
    next();
  };

  root.addEventListener('click', dismiss);
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || e.key === 'Enter') {
      e.preventDefault();
      dismiss();
    }
  });

  return {
    root,
    liveRegion,
    show(notice) {
      if (queue.length >= MAX_QUEUED) queue.shift();
      queue.push(notice);
      if (!showing) next();
    },
    clear() {
      queue.length = 0;
      dismiss();
    },
  };
}
