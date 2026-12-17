import type { AppStore } from '../store/state.ts';
import type { UpdateEntry } from '../update/update-client.ts';
import { el } from './dom.ts';

export interface UpdateDialogContext {
  readonly store: AppStore;
  /** The installed version, as `x.y.z`. */
  readonly version: string;
  /** "Update and restart". */
  install(): void;
  /** "Skip this version": remembers the offered version and hides the button. */
  skip(): void;
}

export interface UpdateDialog {
  readonly root: HTMLDialogElement;
  /** Opens it as a modal. `trigger` gets the focus back on close, or `fallback` when it is gone. */
  open(trigger: HTMLElement, fallback: HTMLElement): void;
}

/** The notes of every release between the installed one and the offered one, as DOM. */
function renderEntries(entries: readonly UpdateEntry[]): HTMLElement[] {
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

/**
 * The update modal: a native `<dialog>` opened with `showModal()`, labelled by its heading.
 * Escape closes it, except while an install runs. Every text goes in through `textContent`. It
 * is built once; the notes are rebuilt only when they change. Timers: none.
 */
export function createUpdateDialog(ctx: UpdateDialogContext): UpdateDialog {
  const { store } = ctx;
  const title = el('h2', { class: 'update-title', attrs: { id: 'update-title' } });
  const sub = el('p', { class: 'update-sub', text: `You have v${ctx.version}.` });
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
  const later = el('button', {
    class: 'update-btn',
    text: 'Later',
    attrs: { type: 'button' },
  });
  const skip = el('button', {
    class: 'update-btn',
    text: 'Skip this version',
    attrs: { type: 'button' },
  });
  const primary = el('button', {
    class: 'update-btn update-primary',
    text: 'Update and restart',
    attrs: { type: 'button' },
  });
  const root = el(
    'dialog',
    {
      class: 'update-dialog',
      // `data-menu` keeps key presses here from counting as keyboard reactions.
      attrs: { 'aria-labelledby': 'update-title', 'data-menu': '' },
    },
    title,
    sub,
    notes,
    status,
    homebaseNote,
    el('div', { class: 'update-actions' }, later, skip, primary),
  );

  let trigger: HTMLElement | null = null;
  let fallback: HTMLElement | null = null;

  later.addEventListener('click', () => {
    root.close();
  });
  skip.addEventListener('click', () => {
    ctx.skip();
    root.close();
  });
  primary.addEventListener('click', () => {
    ctx.install();
  });
  // Escape closes the dialog and nothing behind it (the panel would close too).
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') e.stopPropagation();
  });
  root.addEventListener('cancel', (e) => {
    if (store.get().updateState === 'installing') e.preventDefault();
  });
  root.addEventListener('close', () => {
    const target = trigger && !trigger.hidden ? trigger : fallback;
    trigger = null;
    fallback = null;
    target?.focus({ preventScroll: true });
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
    (s) => s.updateInstallable,
    (installable) => {
      // Started by HomeBase: the app never installs or restarts itself, so there is nothing to press.
      primary.hidden = !installable;
      homebaseNote.hidden = installable;
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => `${s.updateState}|${s.updateMessage}`,
    () => {
      const s = store.get();
      const installing = s.updateState === 'installing';
      for (const button of [later, skip, primary]) button.disabled = installing;
      primary.textContent = installing ? 'Installing…' : 'Update and restart';
      status.textContent = installing
        ? 'Downloading and installing. The app restarts when it is done.'
        : s.updateMessage;
      // The offer went away (a later check found nothing): nothing left to decide.
      if (root.open && !installing && s.updateState !== 'available') root.close();
    },
    { immediate: true },
  );

  return {
    root,
    open: (from, back) => {
      if (root.open) return;
      trigger = from;
      fallback = back;
      root.showModal();
      (primary.hidden ? later : primary).focus({ preventScroll: true });
    },
  };
}
