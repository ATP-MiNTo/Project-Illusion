import { LOOK_ID_PATTERN } from '@pi/schema';
import type { LookEntry } from '@pi/schema';
import { loadLooks } from '../persistence/storage.ts';
import { setScreenShows, setSpan, showScreenNumber } from './app-client.ts';
import type { AppStartup, ScreenInfo, ScreenShows } from './app-client.ts';
import { el } from './dom.ts';
import { createSegmented } from './segmented.ts';
import { switchRow } from './settings-data.ts';

/** The text for a screen's choice that is not in the list: a preset that was deleted. */
const GONE_LABEL = 'A deleted preset (shows the same as Main)';

function optionsFor(
  shows: ScreenShows,
  looks: readonly LookEntry[],
): readonly { id: ScreenShows; label: string }[] {
  const options: { id: ScreenShows; label: string }[] = [
    { id: 'same', label: 'Same as main' },
    ...looks.map((l) => ({ id: `look:${l.id}` as const, label: l.name })),
    { id: 'nothing', label: 'Nothing' },
  ];
  if (shows.startsWith('look:') && !options.some((o) => o.id === shows)) {
    options.splice(1, 0, { id: shows, label: GONE_LABEL });
  }
  return options;
}

/**
 * The "Screens" group of the Background mode page (desktop app, with two or more screens): a box
 * for each screen, "Screen 1" the main one. A click selects a screen and shows its number on that
 * monitor; a selected screen other than the main one has a choice below (the same look as the main
 * screen, a preset's look, or nothing). On Windows with several screens there is also one scene
 * across all of them. Each change goes to the app; the group then asks for the state again, and a
 * change the app refuses is put back.
 */
export function createScreensGroup(refresh: () => Promise<void>): {
  readonly root: HTMLElement;
  /** Shows what the app says. The group hides with fewer than two screens. */
  show(startup: AppStartup): void;
} {
  const note = el('p', { class: 'note', attrs: { role: 'status' } });
  const cards = el('div', {
    class: 'screen-cards',
    attrs: { role: 'group', 'aria-label': 'Your screens' },
  });
  let screens: readonly ScreenInfo[] = [];
  let looks: readonly LookEntry[] = [];
  let selected = 1;

  const attempt = async (ok: Promise<boolean>): Promise<void> => {
    note.textContent = (await ok) ? '' : "That couldn't be changed.";
    await refresh();
  };

  const shows = createSegmented<ScreenShows>({
    label: 'Screen 2 shows',
    items: [],
    value: null,
    onChange: (id) => {
      const valid =
        id === 'same' || id === 'nothing' || LOOK_ID_PATTERN.test(id.slice('look:'.length));
      if (valid) void attempt(setScreenShows(selected, id));
    },
  });
  const span = switchRow('screens-span', 'Span one scene across all screens', (on) => {
    void attempt(setSpan(on));
  });
  const spanNote = el('p', {
    class: 'note',
    text: 'While this is on, the choices above are kept but not used.',
  });
  const root = el(
    'section',
    { class: 'section', attrs: { 'aria-labelledby': 'screens-heading' } },
    el('h2', { class: 'section-title', text: 'Screens', attrs: { id: 'screens-heading' } }),
    cards,
    shows.root,
    span.root,
    spanNote,
    note,
  );
  root.hidden = true;

  const labelOf = (shown: ScreenShows): string =>
    optionsFor(shown, looks).find((o) => o.id === shown)?.label ?? '';

  const draw = (): void => {
    // Keep the keyboard where it was across the redraw.
    const active = document.activeElement;
    const focusId = active instanceof HTMLElement && cards.contains(active) ? active.id : '';
    cards.replaceChildren(
      ...screens.map((screen) => {
        const card = el(
          'button',
          {
            class: screen.primary ? 'screen-card is-main' : 'screen-card',
            attrs: {
              type: 'button',
              id: `screen-card-${String(screen.index)}`,
              'aria-pressed': String(screen.index === selected),
            },
          },
          el('strong', { text: `Screen ${String(screen.index + 1)}` }),
          el('span', { text: screen.primary ? 'Main, current look' : labelOf(screen.shows) }),
        );
        card.addEventListener('click', () => {
          selected = screen.index;
          draw();
          void showScreenNumber(screen.index);
        });
        return card;
      }),
    );
    if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
    const screen = screens[selected];
    shows.root.hidden = !screen || screen.primary;
    if (screen && !screen.primary) {
      shows.setName(`Screen ${String(screen.index + 1)} shows`);
      shows.setItems(optionsFor(screen.shows, looks));
      shows.setValue(screen.shows);
    }
  };

  return {
    root,
    show: (startup) => {
      screens = startup.screens;
      root.hidden = screens.length < 2;
      // A screen that was unplugged: back to the second one.
      if (selected >= screens.length) selected = 1;
      looks = loadLooks();
      span.root.hidden = !startup.canSpan;
      span.input.checked = startup.span;
      spanNote.hidden = !(startup.canSpan && startup.span);
      draw();
    },
  };
}
