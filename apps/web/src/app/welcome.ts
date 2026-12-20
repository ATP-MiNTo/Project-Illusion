import type { Settings } from '@pi/schema';
import { finishWelcome } from '../persistence/storage.ts';
import type { AppState, AppStore } from '../store/state.ts';
import { getAppSetup, setAutostart } from './app-client.ts';
import type { AppMode } from './app-client.ts';
import { el } from './dom.ts';
import { WELCOME_LOOKS, currentLook } from './welcome-looks.ts';
import type { LookPatch } from './welcome-looks.ts';

export interface WelcomeContext {
  readonly store: AppStore;
  /** The installed version, `x.y.z`: it goes into the marker that stops the welcome. */
  readonly version: string;
  /** Sets state without saving (the live look). */
  preview(patch: Partial<AppState>): void;
  /** Sets state and saves it (the chosen look, on Done). */
  commit(patch: Partial<Settings>): void;
  /** The look changed: redraw the picker tiles. */
  looksChanged(): void;
  /** `POST /api/app/mode/<mode>`; true when the app took it. */
  setMode(mode: AppMode): Promise<boolean>;
}

/** The last step: the steps are 1 (how to run), 2 (a look) and 3 (done). */
const LAST = 3;
let counter = 0;

/**
 * The welcome: a native modal `<dialog>` of three steps (how to run, a starting look, done). With only one mode
 * (the browser build) the first step is left out: two steps. Built
 * when asked and removed when it closes. Escape and the Skip link close it without changing
 * anything (a look being tried is put back). Done saves the look, writes the marker that stops
 * the welcome coming again, turns on the start at sign-in when ticked and, when Background was
 * chosen, switches to it last (the page then reloads as the wallpaper). Text goes in through
 * `textContent` only.
 */
