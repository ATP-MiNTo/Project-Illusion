import { LOOK_ID_PATTERN } from '@pi/schema';
import type { LookEntry } from '@pi/schema';
import { loadLooks } from '../persistence/storage.ts';
import { setScreenShows, setSpan } from './app-client.ts';
import type { AppStartup, ScreenInfo, ScreenShows } from './app-client.ts';
import { el } from './dom.ts';
import { switchRow } from './settings-data.ts';

/** The tallest the layout picture gets, in pixels. */
const PICTURE_HEIGHT = 140;

/** The text for a screen's choice that is not in the list: a preset that was deleted. */
const GONE_LABEL = 'A deleted preset (shows the same as Main)';

function optionsFor(
  shows: ScreenShows,
  looks: readonly LookEntry[],
): readonly { value: string; label: string }[] {
  const options = [
    { value: 'same', label: 'Same as main' },
    ...looks.map((l) => ({ value: `look:${l.id}`, label: l.name })),
    { value: 'nothing', label: 'Nothing' },
  ];
  if (shows.startsWith('look:') && !options.some((o) => o.value === shows)) {
    options.splice(1, 0, { value: shows, label: GONE_LABEL });
  }
  return options;
}

/** A box for each screen, placed and scaled from its rectangle. Built with DOM calls only. */
function layoutPicture(screens: readonly ScreenInfo[]): HTMLElement {
  const left = Math.min(...screens.map((s) => s.x));
  const top = Math.min(...screens.map((s) => s.y));
  const right = Math.max(...screens.map((s) => s.x + s.width));
  const bottom = Math.max(...screens.map((s) => s.y + s.height));
  const width = right - left;
  const height = bottom - top;
  const picture = el('div', {
    class: 'screen-layout',
    attrs: { role: 'img', 'aria-label': `${String(screens.length)} screens` },
  });
  picture.style.aspectRatio = `${String(width)} / ${String(height)}`;
  picture.style.maxWidth = `${String(Math.round((PICTURE_HEIGHT * width) / height))}px`;
  for (const screen of screens) {
    const box = el('div', {
      class: screen.primary ? 'screen-box is-main' : 'screen-box',
      text: screen.primary ? 'Main' : String(screen.index),
      attrs: { 'data-shows': screen.shows === 'nothing' ? 'nothing' : 'on' },
    });
    box.style.left = `${String(((screen.x - left) / width) * 100)}%`;
    box.style.top = `${String(((screen.y - top) / height) * 100)}%`;
    box.style.width = `${String((screen.width / width) * 100)}%`;
    box.style.height = `${String((screen.height / height) * 100)}%`;
    picture.append(box);
  }
  return picture;
}

/**
 * The "Screens" group of the Background page (desktop app, background mode, when the app lists
 * screens): a picture of the screens, a choice for each screen but the main one (the same look as
 * the main screen, a preset's look, or nothing) and, on Windows with several screens, one scene
 * across all of them. Each change goes to the app; the group then asks for the state again, and a
 * change the app refuses is put back.
 */
export function createScreensGroup(refresh: () => Promise<void>): {
  readonly root: HTMLElement;
  /** Shows what the app says. The group hides when there are no screens to show. */
  show(startup: AppStartup): void;
} {
  const note = el('p', { class: 'note', attrs: { role: 'status' } });
  const body = el('div', { class: 'screens-body' });
  const root = el(
    'section',
    { class: 'section', attrs: { 'aria-labelledby': 'screens-heading' } },
    el(
      'div',
      { class: 'section-head' },
      el('h3', { class: 'section-title', text: 'Screens', attrs: { id: 'screens-heading' } }),
    ),
    body,
    note,
  );
  root.hidden = true;

  const attempt = async (ok: Promise<boolean>): Promise<void> => {
    note.textContent = (await ok) ? '' : "That couldn't be changed.";
    await refresh();
  };

  const row = (screen: ScreenInfo, looks: readonly LookEntry[]): HTMLElement => {
    const id = `screen-shows-${String(screen.index)}`;
    const select = el('select', { class: 'text-input screen-select', attrs: { id } });
    for (const option of optionsFor(screen.shows, looks)) {
      select.append(el('option', { text: option.label, attrs: { value: option.value } }));
    }
    select.value = screen.shows;
    select.addEventListener('change', () => {
      const value = select.value;
      const shows: ScreenShows | null =
        value === 'same' || value === 'nothing'
          ? value
          : value.startsWith('look:') && LOOK_ID_PATTERN.test(value.slice(5))
            ? (value as ScreenShows)
            : null;
      if (shows) void attempt(setScreenShows(screen.index, shows));
    });
    return el(
      'div',
      { class: 'screen-row' },
      el('label', {
        class: 'row-label',
        text: `Screen ${String(screen.index)} shows`,
        attrs: { for: id },
      }),
      select,
    );
  };

  return {
    root,
    show: (startup) => {
      const { screens } = startup;
      root.hidden = screens.length === 0;
      // Keep the keyboard where it was across the redraw.
      const active = document.activeElement;
      const focusId = active instanceof HTMLElement && body.contains(active) ? active.id : '';
      body.replaceChildren();
      if (screens.length === 0) return;
      const looks = loadLooks();
      const picture = layoutPicture(screens);
      body.append(picture);
      if (screens.length === 1) {
        picture.classList.add('is-disabled');
        body.append(
          el('p', {
            class: 'note',
            text: 'Only one screen found. Per-screen looks need a second screen.',
          }),
        );
      }
      for (const screen of screens) {
        if (!screen.primary) body.append(row(screen, looks));
      }
      if (startup.canSpan) {
        const span = switchRow('screens-span', 'Span one scene across all screens', (on) => {
          void attempt(setSpan(on));
        });
        span.input.checked = startup.span;
        body.append(span.root);
        if (startup.span) {
          body.append(
            el('p', {
              class: 'note',
              text: 'While this is on, the choices above are kept but not used.',
            }),
          );
        }
      }
      if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
    },
  };
}
