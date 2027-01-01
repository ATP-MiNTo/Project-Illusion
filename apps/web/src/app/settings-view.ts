import { followCustomModel } from '../objects/custom-model.ts';
import { loadSettings, watchSettings } from '../persistence/storage.ts';
import { SystemPoller } from '../quality/system-poller.ts';
import { createAppStore } from '../store/state.ts';
import { UpdateController } from '../update/update-controller.ts';
import { closeOverlay, dragOverlay, setAppMode } from './app-client.ts';
import type { AppMode } from './app-client.ts';
import { createCommitter } from './commit.ts';
import { el } from './dom.ts';
import { createPanel } from './panel.ts';
import { probeAudio, probeNotify, probeSystem } from './settings-probes.ts';
import { LazyThumbs } from './settings-thumbs.ts';

/** How long the app takes to move to the other mode, before the page asks how it stands again. */
const MODE_SETTLE_MS = 1500;

/**
 * The settings window (`/?view=settings`) and the floating overlay (`&overlay=1`): the menu's
 * shell filling the page. It has no scene, no frame loop, no sound or notice stream, no media or
 * system poller and no wake lock. Settings it saves reach the other windows through the `storage`
 * event, and theirs reach it the same way. The overlay alone has a close button and Escape, and is
 * dragged by its header; the app does both.
 */
export function startSettings(root: HTMLElement, overlay: boolean): void {
  document.documentElement.classList.add('settings-window');
  if (overlay) document.documentElement.classList.add('overlay');
  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const store = createAppStore(loadSettings(), reducedQuery.matches);
  const { commit, preview } = createCommitter(store);
  store.set({ page: 'general' });

  const thumbHost = el('div', { class: 'thumb-host', attrs: { 'aria-hidden': 'true' } });
  const thumbs = new LazyThumbs(store, thumbHost);
  const updates = new UpdateController(store, false);

  let modeTimer = 0;
  const panel = createPanel({
    store,
    thumbs,
    version: __APP_VERSION__,
    app: {
      setMode: (mode: AppMode) => {
        window.clearTimeout(modeTimer);
        void setAppMode(mode).then(() => {
          void shell.refresh();
          modeTimer = window.setTimeout(() => void shell.refresh(), MODE_SETTLE_MS);
        });
      },
      openSettings: null,
    },
    host: overlay ? 'overlay' : 'window',
    commit,
    preview,
    colourSettled: (layer) => {
      if (layer !== 'background') thumbs.invalidate('object');
      thumbs.invalidate('background');
    },
    toggleFullscreen: () => undefined,
    // Only the overlay has a close button.
    setPanelOpen: (open) => {
      if (open) return;
      shell.cancel();
      void closeOverlay();
    },
    updates,
  });
  const { shell } = panel;
  shell.foot.append(panel.footer);
  root.append(shell.root, thumbHost, ...panel.dialogs);

  if (overlay) {
    shell.head.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target instanceof Element && e.target.closest('button, input, a')) return;
      e.preventDefault();
      void dragOverlay();
    });
    // Escape ends a recording, then closes an open menu or dialog, then the overlay. The first two
    // take the key themselves.
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.repeat || e.defaultPrevented) return;
      if (document.querySelector('dialog[open], .look-menu')) return;
      e.preventDefault();
      shell.cancel();
      void closeOverlay();
    });
  }

  // The CPU and Memory figures on the Performance page need their own reading: this window has
  // no quality controller. One poller runs only while that page is shown and the window is
  // visible, and writes only the two figures (never the quality decision).
  const figuresPoller = new SystemPoller((sample) => {
    store.set({ cpu: sample.cpu, memory: sample.memory });
  });
  let figuresOn = false;
  const syncFigures = (): void => {
    const want = store.get().page === 'performance' && document.visibilityState === 'visible';
    if (want === figuresOn) return;
    figuresOn = want;
    if (want) figuresPoller.start();
    else figuresPoller.stop();
  };

  /** Draws the tiles of the page that shows: a hidden window may have lost their pixels. */
  const redraw = (): void => {
    const { page } = store.get();
    if (page !== 'look' && page !== 'presets') return;
    thumbs.redrawAll();
    if (page === 'look') panel.refreshThumbnails();
  };
  store.subscribe(
    (s) => s.page,
    (page) => {
      if (page !== 'look' && page !== 'presets') thumbs.stopPreview();
      redraw();
      syncFigures();
    },
    { immediate: true },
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
    shell.setActive(true);
    void readOnce();
    redraw();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') onShown();
    else {
      shell.setActive(false);
      thumbs.release();
    }
    syncFigures();
  });
  window.addEventListener('focus', () => {
    void shell.refresh();
    redraw();
  });

  store.subscribe(
    (s) => s.modelRevision,
    () => {
      thumbs.modelChanged();
    },
  );
  followCustomModel(store);

  updates.start();
  onShown();
}
