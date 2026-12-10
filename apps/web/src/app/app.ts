import { deriveTheme, toHex } from '@pi/colour';
import type { Settings } from '@pi/schema';
import { DomInputSource } from '../input/input-source.ts';
import { loadSettings, saveSettings } from '../persistence/storage.ts';
import { QualityController } from '../quality/controller.ts';
import { SystemPoller } from '../quality/system-poller.ts';
import { createAppStore, pickSettings } from '../store/state.ts';
import type { AppState } from '../store/state.ts';
import { FrameLoop } from '../viewport/loop.ts';
import { Placement } from '../viewport/placement.ts';
import { Stage } from '../viewport/stage.ts';
import { RenderTheme } from '../viewport/theme.ts';
import { Thumbnails } from '../viewport/thumbnails.ts';
import { Viewport } from '../viewport/viewport.ts';
import { AutoHide } from './auto-hide.ts';
import { el } from './dom.ts';
import { FullscreenController } from './fullscreen.ts';
import { computeTarget } from './layout.ts';
import type { Target } from './layout.ts';
import { createPanel } from './panel.ts';
import { WakeLockController } from './wake-lock.ts';

function applyThemeVariables(theme: ReturnType<typeof deriveTheme>): void {
  const root = document.documentElement.style;
  root.setProperty('--accent', toHex(theme.accent));
  const [pr, pg, pb] = theme.panel;
  root.setProperty(
    '--panel-bg',
    `rgba(${String(Math.round(pr * 255))}, ${String(Math.round(pg * 255))}, ${String(Math.round(pb * 255))}, 0.9)`,
  );
  root.setProperty('--text', toHex(theme.text));
  root.setProperty('--muted', toHex(theme.textMuted));
  root.setProperty('--s-top', toHex(theme.top));
  root.setProperty('--s-left', toHex(theme.left));
  root.setProperty('--s-right', toHex(theme.right));
  root.setProperty('--s-dark', toHex(theme.dark));
}

function showFatal(root: HTMLElement, message: string): void {
  root.replaceChildren(el('div', { class: 'fatal', attrs: { role: 'alert' }, text: message }));
}

