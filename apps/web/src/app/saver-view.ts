import { SAVER_AFTER_CHOICES } from '@pi/schema';
import type { LookEntry, SaverAfter, SaverLook } from '@pi/schema';
import { loadLooks } from '../persistence/storage.ts';
import { previewSaver, setSaverAfter, setSaverLook, setSaverOn } from './app-client.ts';
import type { AppStartup } from './app-client.ts';
import { el } from './dom.ts';
import { createSegmented } from './segmented.ts';
import { switchRow } from './settings-data.ts';

/** The text for a look that is not in the list: a preset that was deleted. */
const GONE_LABEL = 'A deleted preset (shows the same as now)';

function optionsFor(
  look: SaverLook,
  looks: readonly LookEntry[],
): readonly { id: SaverLook; label: string }[] {
  const options: { id: SaverLook; label: string }[] = [
    { id: 'same', label: 'Same as now' },
    ...looks.map((l) => ({ id: `look:${l.id}` as const, label: l.name })),
  ];
  if (look !== 'same' && !options.some((o) => o.id === look)) {
    options.splice(1, 0, { id: look, label: GONE_LABEL });
  }
  return options;
}

/**
 * The "Screensaver" page (desktop app on Windows and macOS): a switch, how long to wait, which
 * look to show, and a Preview button. Each change goes to the app; the page then asks for the state
 * again, and a change the app refuses is put back. Built with DOM calls only.
 */
export function createSaverGroup(refresh: () => Promise<void>): {
  readonly root: HTMLElement;
  /** Shows what the app says. */
  show(startup: AppStartup): void;
} {
  const note = el('p', { class: 'note', attrs: { role: 'status' } });
  const attempt = async (ok: Promise<boolean>): Promise<void> => {
    note.textContent = (await ok) ? '' : "That couldn't be changed.";
    await refresh();
  };

  const on = switchRow('saver-on', 'Show Project Illusion when my computer is idle', (value) => {
    void attempt(setSaverOn(value));
  });
  const after = createSegmented<`${SaverAfter}`>({
    label: 'After',
    items: SAVER_AFTER_CHOICES.map((n) => ({ id: `${n}` as const, label: `${String(n)} min` })),
    value: '10',
    onChange: (id) => {
      const minutes = SAVER_AFTER_CHOICES.find((n) => `${n}` === id);
      if (minutes !== undefined) void attempt(setSaverAfter(minutes));
    },
  });
  const look = createSegmented<SaverLook>({
    label: 'Look',
    items: optionsFor('same', []),
    value: 'same',
    onChange: (id) => {
      void attempt(setSaverLook(id));
    },
  });
  const preview = el('button', { class: 'btn', text: 'Preview', attrs: { type: 'button' } });
  preview.addEventListener('click', () => {
    void attempt(previewSaver());
  });

  const root = el(
    'section',
    { class: 'section', attrs: { 'aria-label': 'Screensaver' } },
    on.root,
    after.root,
    look.root,
    el(
      'div',
      { class: 'row' },
      el('p', {
        class: 'note',
        text: 'Any key or mouse move closes it. Your own sleep and lock settings still apply.',
      }),
      preview,
    ),
    note,
  );

  return {
    root,
    show: (startup) => {
      on.input.checked = startup.saverOn;
      after.setValue(`${startup.saverAfter}`);
      look.setItems(optionsFor(startup.saverLook, loadLooks()));
      look.setValue(startup.saverLook);
    },
  };
}
