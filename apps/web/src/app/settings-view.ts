import { loadSettings, watchSettings } from '../persistence/storage.ts';
import { SystemPoller } from '../quality/system-poller.ts';
import { createAppStore } from '../store/state.ts';
import { UpdateController } from '../update/update-controller.ts';
import { getAppSetup, setAppMode } from './app-client.ts';
import type { AppMode } from './app-client.ts';
import { createCommitter } from './commit.ts';
import { el, glitchText } from './dom.ts';
import { createPanel } from './panel.ts';
import { createPresetsView } from './presets-view.ts';
import { createSaverGroup } from './saver-view.ts';
import { createScreensGroup } from './screens-view.ts';
import {
  createDeleteDataGroup,
  createSettingsDataGroup,
  createStartupGroup,
} from './settings-data.ts';
import { probeAudio, probeNotify, probeSystem } from './settings-probes.ts';
import { LazyThumbs } from './settings-thumbs.ts';
import { createWindowGroup } from './window-view.ts';

/** The project's source, the one outside address the About page shows. */
const PROJECT_URL = 'https://github.com/ATP-MiNTo/Project-Illusion';

type PageId =
  | 'general'
  | 'look'
  | 'presets'
  | 'motion'
  | 'background'
  | 'screensaver'
  | 'music'
  | 'notifications'
  | 'performance'
  | 'about';

const PAGES: readonly { id: PageId; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'presets', label: 'Presets' },
  { id: 'look', label: 'Look' },
  { id: 'motion', label: 'Motion' },
  { id: 'background', label: 'Background' },
  { id: 'screensaver', label: 'Screensaver' },
  { id: 'music', label: 'Music' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'performance', label: 'Performance' },
  { id: 'about', label: 'About' },
];

/**
 * The settings window (`/?view=settings`): a sidebar and one page at a time, built from the same
 * controls as the window-mode panel. It has no scene, no frame loop, no sound or notice stream, no
 * media or system poller and no wake lock. Settings it saves reach the other window through the
 * `storage` event, and the other window's reach it the same way.
 */
