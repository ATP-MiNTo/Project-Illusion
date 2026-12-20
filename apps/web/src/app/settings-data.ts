import {
  DEFAULT_SETTINGS,
  IMPORT_MAX_BYTES,
  buildSettingsExport,
  parseSettingsImport,
} from '@pi/schema';
import type { ImportFailure, Settings } from '@pi/schema';
import {
  clearAllStoredData,
  loadLooks,
  loadSettings,
  removeLooks,
  replaceSettings,
  resetSettings,
  saveLooks,
} from '../persistence/storage.ts';
import type { AppStore } from '../store/state.ts';
import { deleteAppData, setAutostart, setStartHidden, setStartIn } from './app-client.ts';
import type { AppStartup, StartIn } from './app-client.ts';
import { askConfirm } from './confirm-dialog.ts';
import { el } from './dom.ts';
import { createSegmented } from './segmented.ts';

/** The file name the page asks for; the app saves it in Downloads (adding a number if taken). */
const EXPORT_NAME = 'illusion-settings.json';

const IMPORT_MESSAGES: Readonly<Record<ImportFailure, string>> = {
  'not-illusion': "This isn't a Project Illusion settings file.",
  'newer-version': 'This file is from a newer version of Project Illusion.',
  'invalid-values': "Some values in this file aren't valid.",
  'too-large': "This isn't a Project Illusion settings file (it is too big).",
};

function section(title: string, headingId: string, ...children: Node[]): HTMLElement {
  return el(
    'section',
    { class: 'section', attrs: { 'aria-labelledby': headingId } },
    el(
      'div',
      { class: 'section-head' },
      el('h3', { class: 'section-title', text: title, attrs: { id: headingId } }),
    ),
    ...children,
  );
}

function button(text: string, danger = false): HTMLButtonElement {
  return el('button', {
    class: danger ? 'wide-btn wide-btn-danger' : 'wide-btn',
    text,
    attrs: { type: 'button' },
  });
}

export interface SettingsDataContext {
  readonly store: AppStore;
  /** The stored settings were replaced as a whole: redraw what depends on colour and shape. */
  replaced(): void;
  /** The saved looks were replaced or removed: read them again. */
  looksReplaced(): void;
}

/**
 * The "Settings" group of the General page: Export, Import and Reset. Export builds the file in
 * the page and saves it with a `blob:` link (the desktop app puts it in Downloads). Import reads
 * a small `.json` file (64 KiB at most), checks all of it strictly and replaces the settings (and,
 * for a version 2 file, the saved looks) only after a confirmation. Export writes the settings and
 * the looks. Reset puts every setting back to its default after a confirmation, with a way to
 * export first and an unticked "Also delete my presets" box. The saved update check time and the welcome marker are never touched.
 */
export function createSettingsDataGroup(ctx: SettingsDataContext): HTMLElement {
  const status = el('p', { class: 'note', attrs: { role: 'status' } });
  const say = (text: string): void => {
    status.textContent = text;
  };
  const exportButton = button('Export settings');
  const importButton = button('Import settings…');
  const resetButton = button('Reset settings…', true);
  const picker = el('input', {
    attrs: { type: 'file', accept: '.json,application/json', hidden: '', tabindex: '-1' },
  });

  /** A whole new set of settings was saved as it is: show it in this window. */
  const shown = (settings: Settings): void => {
    ctx.store.set(settings);
    ctx.replaced();
  };

  const exportNow = (): void => {
    const text = buildSettingsExport(loadSettings(), new Date().toISOString(), loadLooks());
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = el('a', { attrs: { href: url, download: EXPORT_NAME, hidden: '' } });
    document.body.append(link);
    link.click();
    link.remove();
    // The download has started by then; the address is not needed any more.
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 10_000);
    say('Saved to your Downloads folder.');
  };

  exportButton.addEventListener('click', exportNow);
  importButton.addEventListener('click', () => {
    picker.click();
  });
  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    picker.value = '';
    if (!file) return;
    void (async () => {
      if (file.size > IMPORT_MAX_BYTES) {
        say(IMPORT_MESSAGES['too-large']);
        return;
      }
      let text: string;
      try {
        text = await file.text();
      } catch {
        say("This file couldn't be read.");
        return;
      }
      const result = parseSettingsImport(text);
      if (!result.ok) {
        say(IMPORT_MESSAGES[result.reason]);
        return;
      }
      const withLooks = result.looks !== null;
      const { answer } = await askConfirm({
        title: withLooks
          ? 'Replace your settings and presets with this file?'
          : 'Replace your settings with this file?',
        text: [
          withLooks
            ? 'Your current settings and presets are replaced. This cannot be undone.'
            : 'Your current settings are replaced. Your presets stay. This cannot be undone.',
        ],
        buttons: [{ id: 'replace', label: 'Replace', kind: 'primary' }],
      });
      if (answer !== 'replace') return;
      // The presets first: a refused write leaves the settings as they were.
      if (result.looks !== null && !saveLooks(result.looks)) {
        say("Settings couldn't be saved.");
        return;
      }
      if (replaceSettings(result.settings)) {
        shown(result.settings);
        if (result.looks !== null) ctx.looksReplaced();
        say(withLooks ? 'Settings and presets imported.' : 'Settings imported.');
      } else {
        say("Settings couldn't be saved.");
      }
    })();
  });
  resetButton.addEventListener('click', () => {
    void (async () => {
      for (;;) {
        const { answer, checked } = await askConfirm({
          title: 'Reset all settings?',
          text: ['Every setting goes back to its default.'],
          checkbox: { id: 'presets', label: 'Also delete my presets' },
          buttons: [
            { id: 'export', label: 'Export first' },
            { id: 'reset', label: 'Reset', kind: 'danger' },
          ],
        });
        if (answer === 'export') {
          exportNow();
          continue;
        }
        if (answer === 'reset') {
          if (resetSettings()) {
            shown({ ...DEFAULT_SETTINGS });
            const removed = checked && removeLooks();
            if (removed) ctx.looksReplaced();
            say(removed ? 'Settings and presets reset.' : 'Settings reset.');
          } else {
            say("Reset didn't work.");
          }
        }
        return;
      }
    })();
  });

  return section(
    'Settings',
    'settings-data-heading',
    el('div', { class: 'settings-data-pair' }, exportButton, importButton),
    resetButton,
    picker,
    status,
  );
}

