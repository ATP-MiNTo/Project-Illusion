import { DEFAULT_SHORTCUT, recordKey, shortcutCaps } from '@pi/schema';
import { recordShortcut, resetShortcut, setShortcut, turnShortcutOff } from './app-client.ts';
import type { AppStartup } from './app-client.ts';
import { el } from './dom.ts';

/** The app gives the old shortcut back by itself after this long; the row stops with it. */
const RECORD_MS = 30_000;
/** The app takes one shortcut request in 200 ms; this is that with a margin. */
const REQUEST_GAP_MS = 220;

type Tone = 'quiet' | 'warn' | 'ok';

const takenText = (name: string): string =>
  `${name} isn’t available. Another app may be using it. Your old shortcut still works.`;

const nameOf = (combo: string): string => shortcutCaps(combo).join(' + ');

export interface ShortcutRow {
  readonly root: HTMLElement;
  /** Shows what the app says; the row hides outside the desktop app. */
  show(startup: AppStartup): void;
  /** Ends a recording (the page or the overlay goes away). */
  cancel(): void;
}

/**
 * The "Settings shortcut" row of General: the key caps, Record, Reset and Turn off. While
 * recording, every key belongs to the row (Tab alone excepted), Escape cancels, and the app has
 * let go of the current shortcut so that it can be pressed. A new one is kept only if the app
 * takes it; otherwise the old one stays.
 */
export function createShortcutRow(refresh: () => Promise<void>): ShortcutRow {
  const mac = navigator.userAgent.includes('Mac');
  let combo: string | null = DEFAULT_SHORTCUT;
  let recording = false;
  let startedAt = 0;
  let timer = 0;
  /** The status line holds the "isn't available" warning of `show`. */
  let warned = false;

  const button = (text: string, onClick: () => void): HTMLButtonElement => {
    const b = el('button', { class: 'btn', text, attrs: { type: 'button' } });
    b.addEventListener('click', onClick);
    return b;
  };
  const caps = el('span', { class: 'shortcut-caps' });
  const held = el('span', { class: 'shortcut-held' });
  const record = button('Record', () => {
    if (recording) stop(true);
    else start();
  });
  const reset = button('Reset', () => {
    void change(resetShortcut(), DEFAULT_SHORTCUT);
  });
  const off = button('Turn off', () => {
    void change(turnShortcutOff(), null);
  });
  const status = el('p', { class: 'note shortcut-status', attrs: { role: 'status' } });
  const root = el(
    'div',
    { class: 'shortcut' },
    el(
      'div',
      { class: 'row' },
      el('span', { class: 'row-label', text: 'Settings shortcut' }),
      el('span', { class: 'row-actions' }, caps, held, record, reset, off),
    ),
    status,
  );
  root.hidden = true;

  const say = (text: string, tone: Tone = 'quiet'): void => {
    status.textContent = text;
    status.dataset.tone = tone;
    status.hidden = text === '';
    warned = false;
  };

  const render = (): void => {
    caps.hidden = recording;
    held.hidden = !recording;
    reset.hidden = recording;
    off.hidden = recording;
    record.textContent = recording ? 'Cancel' : 'Record';
    reset.disabled = combo === DEFAULT_SHORTCUT;
    off.disabled = combo === null;
    caps.replaceChildren(
      ...(combo === null ? ['None'] : shortcutCaps(combo)).map((text) => el('kbd', { text })),
    );
  };

  /** What the row says at rest. */
  const sayRest = (): void => {
    say(combo === null ? 'Open settings from the tray icon.' : '');
  };

  const change = async (request: Promise<number>, next: string | null): Promise<void> => {
    const code = await request;
    if (code === 202) {
      combo = next;
      render();
      sayRest();
    } else {
      say(
        code === 409 && next !== null ? takenText(nameOf(next)) : "That couldn't be changed.",
        'warn',
      );
    }
    await refresh();
  };

  const save = async (next: string): Promise<void> => {
    const wait = REQUEST_GAP_MS - (performance.now() - startedAt);
    if (wait > 0) await new Promise((done) => window.setTimeout(done, wait));
    const code = await setShortcut(next);
    if (code === 202) {
      combo = next;
      render();
      say('Saved.', 'ok');
    } else {
      // Never refused: whatever happened, the old shortcut comes back.
      await recordShortcut(false);
      say(code === 409 ? takenText(nameOf(next)) : "That couldn't be changed.", 'warn');
    }
    await refresh();
  };

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (e.key === 'Escape') {
      stop(true);
      return;
    }
    const got = recordKey(e, mac);
    switch (got.kind) {
      case 'held':
        held.textContent = got.caps.length ? `${got.caps.join(' + ')} + …` : 'Press the keys…';
        break;
      case 'need-modifier':
        held.textContent = 'Press the keys…';
        say('Add Ctrl, Alt or Cmd, so typing doesn’t open settings.', 'warn');
        break;
      case 'unavailable':
        stop(true);
        say(takenText(got.caps.join(' + ')), 'warn');
        break;
      case 'combo':
        stop(false);
        void save(got.combo);
        break;
    }
  };
  const onBlur = (): void => {
    stop(true);
  };

  function start(): void {
    recording = true;
    startedAt = performance.now();
    held.textContent = 'Press the keys…';
    render();
    say('Use Ctrl, Alt or Cmd with another key, or an F-key. Esc cancels.');
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur);
    timer = window.setTimeout(() => {
      stop(true);
    }, RECORD_MS);
    void recordShortcut(true);
  }

  /** `give` tells the app to take the current shortcut again. */
  function stop(give: boolean): void {
    if (!recording) return;
    recording = false;
    window.clearTimeout(timer);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('blur', onBlur);
    render();
    sayRest();
    if (give) void recordShortcut(false);
  }

  render();
  sayRest();
  return {
    root,
    show: (startup) => {
      root.hidden = !startup.desktop;
      const changed = combo !== startup.shortcut;
      combo = startup.shortcut;
      if (recording) return;
      render();
      if (combo !== null && !startup.shortcutActive) {
        say(`${nameOf(combo)} isn’t available. Another app may be using it.`, 'warn');
        warned = true;
      } else if (changed || warned) {
        sayRest();
      }
    },
    cancel: () => {
      stop(true);
    },
  };
}
