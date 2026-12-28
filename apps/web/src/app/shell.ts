import { watchLooks } from '../persistence/storage.ts';
import type { AppState, AppStore, PageId } from '../store/state.ts';
import { getAppSetup } from './app-client.ts';
import { el, glitchText, icon } from './dom.ts';
import type { ApplyTarget } from './looks.ts';
import { createPresetsView } from './presets-view.ts';
import { createSaverGroup } from './saver-view.ts';
import { createScreensGroup } from './screens-view.ts';
import {
  createDeleteDataGroup,
  createSettingsDataGroup,
  createStartupGroup,
} from './settings-data.ts';
import { createShortcutRow } from './shortcut-row.ts';
import type { LookThumbSource } from './settings-thumbs.ts';
import { createWindowGroup } from './window-view.ts';

/** The project's source, the one outside address the menu shows. */
const PROJECT_URL = 'https://github.com/ATP-MiNTo/Project-Illusion';

/** The menu, in order: the pages about the picture, then the pages about the app. */
const GROUPS: readonly {
  readonly name: string;
  readonly pages: readonly (readonly [PageId, string])[];
}[] = [
  {
    name: 'Picture',
    pages: [
      ['presets', 'Presets'],
      ['look', 'Look'],
      ['motion', 'Motion'],
      ['effects', 'Effects'],
    ],
  },
  {
    name: 'App',
    pages: [
      ['general', 'General'],
      ['background', 'Background mode'],
      ['screensaver', 'Screensaver'],
      ['performance', 'Performance'],
      ['notifications', 'Notifications'],
    ],
  },
];

/** The pages that show what the desktop app says: it is asked again when one of them opens. */
const APP_PAGES: ReadonlySet<PageId> = new Set(['general', 'background', 'screensaver']);

/** Where the menu is: inside the scene's panel, the settings window or the floating overlay. */
export type ShellHost = 'panel' | 'window' | 'overlay';

export interface ShellContext extends Pick<ApplyTarget, 'commit'> {
  readonly store: AppStore;
  readonly thumbs: LookThumbSource;
  readonly host: ShellHost;
  /** The Back button of the panel. */
  readonly back: () => void;
  /** The X button of the panel and the overlay. */
  readonly close: () => void;
  /** An import or a reset replaced every setting. */
  readonly replaced: () => void;
  /** An import or a reset replaced or removed the presets. */
  readonly looksReplaced: () => void;
}

/** The controls the menu lays out as its pages. The shell adds the app's own groups to them. */
export interface ShellContent {
  readonly look: readonly Node[];
  readonly motion: readonly Node[];
  readonly effects: readonly Node[];
  /** App mode, auto-hide and the daily check. */
  readonly general: readonly Node[];
  /** The music bubble section of General, shown in window mode. */
  readonly music: HTMLElement;
  /** The button that opens the settings window (the panel only). */
  readonly allSettings: HTMLButtonElement | null;
  readonly background: readonly Node[];
  readonly performance: readonly Node[];
  readonly notifications: readonly Node[];
  /** Stays at the foot of every page. */
  readonly tail: Node;
}

export interface Shell {
  readonly root: HTMLElement;
  /** The page's title row, which drags the overlay. */
  readonly head: HTMLElement;
  /** Under the side list: the footer goes here. */
  readonly foot: HTMLElement;
  /** The menu came into view or left it. */
  setActive(on: boolean): void;
  /** Asks the desktop app how it stands and shows it. */
  refresh(): Promise<void>;
  focusNav(): void;
  /** Ends a shortcut recording. */
  cancel(): void;
}