/**
 * The "Your data" group of the About page: "Delete data…" removes every key this app keeps in the
 * page, then asks the app to remove its own files and quit. The next start is like a new install.
 * Shown only when the page runs in the desktop app (the app tells it so).
 */
export function createDeleteDataGroup(): {
  readonly root: HTMLElement;
  setShown(on: boolean): void;
} {
  const status = el('p', { class: 'note', attrs: { role: 'status' } });
  const deleteButton = button('Delete data…', true);
  deleteButton.addEventListener('click', () => {
    void (async () => {
      const { answer } = await askConfirm({
        title: 'Delete all your Project Illusion data?',
        text: [],
        list: [
          'Your settings and saved data are removed.',
          'Project Illusion quits.',
          'The next start is like a new install.',
        ],
        buttons: [{ id: 'delete', label: 'Delete and quit', kind: 'danger' }],
      });
      if (answer !== 'delete') return;
      deleteButton.disabled = true;
      clearAllStoredData();
      const quitting = await deleteAppData();
      status.textContent = quitting
        ? 'Your data was deleted. Project Illusion is quitting.'
        : "Your settings were removed, but Project Illusion couldn't finish. Quit it from the tray.";
    })();
  });
  // The heading at the left and the button at the right of one row; the status line is below.
  const root = el(
    'section',
    { class: 'section', attrs: { 'aria-labelledby': 'delete-data-heading' } },
    el(
      'div',
      { class: 'section-head' },
      el('h3', {
        class: 'section-title',
        text: 'Your data',
        attrs: { id: 'delete-data-heading' },
      }),
      deleteButton,
    ),
    status,
  );
  root.hidden = true;
  return {
    root,
    setShown: (on) => {
      root.hidden = !on;
    },
  };
}

const START_IN_LABELS: Readonly<Record<StartIn, string>> = {
  last: 'Last used',
  window: 'Window',
  background: 'Background',
};

export function switchRow(
  id: string,
  label: string,
  onChange: (on: boolean) => void,
): { readonly root: HTMLLabelElement; readonly input: HTMLInputElement } {
  const input = el('input', {
    class: 'switch-input',
    attrs: { type: 'checkbox', role: 'switch', id },
  });
  input.addEventListener('change', () => {
    onChange(input.checked);
  });
  const root = el(
    'label',
    { class: 'switch-row', attrs: { for: id } },
    el('span', { class: 'row-label', text: label }),
    input,
    el('span', { class: 'switch-track', attrs: { 'aria-hidden': 'true' } }),
  );
  return { root, input };
}

/**
 * The "Startup" group of the General page (desktop app on Windows and macOS): start at sign-in
 * (the system's own entry is the truth, so it is read back every time), where the app starts, and
 * whether a start at sign-in leaves the window hidden. A change the app refuses is put back.
 */
export function createStartupGroup(): {
  readonly root: HTMLElement;
  /** Shows what the app says. `available` false hides the whole group. */
  show(available: boolean, startup: AppStartup): void;
} {
  const note = el('p', { class: 'note', attrs: { role: 'status' } });
  let current: AppStartup = {
    desktop: false,
    autostart: false,
    startIn: 'last',
    startHidden: false,
    screens: [],
    span: false,
    canSpan: false,
    saverAvailable: false,
    saverOn: false,
    saverAfter: 10,
    saverLook: 'same',
    seeThrough: 0,
  };
  const draw = (): void => {
    autostart.input.checked = current.autostart;
    startIn.setValue(current.startIn);
    hidden.input.checked = current.startHidden;
  };
  const attempt = async (ok: Promise<boolean>, next: AppStartup): Promise<void> => {
    if (await ok) {
      current = next;
      note.textContent = '';
    } else {
      note.textContent = "That couldn't be changed.";
    }
    draw();
  };
  const autostart = switchRow(
    'startup-autostart',
    'Start Project Illusion when I sign in',
    (on) => {
      void attempt(setAutostart(on), { ...current, autostart: on });
    },
  );
  const startIn = createSegmented<StartIn>({
    label: 'Start in',
    items: (Object.keys(START_IN_LABELS) as StartIn[]).map((id) => ({
      id,
      label: START_IN_LABELS[id],
    })),
    value: 'last',
    onChange: (where) => {
      void attempt(setStartIn(where), { ...current, startIn: where });
    },
  });
  const hidden = switchRow(
    'startup-hidden',
    'Keep the window hidden when it starts at sign-in',
    (on) => {
      void attempt(setStartHidden(on), { ...current, startHidden: on });
    },
  );
  const hiddenNote = el('p', {
    class: 'note',
    text: 'Window mode only. Open it from the tray icon.',
  });
  const root = section(
    'Startup',
    'startup-heading',
    autostart.root,
    startIn.root,
    hidden.root,
    hiddenNote,
    note,
  );
  root.hidden = true;
  return {
    root,
    show: (available, startup) => {
      root.hidden = !available;
      current = startup;
      draw();
    },
  };
}
