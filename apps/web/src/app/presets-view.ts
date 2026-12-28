import {
  LOOKS_MAX,
  LOOK_NAME_MAX,
  activeLookId,
  everyOf,
  lookOf,
  makeLookId,
  uniqueLookName,
} from '@pi/schema';
import type { LookEntry, Settings } from '@pi/schema';
import { saveLooks } from '../persistence/storage.ts';
import type { AppStore } from '../store/state.ts';
import { askConfirm } from './confirm-dialog.ts';
import { el, icon } from './dom.ts';
import {
  applyLook,
  createLookVersion,
  deleteLook,
  listLooks,
  readAppPrefs,
  saveLook,
} from './looks.ts';
import { openSaveDialog } from './preset-dialog.ts';
import { presetSummary } from './preset-summary.ts';
import type { LookThumbSource } from './settings-thumbs.ts';

export interface PresetsContext {
  readonly store: AppStore;
  readonly thumbs: LookThumbSource;
  /** Sets state and saves it: one commit for every field of a look. */
  commit(patch: Partial<Settings>): void;
  appApplied(): void;
  /** Where the dialogs go: inside the menu. */
  readonly host: HTMLElement;
}

export interface PresetsView {
  readonly root: HTMLElement;
  /** Reads the saved looks again (an import or a reset changed them) and redraws. */
  reload(): void;
  /** The page is showing: ask for every tile's image (the ones that are drawn stay as they are). */
  show(): void;
  /** The page is hidden: nothing is asked of the renderer until it shows again. */
  hide(): void;
}

/**
 * The Presets page: the count and "Save as new preset", then a grid of the saved presets, each a
 * tile drawn from its own look, a name, a delete button and a "…" menu (Apply, Rename, Update from
 * current look, Duplicate, Delete). Clicking a tile applies the preset. The card of the preset
 * that equals the current settings shows a check and `aria-current`. Presets are written only by
 * one of these actions (the starters are only shown until then). Text goes in through
 * `textContent` only.
 */