/** Wires the store, the renderer, the loop, the panel and the background services together. */
export function startApp(root: HTMLElement): void {
  const settings = loadSettings();
  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const store = createAppStore(settings, reducedQuery.matches);
  const theme = new RenderTheme();
  const placement = new Placement();
  const input = new DomInputSource();
  const target: Target = { x: 0, y: 0, radius: 100 };

  // Set once everything they need exists. Callbacks that can fire earlier check for null.
  const late: { loop: FrameLoop | null; quality: QualityController | null } = {
    loop: null,
    quality: null,
  };
  let panelRight: () => number | null = () => null;
  let thumbsStale = true;

  const updatePlacement = (animate: boolean): void => {
    const s = store.get();
    computeTarget(
      target,
      viewport.width,
      viewport.height,
      s.size,
      s.panelOpen ? panelRight() : null,
    );
    placement.setTarget(target.x, target.y, target.radius, animate && !s.reducedMotion);
    late.loop?.markDirty();
  };

  let viewport: Viewport;
  try {
    viewport = new Viewport(root, {
      onResize: () => {
        updatePlacement(false);
        stage.syncBackgroundSize();
        late.quality?.disturb(performance.now());
        late.loop?.markDirty();
      },
      onContextLost: () => {
        thumbs.stopPreview();
      },
      onContextRestored: () => {
        stage.syncBackgroundSize();
        stage.rebake();
        thumbs.clear();
        thumbsStale = true;
        late.loop?.markDirty();
      },
    });
  } catch {
    showFatal(root, 'Project Illusion needs WebGL, which this browser could not start.');
    return;
  }
  const stage = new Stage(viewport, theme);
  const thumbs = new Thumbnails(viewport, stage, theme);

  // Theme: colours for the scenes and for the interface.
  const applyTheme = (): void => {
    const s = store.get();
    const derived = deriveTheme(s.hue, s.strength);
    theme.set(derived);
    applyThemeVariables(derived);
    late.loop?.markDirty();
  };
  applyTheme();
  store.subscribe((s) => `${String(s.hue)}|${String(s.strength)}`, applyTheme);

  // Saving: buttons on click, sliders on release. Previews never write.
  const commit = (patch: Partial<Settings>): void => {
    const release: Partial<AppState> = {};
    if (patch.objectSpeed !== undefined) release.objectHeld = false;
    if (patch.backgroundSpeed !== undefined) release.backgroundHeld = false;
    store.set({ ...patch, ...release });
    saveSettings(pickSettings(store.get()));
  };
  const preview = (patch: Partial<AppState>): void => {
    store.set(patch);
  };

  const fullscreen = new FullscreenController(store);
  const panelState = { refreshThumbnails: (): void => undefined };
  const panel = createPanel({
    store,
    thumbs,
    version: __APP_VERSION__,
    commit,
    preview,
    colourSettled: () => {
      thumbs.clear();
      if (store.get().panelOpen) panelState.refreshThumbnails();
      else thumbsStale = true;
    },
    toggleFullscreen: () => {
      fullscreen.toggle();
    },
    setPanelOpen: (open) => {
      if (store.get().panelOpen === open) return;
      store.set({ panelOpen: open });
      if (open) {
        if (thumbsStale) {
          thumbsStale = false;
          panel.refreshThumbnails();
        }
        panel.closeButton.focus({ preventScroll: true });
      } else {
        panel.burger.focus({ preventScroll: true });
      }
    },
  });
  panelState.refreshThumbnails = () => {
    panel.refreshThumbnails();
  };
  panelRight = () => panel.panel.getBoundingClientRect().right;
  root.append(panel.menu);

  // Panel: Esc, outside click and the close button all close it.
  const closePanel = (): void => {
    if (!store.get().panelOpen) return;
    store.set({ panelOpen: false });
    panel.burger.focus({ preventScroll: true });
  };
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && store.get().panelOpen) {
      e.preventDefault();
      closePanel();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (store.get().panelOpen && e.target instanceof Node && !panel.menu.contains(e.target)) {
      closePanel();
    }
  });
  store.subscribe(
    (s) => s.panelOpen,
    (open) => {
      panel.burger.toggleAttribute('inert', open);
      updatePlacement(true);
    },
  );
  store.subscribe(
    (s) => s.size,
    () => {
      updatePlacement(false);
    },
  );

  // Content follows the settings.
  store.subscribe(
    (s) => s.object,
    (id) => {
      stage.setObject(id);
      updatePlacement(false);
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.background,
    (id) => {
      stage.setBackground(id);
      late.loop?.markDirty();
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.hidden,
    () => late.loop?.markDirty(),
  );
  store.subscribe(
    (s) => s.spin,
    () => late.loop?.markDirty(),
  );
  store.subscribe(
    (s) => s.backgroundDirection,
    () => late.loop?.markDirty(),
  );
  store.subscribe(
    (s) => s.cursorReactions,
    (on) => {
      input.setCursorEnabled(on);
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.keyboardReactions,
    (on) => {
      input.setKeyboardEnabled(on);
    },
    { immediate: true },
  );

  // Reduced motion: both layers start stopped for the session. Saved speeds stay as they are.
  const applyReduced = (): void => {
    const on = reducedQuery.matches;
    document.documentElement.classList.toggle('reduce-motion', on);
    store.set({ reducedMotion: on, objectHeld: on, backgroundHeld: on });
  };
  document.documentElement.classList.toggle('reduce-motion', reducedQuery.matches);
  reducedQuery.addEventListener('change', applyReduced);

  // Loop, quality and the background services.
  const quality = new QualityController(store, viewport, stage);
  const loop = new FrameLoop(store, viewport, stage, placement, input, {
    onFrameSample: (dtMs, nowMs) => {
      quality.frameSample(dtMs, nowMs);
    },
    stepPreview: (dt) => thumbs.step(dt),
  });
  late.quality = quality;
  late.loop = loop;
  input.attach();
  quality.start(loop);
  updatePlacement(false);

  const poller = new SystemPoller((sample) => {
    quality.reading(sample.cpu, sample.memory, sample.power, performance.now());
  });
  store.subscribe(
    (s) => s.interval,
    (v) => {
      poller.setInterval(v);
    },
  );
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      loop.resetClock();
      quality.disturb(performance.now());
      loop.markDirty();
    }
  });

  new AutoHide(store, panel.burger).start();
  fullscreen.start();
  new WakeLockController(store).start();
  loop.start();
  poller.start(store.get().interval);
}