export function startSettings(root: HTMLElement): void {
  document.documentElement.classList.add('settings-window');
  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const store = createAppStore(loadSettings(), reducedQuery.matches);
  const { commit, preview } = createCommitter(store);

  const thumbHost = el('div', { class: 'thumb-host', attrs: { 'aria-hidden': 'true' } });
  const thumbs = new LazyThumbs(store, thumbHost);
  const updates = new UpdateController(store, false);

  const startup = createStartupGroup();
  const deleteData = createDeleteDataGroup();
  const refreshApp = async (): Promise<void> => {
    const setup = await getAppSetup();
    if (!setup) return;
    store.set({ appAvailable: setup.info.available, appMode: setup.info.mode });
    startup.show(setup.info.available, setup.startup);
    deleteData.setShown(setup.startup.desktop);
    markDesktop(setup.startup.desktop);
    screens.show(setup.startup);
    saver.show(setup.startup);
    windowGroup.show(setup.startup, setup.info.mode);
    setSaverShown(setup.startup.saverAvailable);
  };
  const screens = createScreensGroup(refreshApp);
  const saver = createSaverGroup(refreshApp);
  const windowGroup = createWindowGroup(refreshApp);
  store.subscribe(
    (st) => st.appMode,
    (mode) => {
      windowGroup.setMode(mode);
    },
  );
  const presets = createPresetsView({ store, thumbs, commit });
  // A whole new set of settings was saved (import, reset): the tiles may need redrawing.
  const settingsData = createSettingsDataGroup({
    store,
    replaced: () => {
      thumbs.invalidate('object');
      thumbs.invalidate('background');
    },
    looksReplaced: () => {
      presets.reload();
    },
  });
  const panel = createPanel({
    store,
    thumbs,
    version: __APP_VERSION__,
    app: {
      setMode: (mode: AppMode) => {
        void setAppMode(mode).then(refreshApp);
      },
      openSettings: null,
    },
    settingsWindow: true,
    commit,
    preview,
    colourSettled: (layer) => {
      if (layer !== 'background') thumbs.invalidate('object');
      thumbs.invalidate('background');
    },
    toggleFullscreen: () => undefined,
    setPanelOpen: () => undefined,
    updates,
  });

  const s = panel.sections;
  const pages = new Map<PageId, HTMLElement>();
  const page = (id: PageId, ...children: Node[]): void => {
    const section = el('section', { class: 'settings-page', attrs: { id: `settings-${id}` } });
    section.append(...children);
    section.hidden = true;
    pages.set(id, section);
  };
  page('general', s.menu, startup.root, windowGroup.root, settingsData);
  page('look', ...s.look);
  page('presets', presets.root);
  page('motion', ...s.motion);
  page('background', s.background, screens.root);
  page('screensaver', saver.root);
  page('music', s.music);
  page('notifications', ...s.notifications.slice(0, 1));
  page('performance', s.performance);
  // The project name and where the source lives, on one line. In the browser build it is an
  // ordinary link in a new tab. The desktop page has no way to open one itself, so there the link
  // has no target and the app's navigation guard opens it in the system browser (see
  // desktop-app.md).
  const sourceLink = el('a', {
    class: 'about-link',
    text: 'github.com/ATP-MiNTo/Project-Illusion',
    attrs: { href: PROJECT_URL, target: '_blank', rel: 'noopener noreferrer' },
  });
  const markDesktop = (desktop: boolean): void => {
    if (!desktop) return;
    sourceLink.removeAttribute('target');
    sourceLink.removeAttribute('rel');
  };
  page(
    'about',
    el(
      'div',
      { class: 'about-line' },
      el('span', { class: 'about-name', text: 'Project Illusion' }),
      sourceLink,
    ),
    deleteData.root,
  );

  const title = el('h1', { class: 'settings-title' });
  const titleWarn = el('p', {
    class: 'settings-title-warn',
    attrs: { role: 'status' },
  });
  titleWarn.hidden = true;
  const titleRow = el('div', { class: 'settings-title-row' }, title, titleWarn);
  // The music bubble is never made in background mode: say so on the Music page.
  const syncTitleWarn = (): void => {
    const warn = current === 'music' && store.get().appMode === 'background';
    titleWarn.hidden = !warn;
    titleWarn.textContent = warn ? 'The music bubble shows only in window mode.' : '';
  };
  const nav = el('nav', { class: 'settings-nav', attrs: { 'aria-label': 'Settings pages' } });
  const buttons = new Map<PageId, HTMLButtonElement>();
  let current: PageId = 'general';
  const show = (id: PageId): void => {
    current = id;
    for (const [key, b] of buttons) {
      if (key === id) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    for (const [key, section] of pages) section.hidden = key !== id;
    title.textContent = PAGES.find((p) => p.id === id)?.label ?? '';
    syncTitleWarn();
    if (id === 'look') {
      thumbs.redrawAll();
      panel.refreshThumbnails();
    } else thumbs.stopPreview();
    if (id === 'presets') {
      thumbs.redrawAll();
      presets.show();
    } else presets.hide();
    syncFigures();
    // The presets may have changed since the screens were last drawn.
    if (id === 'background' || id === 'screensaver') void refreshApp();
    content.scrollTop = 0;
  };
  for (const p of PAGES) {
    const b = el('button', {
      class: 'settings-nav-item',
      text: p.label,
      attrs: { type: 'button' },
    });
    b.addEventListener('click', () => {
      show(p.id);
    });
    buttons.set(p.id, b);
    nav.append(b);
  }
  store.subscribe((st) => st.appMode, syncTitleWarn);
  // Notices exist only with HomeBase: the page and its entry stay hidden until the app says so.
  store.subscribe(
    (st) => st.notifyAvailable,
    (available) => {
      const b = buttons.get('notifications');
      if (b) b.hidden = !available;
      if (!available && current === 'notifications') show('general');
    },
    { immediate: true },
  );

  // The screensaver exists only in the desktop app on Windows and macOS: the page and its entry
  // stay hidden until the app says so.
  const setSaverShown = (available: boolean): void => {
    const b = buttons.get('screensaver');
    if (b) b.hidden = !available;
    if (!available && current === 'screensaver') show('general');
  };
  setSaverShown(false);
  const content = el('main', { class: 'settings-content' }, titleRow);
  for (const section of pages.values()) content.append(section);
  const brand = el(
    'div',
    { class: 'settings-brand' },
    glitchText('Project Illusion'),
    el('span', { class: 'settings-brand-sub', text: 'Settings' }),
  );
  root.append(
    el(
      'div',
      { class: 'settings' },
      el('aside', { class: 'settings-side' }, brand, nav, s.footer),
      content,
    ),
    thumbHost,
    ...s.dialogs,
  );

  // The CPU and Memory figures on the Performance page need their own reading: this window has
  // no quality controller. One poller runs only while that page is shown and the window is
  // visible, and writes only the two figures (never the quality decision).
  const figuresPoller = new SystemPoller((sample) => {
    store.set({ cpu: sample.cpu, memory: sample.memory });
  });
  let figuresOn = false;
  function syncFigures(): void {
    const want = current === 'performance' && document.visibilityState === 'visible';
    if (want === figuresOn) return;
    figuresOn = want;
    if (want) figuresPoller.start(store.get().interval);
    else figuresPoller.stop();
  }
  store.subscribe(
    (st) => st.interval,
    (seconds) => {
      figuresPoller.setInterval(seconds);
    },
  );

  const readOnce = async (): Promise<void> => {
    const [system, audio, notify] = await Promise.all([probeSystem(), probeAudio(), probeNotify()]);
    store.set({
      ...(system ? { power: system.power, maxAllowed: system.power === 'mains' } : {}),
      soundAvailable: audio.available,
      soundReason: audio.reason,
      notifyAvailable: notify,
    });
  };

  // Another window saved: take its values (never saved again here), and redraw the tiles if a
  // colour changed.
  watchSettings((next) => {
    const before = store.get();
    store.set(next);
    const objectColour =
      before.objectHue !== next.objectHue || before.objectStrength !== next.objectStrength;
    const backgroundColour =
      before.backgroundHue !== next.backgroundHue ||
      before.backgroundStrength !== next.backgroundStrength;
    if (objectColour) thumbs.invalidate('object');
    if (backgroundColour) thumbs.invalidate('background');
  });

  // Showing again: read the app and the helper once more. Hidden: give the renderer back.
  const onShown = (): void => {
    void refreshApp();
    void readOnce();
    if (current === 'look' || current === 'presets') thumbs.redrawAll();
    if (current === 'look') panel.refreshThumbnails();
    if (current === 'presets') presets.show();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') onShown();
    else thumbs.release();
    syncFigures();
  });
  window.addEventListener('focus', () => {
    void refreshApp();
    // The window may have been hidden without a visibility change: the tiles may have lost pixels.
    if (current === 'look' || current === 'presets') thumbs.redrawAll();
  });

  updates.start();
  show('general');
  onShown();
}