/** The one menu: a side list of pages and one page at a time, for every place it shows. */
export function createShell(ctx: ShellContext, content: ShellContent): Shell {
  const { store } = ctx;
  let active = false;
  let saverAvailable = false;

  const refresh = async (): Promise<void> => {
    const setup = await getAppSetup();
    if (!setup) return;
    const { info, startup } = setup;
    store.set({ appAvailable: info.available, appMode: info.mode, appDesktop: startup.desktop });
    shortcut.show(startup);
    autostart.show(info.available, startup);
    windowGroup.show(startup, info.mode);
    deleteData.setShown(startup.desktop);
    screens.show(startup);
    saver.show(startup);
    saverAvailable = startup.saverAvailable;
    syncShown();
    // The desktop page cannot open a tab: its navigation guard opens the link in the browser.
    if (startup.desktop) {
      sourceLink.removeAttribute('target');
      sourceLink.removeAttribute('rel');
    }
  };

  const root = el('div', { class: `shell is-${ctx.host}` });
  const shortcut = createShortcutRow(refresh);
  const autostart = createStartupGroup();
  const windowGroup = createWindowGroup(refresh);
  const deleteData = createDeleteDataGroup();
  const screens = createScreensGroup(refresh);
  const saver = createSaverGroup(refresh);
  const presets = createPresetsView({
    store,
    thumbs: ctx.thumbs,
    commit: ctx.commit,
    appApplied: () => void refresh(),
    host: root,
  });
  const settingsData = createSettingsDataGroup({
    store,
    replaced: ctx.replaced,
    looksReplaced: () => {
      presets.reload();
      ctx.looksReplaced();
    },
  });
  const sourceLink = el('a', {
    class: 'about-link',
    text: 'github.com/ATP-MiNTo/Project-Illusion',
    attrs: { href: PROJECT_URL, target: '_blank', rel: 'noopener noreferrer' },
  });

  const musicLine = el('hr', { class: 'separator' });

  const contents: Readonly<Record<PageId, readonly Node[]>> = {
    presets: [presets.root],
    look: content.look,
    motion: content.motion,
    effects: content.effects,
    general: [
      shortcut.root,
      ...content.general,
      autostart.root,
      windowGroup.root,
      settingsData,
      musicLine,
      content.music,
      el('hr', { class: 'separator' }),
      el(
        'div',
        { class: 'row' },
        el('span', { class: 'row-label', text: 'Project Illusion' }),
        sourceLink,
      ),
      deleteData.root,
      ...(content.allSettings ? [content.allSettings] : []),
    ],
    background: [...content.background, screens.root],
    screensaver: [saver.root],
    performance: content.performance,
    notifications: content.notifications,
  };

  const pages = new Map<PageId, HTMLElement>();
  const buttons = new Map<PageId, HTMLButtonElement>();
  const labels = new Map<PageId, string>();
  const nav = el('nav', { class: 'shell-nav', attrs: { 'aria-label': 'Settings pages' } });
  const body = el('div', { class: 'shell-body' });
  for (const group of GROUPS) {
    const list = el(
      'div',
      { class: 'shell-nav-group', attrs: { role: 'group', 'aria-label': group.name } },
      el('div', { class: 'shell-nav-head', text: group.name, attrs: { 'aria-hidden': 'true' } }),
    );
    for (const [id, label] of group.pages) {
      const b = el('button', {
        class: 'shell-nav-item',
        text: label,
        attrs: { type: 'button', 'data-page': id },
      });
      b.addEventListener('click', () => {
        store.set({ page: id });
      });
      list.append(b);
      buttons.set(id, b);
      labels.set(id, label);
      const page = el(
        'section',
        { class: 'shell-page', attrs: { id: `page-${id}`, 'aria-label': label } },
        ...contents[id],
      );
      pages.set(id, page);
      body.append(page);
    }
    nav.append(list);
  }
  body.append(content.tail);

  const title = el('h1', { class: 'shell-title' });
  const actions = el('div', { class: 'row-actions' });
  if (ctx.host === 'panel') {
    const back = el('button', {
      class: 'btn back-btn',
      text: 'Back',
      attrs: { type: 'button', 'aria-label': 'Back to presets' },
    });
    back.addEventListener('click', ctx.back);
    actions.append(back);
  }
  if (ctx.host !== 'window') {
    const close = el('button', {
      class: 'btn shell-close',
      attrs: {
        type: 'button',
        'aria-label': ctx.host === 'panel' ? 'Close menu' : 'Close settings',
      },
    });
    close.append(icon('close', 16));
    close.addEventListener('click', ctx.close);
    actions.append(close);
  }
  const head = el('header', { class: 'shell-head' }, title, actions);
  const foot = el('div', { class: 'shell-foot' });
  root.append(
    el(
      'aside',
      { class: 'shell-side' },
      el('div', { class: 'shell-brand' }, glitchText('Project Illusion')),
      nav,
      foot,
    ),
    el('div', { class: 'shell-main' }, head, body),
  );

  /** The pages that do not apply here leave the list; an open one gives way to General. */
  const syncShown = (): void => {
    const s = store.get();
    const hidden: Partial<Record<PageId, boolean>> = {
      background: s.appMode !== 'background',
      screensaver: !saverAvailable,
      notifications: !s.notifyAvailable,
    };
    content.music.hidden = musicLine.hidden = s.appMode === 'background';
    for (const [id, b] of buttons) b.hidden = hidden[id] === true;
    if (hidden[s.page]) store.set({ page: 'general' });
  };

  const show = (id: PageId): void => {
    for (const [key, b] of buttons) {
      if (key === id) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    for (const [key, page] of pages) page.hidden = key !== id;
    title.textContent = labels.get(id) ?? '';
    body.scrollTop = 0;
    shortcut.cancel();
    if (!active) return;
    if (id === 'presets') presets.show();
    else presets.hide();
    if (APP_PAGES.has(id)) void refresh();
  };

  store.subscribe((s: Readonly<AppState>) => s.page, show, { immediate: true });
  store.subscribe((s) => s.appMode, syncShown);
  store.subscribe((s) => s.notifyAvailable, syncShown);
  syncShown();
  // Another window saved, renamed or deleted a preset.
  watchLooks(() => {
    presets.reload();
    if (active && APP_PAGES.has(store.get().page)) void refresh();
  });

  return {
    root,
    head,
    foot,
    refresh,
    setActive(on) {
      active = on;
      if (on) {
        void refresh();
        if (store.get().page === 'presets') presets.show();
      } else {
        presets.hide();
        shortcut.cancel();
      }
    },
    focusNav() {
      buttons.get(store.get().page)?.focus({ preventScroll: true });
    },
    cancel() {
      shortcut.cancel();
    },
  };
}