export function createPresetsView(ctx: PresetsContext): PresetsView {
  let entries: LookEntry[] = listLooks();
  const cards = new Map<string, HTMLElement>();
  const applyButtons = new Map<string, HTMLButtonElement>();
  let visible = false;
  let menu: { readonly root: HTMLElement; readonly button: HTMLButtonElement } | null = null;

  const status = el('p', { class: 'note', attrs: { role: 'status' } });
  const say = (text: string): void => {
    status.textContent = text;
  };

  const saveButton = el('button', {
    class: 'btn save-new-btn',
    text: 'Save as new preset',
    attrs: { type: 'button' },
  });
  const count = el('p', { class: 'note' });
  const grid = el('div', { class: 'look-grid', attrs: { role: 'list' } });
  const empty = el('p', {
    class: 'note',
    text: 'No presets. Save one with the button above.',
  });

  const updateSaveState = (): void => {
    const full = entries.length >= LOOKS_MAX;
    saveButton.disabled = full;
    count.textContent = full
      ? `${String(entries.length)} of ${String(LOOKS_MAX)}. Delete one to save another.`
      : `${String(entries.length)} of ${String(LOOKS_MAX)} presets`;
    empty.hidden = entries.length > 0;
  };

  /** Which card is the current look: the first look whose fields equal the settings'. */
  const markActive = (): void => {
    const active = activeLookId(entries, ctx.store.get());
    for (const [id, card] of cards) {
      const on = id === active;
      card.classList.toggle('is-active', on);
      const b = applyButtons.get(id);
      if (b) {
        if (on) b.setAttribute('aria-current', 'true');
        else b.removeAttribute('aria-current');
      }
    }
  };

  const closeMenu = (focusButton: boolean): void => {
    const open = menu;
    if (!open) return;
    menu = null;
    open.root.remove();
    open.button.setAttribute('aria-expanded', 'false');
    if (focusButton) open.button.focus({ preventScroll: true });
  };

  /** Stores `next`; only on success does the page take it. */
  const store = (next: LookEntry[]): boolean => {
    if (!saveLooks(next)) {
      say("Presets couldn't be saved.");
      return false;
    }
    entries = next;
    return true;
  };

  const apply = (entry: LookEntry): void => {
    applyLook(
      {
        ...ctx,
        appFailed: () =>
          say("The screensaver and window opacity of this preset couldn't be changed."),
      },
      entry,
    );
    say(`Applied ${entry.name}.`);
  };

  const rename = (entry: LookEntry, label: HTMLElement): void => {
    const input = el('input', {
      class: 'text-input look-rename',
      attrs: {
        type: 'text',
        maxlength: String(LOOK_NAME_MAX),
        'aria-label': `New name for ${entry.name}`,
        autocomplete: 'off',
      },
    });
    input.value = entry.name;
    let done = false;
    const finish = (commit: boolean): void => {
      if (done) return;
      done = true;
      if (commit) {
        const others = entries.filter((e) => e.id !== entry.id).map((e) => e.name);
        const name = uniqueLookName(input.value, others);
        if (name !== null && name !== entry.name) {
          if (store(entries.map((e) => (e.id === entry.id ? { ...e, name } : e)))) {
            say(`Renamed to ${name}.`);
          }
        }
      }
      render();
      applyButtons.get(entry.id)?.focus({ preventScroll: true });
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    });
    input.addEventListener('blur', () => {
      finish(false);
    });
    label.replaceChildren(input);
    input.focus();
    input.select();
  };

  const duplicate = (entry: LookEntry): void => {
    if (entries.length >= LOOKS_MAX) return;
    const name = uniqueLookName(
      entry.name,
      entries.map((e) => e.name),
    );
    if (name === null) return;
    const copy: LookEntry = {
      id: makeLookId(
        name,
        entries.map((e) => e.id),
      ),
      name,
      look: { ...entry.look },
      ...(entry.every ? { every: entry.every } : {}),
    };
    const at = entries.findIndex((e) => e.id === entry.id);
    const next = [...entries];
    next.splice(at + 1, 0, copy);
    if (store(next)) say(`Duplicated as ${name}.`);
    render();
  };

  const remove = (entry: LookEntry): void => {
    void (async () => {
      const { answer } = await askConfirm({
        title: `Delete "${entry.name}"?`,
        text: ['The current look will stay as-is, and the preset will be permanently removed.'],
        buttons: [{ id: 'delete', label: 'Delete', kind: 'danger' }],
        host: ctx.host,
      });
      if (answer !== 'delete') return;
      // Read again: the other window may have changed the list.
      const fresh = listLooks();
      const out = deleteLook(fresh, entry.id);
      if (out.status === 'missing') entries = fresh;
      if (out.status === 'deleted') {
        entries = out.entries;
        ctx.thumbs.forgetLook(entry.id);
        say(`Deleted ${entry.name}.`);
      } else if (out.status === 'failed') {
        say("Presets couldn't be saved.");
      }
      render();
    })();
  };

  /** The preset keeps its kind: picture only, or every setting. */
  const updateFromCurrent = (entry: LookEntry): void => {
    void (async () => {
      const app = entry.every ? ((await readAppPrefs()) ?? entry.every.app) : undefined;
      const settings = ctx.store.get();
      const next: LookEntry = {
        ...entry,
        look: lookOf(settings),
        ...(entry.every ? { every: everyOf(settings, app) } : {}),
      };
      // Read again: the other window may have changed the list.
      entries = listLooks();
      if (store(entries.map((e) => (e.id === entry.id ? next : e)))) {
        say(`Updated ${entry.name} from the current look.`);
      }
      render();
    })();
  };

  const openMenu = (
    entry: LookEntry,
    button: HTMLButtonElement,
    card: HTMLElement,
    label: HTMLElement,
  ): void => {
    if (menu?.button === button) {
      closeMenu(true);
      return;
    }
    closeMenu(false);
    const isCurrent = activeLookId([entry], ctx.store.get()) !== null;
    const items: { text: string; disabled?: boolean; run: () => void }[] = [
      { text: 'Apply', run: () => apply(entry) },
      { text: 'Rename', run: () => rename(entry, label) },
      {
        text: 'Update from current look',
        // The app's screensaver and opacity are not in the settings, so they may differ.
        disabled: isCurrent && !entry.every?.app,
        run: () => updateFromCurrent(entry),
      },
      { text: 'Duplicate', disabled: entries.length >= LOOKS_MAX, run: () => duplicate(entry) },
      { text: 'Delete', run: () => remove(entry) },
    ];
    const root = el('div', {
      class: 'look-menu',
      attrs: { role: 'menu', 'aria-label': `${entry.name} actions` },
    });
    const buttons: HTMLButtonElement[] = [];
    for (const item of items) {
      const b = el('button', {
        class: 'look-menu-item',
        text: item.text,
        attrs: { type: 'button', role: 'menuitem' },
      });
      b.disabled = item.disabled === true;
      b.addEventListener('click', () => {
        closeMenu(false);
        item.run();
      });
      buttons.push(b);
      root.append(b);
    }
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
        return;
      }
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (step === 0) return;
      e.preventDefault();
      const enabled = buttons.filter((b) => !b.disabled);
      const at = enabled.indexOf(document.activeElement as HTMLButtonElement);
      enabled[(at + step + enabled.length) % enabled.length]?.focus({ preventScroll: true });
    });
    card.append(root);
    button.setAttribute('aria-expanded', 'true');
    menu = { root, button };
    buttons.find((b) => !b.disabled)?.focus({ preventScroll: true });
  };

  const makeCard = (entry: LookEntry): HTMLElement => {
    const canvas = ctx.thumbs.lookCanvas(entry.id);
    canvas.classList.add('tile-image');
    canvas.setAttribute('aria-hidden', 'true');
    const label = el('span', { class: 'look-name', text: entry.name });
    const open = el(
      'button',
      {
        class: 'look-open',
        attrs: { type: 'button', 'aria-label': `Apply ${entry.name}` },
      },
      el('span', { class: 'look-thumb' }, canvas),
      el(
        'span',
        { class: 'look-label' },
        el('span', { class: 'look-check', attrs: { 'aria-hidden': 'true' } }, icon('check', 14)),
        el(
          'span',
          { class: 'look-text' },
          label,
          ...(entry.every ? [el('span', { class: 'look-kind', text: 'Every setting' })] : []),
        ),
      ),
    );
    open.addEventListener('click', () => {
      apply(entry);
    });
    const more = el(
      'button',
      {
        class: 'look-more',
        attrs: {
          type: 'button',
          'aria-label': `More for ${entry.name}`,
          'aria-haspopup': 'menu',
          'aria-expanded': 'false',
        },
      },
      icon('more', 18),
    );
    const del = el(
      'button',
      {
        class: 'look-delete',
        attrs: { type: 'button', 'aria-label': `Delete ${entry.name}`, title: 'Delete' },
      },
      icon('close', 14),
    );
    del.addEventListener('click', () => {
      remove(entry);
    });
    const card = el('div', { class: 'look-card', attrs: { role: 'listitem' } }, open, more, del);
    more.addEventListener('click', () => {
      openMenu(entry, more, card, label);
    });
    cards.set(entry.id, card);
    applyButtons.set(entry.id, open);
    return card;
  };

  const requestAll = (): void => {
    for (const entry of entries) ctx.thumbs.requestLook(entry.id, entry.look);
  };

  /** Rebuilds the grid from `entries` and asks for the tiles (a drawn tile of the same fields stays). */
  const render = (): void => {
    closeMenu(false);
    cards.clear();
    applyButtons.clear();
    grid.replaceChildren(...entries.map(makeCard));
    if (visible) requestAll();
    updateSaveState();
    markActive();
  };

  let opening = false;
  const openSave = async (): Promise<void> => {
    // A second click while the app is being read would open a second dialog.
    if (opening) return;
    opening = true;
    status.textContent = '';
    const app = await readAppPrefs();
    opening = false;
    openSaveDialog({
      host: ctx.host,
      rows: (every) => presetSummary(ctx.store.get(), every, app, entries),
      onSave: (name, every) => {
        const settings = ctx.store.get();
        // Read again: the other window may have changed the list.
        const outcome = saveLook(
          listLooks(),
          name,
          lookOf(settings),
          every ? everyOf(settings, app) : undefined,
        );
        if (outcome.status === 'saved') {
          entries = outcome.entries;
          say(`Saved as ${outcome.entry.name}.`);
        } else if (outcome.status === 'failed') {
          say("Presets couldn't be saved.");
        }
        render();
      },
    });
  };
  saveButton.addEventListener('click', () => {
    void openSave();
  });
  document.addEventListener('pointerdown', (e) => {
    if (menu && e.target instanceof Node && !menu.root.contains(e.target)) {
      closeMenu(false);
    }
  });

  // The settings change from anywhere (a slider, a tray command, another window): the check follows.
  ctx.store.subscribe(createLookVersion(), markActive);

  const root = el(
    'div',
    { class: 'presets-view' },
    el('div', { class: 'row' }, count, saveButton),
    grid,
    empty,
    status,
  );

  render();
  return {
    root,
    reload: () => {
      entries = listLooks();
      for (const id of [...cards.keys()]) ctx.thumbs.forgetLook(id);
      render();
    },
    show: () => {
      visible = true;
      requestAll();
    },
    hide: () => {
      visible = false;
      closeMenu(false);
    },
  };
}
