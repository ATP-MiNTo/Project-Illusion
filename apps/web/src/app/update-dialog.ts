import type { AppState, AppStore } from '../store/state.ts';
import type { UpdateEntry, UpdateProgress } from '../update/update-client.ts';
import type { UpdateActions } from '../update/update-controller.ts';
import { el, icon } from './dom.ts';

export interface UpdateDialogContext {
  readonly store: AppStore;
  readonly actions: UpdateActions;
  /** Gets the focus back on close when the element that opened the dialog is gone. */
  readonly fallback: HTMLElement;
}

export interface UpdateDialog {
  /** Opened and closed through the store (`updateDialogOpen`), so any part of the page can ask. */
  readonly root: HTMLDialogElement;
}

/** The notes of every release between two versions, as DOM. */
export function renderEntries(entries: readonly UpdateEntry[]): HTMLElement[] {
  if (entries.length === 0) {
    return [el('p', { class: 'note', text: 'No release notes are available for this update.' })];
  }
  return entries.map((entry) => {
    const heading = el(
      'h3',
      { class: 'update-entry-title' },
      el('span', { text: `v${entry.version}` }),
    );
    if (entry.date) heading.append(el('span', { class: 'update-date', text: entry.date }));
    const section = el('section', { class: 'update-entry' }, heading);
    for (const group of entry.groups) {
      section.append(
        el('h4', { class: 'update-group', text: group.title }),
        el('ul', { class: 'update-items' }, ...group.items.map((item) => el('li', { text: item }))),
      );
    }
    return section;
  });
}

/** What the dialog shows, from the update state. */
type View =
  | 'none'
  | 'available'
  | 'downloading-now'
  | 'downloading-next'
  | 'countdown'
  | 'deferred'
  | 'installing';

function viewOf(s: Readonly<AppState>): View {
  switch (s.updateState) {
    case 'available':
      return 'available';
    case 'ready':
      return s.updateCountdown === null ? 'available' : 'countdown';
    case 'downloading':
      return s.updateMode === 'next' ? 'downloading-next' : 'downloading-now';
    case 'deferred':
      return 'deferred';
    case 'installing':
      return 'installing';
    default:
      return 'none';
  }
}

/** The countdown and the install cannot be closed: nothing may hide them. */
function locked(view: View): boolean {
  return view === 'countdown' || view === 'installing';
}

const MB = 1_000_000;

function megabytes(bytes: number): string {
  return (bytes / MB).toFixed(1);
}

function speedText(bytesPerSecond: number): string {
  if (bytesPerSecond <= 0) return '';
  return bytesPerSecond >= MB
    ? `${megabytes(bytesPerSecond)} MB/s`
    : `${String(Math.round(bytesPerSecond / 1000))} KB/s`;
}

/** Whole percent, or null while the total is not known. */
export function percentOf(progress: UpdateProgress | null): number | null {
  if (!progress?.total) return null;
  return Math.min(100, Math.floor((progress.done / progress.total) * 100));
}

/** The two texts of the bar: "Downloading 42%" and "3.1 / 7.4 MB · 1.2 MB/s". */
function barTexts(s: Readonly<AppState>, view: View): { left: string; right: string } {
  const progress = s.updateProgress;
  const pct = percentOf(progress);
  const verb = view === 'downloading-next' ? 'For next start' : 'Downloading';
  const left = pct === null ? verb : `${verb} ${String(pct)}%`;
  const done = progress?.done ?? 0;
  const amount =
    progress && progress.total !== null
      ? `${megabytes(done)} / ${megabytes(progress.total)} MB`
      : `${megabytes(done)} MB`;
  const speed = speedText(s.updateSpeed);
  return { left, right: speed ? `${amount} · ${speed}` : amount };
}

/**
 * The update modal: a native `<dialog>` opened with `showModal()`, labelled by its heading, and
 * opened and closed through `updateDialogOpen` in the store. It is built once. Text goes in
 * through `textContent`; the notes are rebuilt only when they change and the progress bar only
 * changes its two texts and one custom property. Every view but the countdown and the install
 * closes on Escape and on a click on the backdrop (the padding is on an inner wrapper, so a click
 * on the padding is not a click on the backdrop). The notes are the only part that scrolls.
 */