export async function openWelcome(ctx: WelcomeContext): Promise<void> {
  const { store } = ctx;
  if (document.querySelector('dialog.welcome-dialog') !== null) return;
  counter += 1;
  const titleId = `welcome-title-${String(counter)}`;
  const setup = await getAppSetup();
  const available = setup?.info.available ?? false;
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  // With one mode only there is nothing to choose: the dialog starts at the look step.
  const first = available ? 1 : 2;
  const total = LAST - first + 1;
  let step = first;
  let chosenMode: AppMode = setup?.info.mode ?? 'window';
  let chosenLook: string | null = null;
  const original: LookPatch = currentLook(store.get());
  let finished = false;

  const title = el('h2', { class: 'update-title', attrs: { id: titleId, tabindex: '-1' } });
  const body = el('div', { class: 'welcome-step' });
  const progress = el('p', { class: 'note welcome-progress', attrs: { role: 'status' } });
  const dots = Array.from({ length: total }, () =>
    el('span', { class: 'welcome-dot', attrs: { 'aria-hidden': 'true' } }),
  );
  const back = el('button', { class: 'update-btn', text: 'Back', attrs: { type: 'button' } });
  const next = el('button', {
    class: 'update-btn update-primary',
    text: 'Next',
    attrs: { type: 'button' },
  });
  const skip = el('button', {
    class: 'welcome-skip',
    text: 'Skip',
    attrs: { type: 'button' },
  });
  const autostart = el('input', {
    class: 'welcome-check',
    attrs: { type: 'checkbox', id: `${titleId}-autostart` },
  });
  const autostartRow = el(
    'label',
    { class: 'welcome-check-row', attrs: { for: `${titleId}-autostart` } },
    autostart,
    el('span', { text: 'Start Project Illusion when I sign in' }),
  );
  autostartRow.hidden = !available;

  const root = el(
    'dialog',
    {
      class: 'update-dialog welcome-dialog',
      // `data-menu` keeps key presses here from counting as keyboard reactions.
      attrs: { 'aria-labelledby': titleId, 'data-menu': '' },
    },
    el(
      'div',
      { class: 'update-body' },
      title,
      body,
      el('div', { class: 'welcome-dots' }, ...dots),
      progress,
      el('div', { class: 'welcome-nav' }, skip, el('span', { class: 'welcome-gap' }), back, next),
    ),
  );

  /** A group of exclusive choices, each a button that says whether it is on. */
  const choices = <T extends string>(
    label: string,
    items: readonly { id: T; label: string; sub: string }[],
    value: T | null,
    onPick: (id: T) => void,
  ): HTMLElement => {
    const group = el('div', {
      class: 'welcome-choices',
      attrs: { role: 'radiogroup', 'aria-label': label },
    });
    const buttons = new Map<T, HTMLButtonElement>();
    const mark = (id: T | null): void => {
      for (const [key, b] of buttons) {
        b.setAttribute('aria-checked', String(key === id));
        b.tabIndex = key === id || (id === null && key === items[0]?.id) ? 0 : -1;
      }
    };
    for (const item of items) {
      const b = el(
        'button',
        {
          class: 'welcome-choice',
          attrs: { type: 'button', role: 'radio', 'aria-checked': 'false' },
        },
        el('span', { class: 'welcome-choice-label', text: item.label }),
        el('span', { class: 'welcome-choice-sub', text: item.sub }),
      );
      b.addEventListener('click', () => {
        mark(item.id);
        onPick(item.id);
      });
      buttons.set(item.id, b);
      group.append(b);
    }
    // Arrow keys move the choice, as in any radio group.
    group.addEventListener('keydown', (e) => {
      const step =
        e.key === 'ArrowRight' || e.key === 'ArrowDown'
          ? 1
          : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
            ? -1
            : 0;
      if (step === 0) return;
      e.preventDefault();
      const ids = items.map((i) => i.id);
      const active = [...buttons].find(([, b]) => b === document.activeElement)?.[0];
      const from = active === undefined ? 0 : ids.indexOf(active);
      const to = ids[(from + step + ids.length) % ids.length];
      if (to === undefined) return;
      buttons.get(to)?.focus({ preventScroll: true });
      mark(to);
      onPick(to);
    });
    mark(value);
    return group;
  };

  const renderStep = (): void => {
    const paragraphs: Node[] = [];
    if (step === 1) {
      title.textContent = 'Welcome to Project Illusion';
      paragraphs.push(
        el('p', {
          class: 'confirm-text',
          text: 'An optical illusion that loops quietly on your screen. How do you want to run it?',
        }),
      );
      const items: { id: AppMode; label: string; sub: string }[] = [
        { id: 'window', label: 'Window', sub: 'A normal window you can put on any screen.' },
      ];
      if (available) {
        items.push({
          id: 'background',
          label: 'Background',
          sub: 'Behind your desktop icons, like a live wallpaper.',
        });
      }
      paragraphs.push(
        choices<AppMode>('How to run Project Illusion', items, chosenMode, (id) => {
          chosenMode = id;
        }),
      );
    } else if (step === 2) {
      title.textContent = 'Pick a starting look';
      paragraphs.push(
        el('p', {
          class: 'confirm-text',
          text: 'You can change every part of it later.',
        }),
        choices(
          'Starting look',
          WELCOME_LOOKS.map((l) => ({ id: l.id, label: l.label, sub: l.summary })),
          chosenLook,
          (id) => {
            chosenLook = id;
            const picked = WELCOME_LOOKS.find((l) => l.id === id);
            if (picked) {
              ctx.preview(picked.patch);
              ctx.looksChanged();
            }
          },
        ),
      );
    } else {
      title.textContent = "You're set";
      if (chosenMode === 'background') {
        paragraphs.push(
          el('p', {
            class: 'confirm-text',
            text: 'Project Illusion lives in the tray (the menu bar on a Mac).',
          }),
          el(
            'ul',
            { class: 'welcome-tray' },
            el('li', { text: 'Left click: open settings' }),
            el('li', { text: 'Right click: pause, switch mode and more' }),
            el('li', { text: 'Ctrl+Alt+I: open settings from anywhere' }),
          ),
        );
      } else {
        paragraphs.push(
          el('p', {
            class: 'confirm-text',
            text: 'Open the menu with the button at the top left to change anything.',
          }),
        );
      }
      paragraphs.push(autostartRow);
    }
    body.replaceChildren(...paragraphs);
    dots.forEach((d, i) => {
      d.classList.toggle('is-on', i + first === step);
    });
    progress.textContent = `Step ${String(step - first + 1)} of ${String(total)}`;
    back.hidden = step === first;
    next.textContent = step === LAST ? 'Done' : 'Next';
  };

  const putLookBack = (): void => {
    if (chosenLook === null) return;
    ctx.preview(original);
    ctx.looksChanged();
  };

  const close = (): void => {
    root.close();
  };

  const done = async (): Promise<void> => {
    finished = true;
    next.disabled = true;
    const picked = WELCOME_LOOKS.find((l) => l.id === chosenLook);
    if (picked) {
      ctx.commit(picked.patch);
      ctx.looksChanged();
    }
    finishWelcome(ctx.version);
    if (available && autostart.checked) await setAutostart(true);
    const switching = available && chosenMode !== (setup?.info.mode ?? 'window');
    // The mode switch comes last: when it is the wallpaper, this page reloads.
    close();
    if (switching) await ctx.setMode(chosenMode);
  };

  next.addEventListener('click', () => {
    if (step < LAST) {
      step += 1;
      renderStep();
      title.focus({ preventScroll: true });
    } else {
      void done();
    }
  });
  back.addEventListener('click', () => {
    if (step > first) {
      step -= 1;
      renderStep();
      title.focus({ preventScroll: true });
    }
  });
  skip.addEventListener('click', close);
  root.addEventListener('keydown', (e) => {
    // Escape is Skip, and closes nothing behind the dialog.
    if (e.key === 'Escape') e.stopPropagation();
  });
  root.addEventListener('close', () => {
    if (!finished) {
      putLookBack();
      finishWelcome(ctx.version);
    }
    root.remove();
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  });

  renderStep();
  document.body.append(root);
  root.showModal();
  next.focus({ preventScroll: true });
}
