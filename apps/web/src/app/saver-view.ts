import { LOOK_ID_PATTERN } from '@pi/schema';
import type { LookEntry } from '@pi/schema';
import { loadLooks } from '../persistence/storage.ts';
import {
  SAVER_AFTER_CHOICES,
  previewSaver,
  setSaverAfter,
  setSaverLook,
  setSaverOn,
} from './app-client.ts';
import type { AppStartup, SaverLook } from './app-client.ts';
import { el } from './dom.ts';
import { createSegmented } from './segmented.ts';
import { switchRow } from './settings-data.ts';

/** The text for a look that is not in the list: a preset that was deleted. */
const GONE_LABEL = 'A deleted preset (shows the same as now)';

function optionsFor(
  look: SaverLook,
  looks: readonly LookEntry[],
): readonly { value: string; label: string }[] {
  const options = [
    { value: 'same', label: 'Same as now' },
    ...looks.map((l) => ({ value: `look:${l.id}`, label: l.name })),
  ];
  if (look !== 'same' && !options.some((o) => o.value === look)) {
    options.splice(1, 0, { value: look, label: GONE_LABEL });
  }
  return options;
}

/**
 * The "Screensaver" page of the settings window (desktop app on Windows and macOS): a switch, how
 * long to wait, which look to show, and a Preview button. Each change goes to the app; the page
 * then asks for the state again, and a change the app refuses is put back. Built with DOM calls
 * only.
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
  const after = createSegmented<'1' | '5' | '10' | '15' | '30'>({
    label: 'After',
    items: [
      { id: '1', label: '1 min' },
      { id: '5', label: '5 min' },
      { id: '10', label: '10 min' },
      { id: '15', label: '15 min' },
      { id: '30', label: '30 min' },
    ],
    value: '10',
    onChange: (id) => {
      const minutes = SAVER_AFTER_CHOICES.find((n) => String(n) === id);
      if (minutes !== undefined) void attempt(setSaverAfter(minutes));
    },
  });
  const select = el('select', { class: 'text-input screen-select', attrs: { id: 'saver-look' } });
  select.addEventListener('change', () => {
    const value = select.value;
    if (value === 'same' || (value.startsWith('look:') && LOOK_ID_PATTERN.test(value.slice(5)))) {
      void attempt(setSaverLook(value as SaverLook));
    }
  });
  const preview = el('button', {
    class: 'wide-btn',
    text: 'Preview',
    attrs: { type: 'button' },
  });
  preview.addEventListener('click', () => {
    void attempt(previewSaver());
  });

  const root = el(
    'section',
    { class: 'section', attrs: { 'aria-labelledby': 'saver-heading' } },
    el(
      'div',
      { class: 'section-head' },
      el('h3', { class: 'section-title', text: 'Screensaver', attrs: { id: 'saver-heading' } }),
    ),
    on.root,
    after.root,
    el(
      'div',
      { class: 'screen-row' },
      el('label', { class: 'row-label', text: 'Look', attrs: { for: 'saver-look' } }),
      select,
    ),
    preview,
    el('p', {
      class: 'note',
      text: 'Any key or mouse move closes it. Your own sleep and lock settings still apply.',
    }),
    note,
  );

  return {
    root,
    show: (startup) => {
      on.input.checked = startup.saverOn;
      after.setValue(String(startup.saverAfter) as '1' | '5' | '10' | '15' | '30');
      // Keep the keyboard where it was across the redraw.
      const hadFocus = document.activeElement === select;
      select.replaceChildren();
      for (const option of optionsFor(startup.saverLook, loadLooks())) {
        select.append(el('option', { text: option.label, attrs: { value: option.value } }));
      }
      select.value = startup.saverLook;
      if (hadFocus) select.focus({ preventScroll: true });
    },
  };
}