export function createUpdateDialog(ctx: UpdateDialogContext): UpdateDialog {
  const { store, actions } = ctx;
  const title = el('h2', { class: 'update-title', attrs: { id: 'update-title' } });
  const notes = el('div', {
    class: 'update-notes',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'Release notes' },
  });
  const status = el('p', { class: 'note update-status', attrs: { role: 'status' } });
  const homebaseNote = el('p', {
    class: 'note update-status',
    text: "Quit HomeBase's copy and open Project Illusion on its own to install this update.",
  });
  homebaseNote.hidden = true;
  const later = el('button', { class: 'update-btn', text: 'Later', attrs: { type: 'button' } });
  const defer = el('button', {
    class: 'update-btn',
    text: 'Update on next start',
    attrs: { type: 'button' },
  });
  const primary = el('button', {
    class: 'update-btn update-primary',
    text: 'Update now',
    attrs: { type: 'button' },
  });
  const barFill = el('span', { class: 'update-bar-fill', attrs: { 'aria-hidden': 'true' } });
  const barLeft = el('span', { class: 'update-bar-left' });
  const barRight = el('span', { class: 'update-bar-right' });
  const bar = el(
    'div',
    {
      class: 'update-bar',
      attrs: {
        role: 'progressbar',
        'aria-label': 'Download progress',
        'aria-valuemin': '0',
        'aria-valuemax': '100',
      },
    },
    barFill,
    barLeft,
    barRight,
  );
  // The countdown button reads "Installing and restarting in N…" and turns into "Cancel update (N)"
  // on hover and focus; CSS swaps the two spans, so only the number changes here.
  const waitText = el('span', { class: 'update-cd-wait' });
  const cancelText = el('span', { class: 'update-cd-cancel' });
  const countdown = el(
    'button',
    { class: 'update-btn update-countdown', attrs: { type: 'button' } },
    waitText,
    cancelText,
  );
  const actionsRow = el('div', { class: 'update-actions' }, later, defer, primary, bar, countdown);
  const body = el('div', { class: 'update-body' }, title, notes, status, homebaseNote, actionsRow);
  const root = el(
    'dialog',
    {
      class: 'update-dialog',
      // `data-menu` keeps key presses here from counting as keyboard reactions.
      attrs: { 'aria-labelledby': 'update-title', 'data-menu': '' },
    },
    body,
  );

  let trigger: HTMLElement | null = null;
  let current: View = 'none';

  const firstShown = (): HTMLElement => {
    for (const button of [primary, later, defer]) {
      if (!button.hidden && !button.disabled) return button;
    }
    return notes;
  };
  /** Puts the focus on the first useful control of the view. */
  const focusFirst = (): void => {
    (current === 'countdown' ? countdown : firstShown()).focus({ preventScroll: true });
  };

  later.addEventListener('click', () => {
    root.close();
  });
  defer.addEventListener('click', () => {
    actions.defer();
    root.close();
  });
  primary.addEventListener('click', () => {
    const s = store.get();
    if (s.updateState === 'available') actions.download();
    else if (s.updateState === 'ready') actions.startCountdown();
    else if (s.updateState === 'deferred') actions.install();
  });
  countdown.addEventListener('click', () => {
    actions.cancelCountdown();
  });
  // Backdrop: a click whose target is the dialog itself (the content sits in the inner wrapper).
  root.addEventListener('click', (e) => {
    if (e.target === root && !locked(current)) root.close();
  });
  // Escape closes the dialog and nothing behind it (the panel would close too), except while the
  // countdown or the install runs.
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    if (locked(current)) e.preventDefault();
  });
  root.addEventListener('cancel', (e) => {
    if (locked(current)) e.preventDefault();
  });
  root.addEventListener('close', () => {
    store.set({ updateDialogOpen: false });
    const target = trigger && !trigger.hidden && trigger.isConnected ? trigger : ctx.fallback;
    trigger = null;
    target.focus({ preventScroll: true });
  });

  store.subscribe(
    (s) => s.updateLatest,
    (latest) => {
      title.textContent = latest === null ? 'Update' : `Update to v${latest}`;
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.updateEntries,
    (entries) => {
      notes.replaceChildren(...renderEntries(entries));
      notes.scrollTop = 0;
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.updateCountdown,
    (n) => {
      const text = String(n ?? 0);
      waitText.textContent = `Installing and restarting in ${text}…`;
      cancelText.textContent = `Cancel update (${text})`;
    },
    { immediate: true },
  );
  // The progress bar: two texts and one custom property, only when they change.
  store.subscribe(
    (s) => {
      const view = viewOf(s);
      if (view !== 'downloading-now' && view !== 'downloading-next') return '';
      const { left, right } = barTexts(s, view);
      return `${left}|${right}|${String(percentOf(s.updateProgress))}`;
    },
    () => {
      const s = store.get();
      const view = viewOf(s);
      if (view !== 'downloading-now' && view !== 'downloading-next') return;
      const { left, right } = barTexts(s, view);
      const pct = percentOf(s.updateProgress);
      barLeft.textContent = left;
      barRight.textContent = right;
      bar.style.setProperty('--p', `${String(pct ?? 0)}%`);
      if (pct === null) {
        bar.removeAttribute('aria-valuenow');
        bar.classList.add('is-indeterminate');
      } else {
        bar.setAttribute('aria-valuenow', String(pct));
        bar.classList.remove('is-indeterminate');
      }
      bar.setAttribute('aria-valuetext', left);
    },
    { immediate: true },
  );
  // The view: which controls show and what they say. Not rebuilt per poll.
  store.subscribe(
    (s) =>
      `${viewOf(s)}|${String(s.updateInstallable)}|${String(s.updateManaged)}|${s.updateMessage}`,
    () => {
      const s = store.get();
      const view = viewOf(s);
      current = view;
      const installable = s.updateInstallable;
      const offer = view === 'available';
      later.hidden = !(
        offer ||
        view === 'downloading-now' ||
        view === 'downloading-next' ||
        view === 'deferred'
      );
      later.textContent = view === 'downloading-now' ? 'Hide' : offer ? 'Later' : 'Close';
      defer.hidden = !(offer && installable) || s.updateManaged;
      primary.hidden = !((offer && installable) || view === 'deferred' || view === 'installing');
      primary.disabled = view === 'installing';
      primary.textContent =
        view === 'installing'
          ? 'Installing…'
          : view === 'deferred'
            ? 'Restart and update now'
            : 'Update now';
      bar.hidden = !(view === 'downloading-now' || view === 'downloading-next');
      countdown.hidden = view !== 'countdown';
      // Started by HomeBase: the app never installs or restarts itself, so there is nothing to press.
      homebaseNote.hidden = !(offer && !installable);
      status.textContent =
        view === 'installing'
          ? s.updateManaged
            ? 'HomeBase restarts the app to install the update.'
            : 'Installing. The app restarts when it is done.'
          : view === 'deferred' && s.updateMessage === ''
            ? s.updateManaged
              ? 'Downloaded. Choose Restart and update now when you are ready.'
              : 'Downloaded. It installs the next time the app starts.'
            : view === 'available' || view === 'deferred'
              ? s.updateMessage
              : '';
      if (!root.open) return;
      // Nothing left to decide (a later check found nothing): close.
      if (view === 'none') {
        root.close();
        return;
      }
      // A control that went away took the focus with it.
      const active = document.activeElement;
      if (
        !(active instanceof HTMLElement) ||
        !root.contains(active) ||
        active.getClientRects().length === 0
      ) {
        focusFirst();
      }
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.updateDialogOpen,
    (open) => {
      if (!open) {
        if (root.open) root.close();
        return;
      }
      if (root.open) return;
      if (current === 'none') {
        // Nothing to show: the request is dropped.
        store.set({ updateDialogOpen: false });
        return;
      }
      const active = document.activeElement;
      trigger = active instanceof HTMLElement && active !== document.body ? active : null;
      root.showModal();
      focusFirst();
    },
  );

  return { root };
}

export interface WhatsNewDialogContext {
  readonly store: AppStore;
  /** The installed version, as `x.y.z`. */
  readonly version: string;
  /** The dialog was shown and closed. */
  seen(): void;
}

/**
 * The "Updated to vX" modal, shown once after an update installed itself: the merged notes and one
 * "Close". Opens when the store holds the notes; Close, Escape and a click on the backdrop close
 * it, and then the app is told the notes were seen.
 */
export function createWhatsNewDialog(ctx: WhatsNewDialogContext): UpdateDialog {
  const { store } = ctx;
  const title = el(
    'h2',
    { class: 'update-title update-title-ok', attrs: { id: 'whats-new-title' } },
    icon('check', 18),
    el('span', { text: `Updated to v${ctx.version}` }),
  );
  const notes = el('div', {
    class: 'update-notes',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'What is new' },
  });
  const close = el('button', {
    class: 'update-btn update-primary',
    text: 'Close',
    attrs: { type: 'button' },
  });
  const root = el(
    'dialog',
    {
      class: 'update-dialog',
      attrs: { 'aria-labelledby': 'whats-new-title', 'data-menu': '' },
    },
    el(
      'div',
      { class: 'update-body' },
      title,
      notes,
      el('div', { class: 'update-actions' }, close),
    ),
  );
  close.addEventListener('click', () => {
    root.close();
  });
  root.addEventListener('click', (e) => {
    if (e.target === root) root.close();
  });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') e.stopPropagation();
  });
  root.addEventListener('close', () => {
    ctx.seen();
  });
  store.subscribe(
    (s) => s.updateWhatsNew,
    (whatsNew) => {
      if (!whatsNew) {
        if (root.open) root.close();
        return;
      }
      notes.replaceChildren(...renderEntries(whatsNew.entries));
      notes.scrollTop = 0;
      if (!root.open) {
        root.showModal();
        close.focus({ preventScroll: true });
      }
    },
  );
  return { root };
}
