import { deriveTheme } from '@pi/colour';
import type { Settings } from '@pi/schema';
import { DomInputSource } from '../input/input-source.ts';
import { loadSettings, saveSettings } from '../persistence/storage.ts';
import { QualityController } from '../quality/controller.ts';
import { MediaController } from '../media/media-controller.ts';
import { MediaPoller } from '../media/media-poller.ts';
import { NotifyController } from '../notify/notify-controller.ts';
import { NoticeReactions } from '../notify/reactions.ts';
import { SoundController } from '../sound/sound-controller.ts';
import { UpdateController } from '../update/update-controller.ts';
import { SystemPoller } from '../quality/system-poller.ts';
import { createAppStore, pickSettings } from '../store/state.ts';
import type { AppState } from '../store/state.ts';
import { ColourFx } from '../viewport/colour-fx.ts';
import { FrameLoop } from '../viewport/loop.ts';
import { Placement } from '../viewport/placement.ts';
import { Stage } from '../viewport/stage.ts';
import { RenderTheme } from '../viewport/theme.ts';
import { Thumbnails } from '../viewport/thumbnails.ts';
import { Viewport } from '../viewport/viewport.ts';
import { AutoHide } from './auto-hide.ts';
import { el } from './dom.ts';
import { FullscreenController } from './fullscreen.ts';
import { computeTarget, freeLeft } from './layout.ts';
import type { Target } from './layout.ts';
import { createMusicBubble } from './music-bubble.ts';
import type { MusicBubble } from './music-bubble.ts';
import { createNoticeToast } from './notice-toast.ts';
import { createPanel } from './panel.ts';
import { WakeLockController } from './wake-lock.ts';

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
  const late: {
    loop: FrameLoop | null;
    quality: QualityController | null;
    bubble: MusicBubble | null;
  } = {
    loop: null,
    quality: null,
    bubble: null,
  };
  let panelRight: () => number | null = () => null;
  let thumbsStale = true;

  const updatePlacement = (animate: boolean): void => {
    const s = store.get();
    // One read of the panel edge feeds both the object and the music bubble.
    const right = s.panelOpen ? panelRight() : null;
    computeTarget(target, viewport.width, viewport.height, s.size, right);
    const slide = animate && !s.reducedMotion;
    placement.setTarget(target.x, target.y, target.radius, slide);
    late.bubble?.setFreeLeft(right === null ? 0 : freeLeft(viewport.width, right), slide);
    late.loop?.markDirty();
  };

  let viewport: Viewport;
  try {
    viewport = new Viewport(
      root,
      {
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
          thumbs.contextRestored();
          late.loop?.markDirty();
        },
      },
      // Only a saved Ultra asks for the high performance card, so laptops keep the other one asleep.
      settings.quality === 'ultra',
    );
  } catch {
    showFatal(root, 'Project Illusion needs WebGL, which this browser could not start.');
    return;
  }
  const fx = new ColourFx();
  fx.reset(settings);
  const stage = new Stage(viewport, theme, fx);
  const thumbs = new Thumbnails(viewport, stage, theme);
  /** True once the open panel has finished its opening transition: queued thumbnails may draw. */
  let panelSettled = false;

  // Theme: colours for the scenes only. The object roles come from the object colour and the
  // background roles from the background colour. The scenes shift the base colour in the shaders;
  // the panel has its own fixed neutral look and never follows any of this.
  const applyTheme = (): void => {
    const s = store.get();
    theme.set(
      deriveTheme(
        { hue: s.objectHue, strength: s.objectStrength },
        { hue: s.backgroundHue, strength: s.backgroundStrength },
      ),
    );
    late.loop?.markDirty();
  };
  applyTheme();
  store.subscribe(
    (s) =>
      `${String(s.objectHue)}|${String(s.objectStrength)}|${String(s.backgroundHue)}|${String(s.backgroundStrength)}`,
    applyTheme,
  );

  // Saving: buttons on click, sliders on release. Previews never write.
  const commit = (patch: Partial<Settings>): void => {
    const release: Partial<AppState> = {};
    if (patch.objectSpeed !== undefined) release.objectHeld = false;
    if (patch.backgroundSpeed !== undefined) release.backgroundHeld = false;
    if (patch.objectColourSpeed !== undefined) release.objectColourHeld = false;
    if (patch.backgroundColourSpeed !== undefined) release.backgroundColourHeld = false;
    store.set({ ...patch, ...release });
    saveSettings(pickSettings(store.get()));
  };
  const preview = (patch: Partial<AppState>): void => {
    store.set(patch);
  };

  const fullscreen = new FullscreenController(store);
  const updates = new UpdateController(store);
  const panel = createPanel({
    store,
    thumbs,
    version: __APP_VERSION__,
    commit,
    preview,
    // Object tiles stand on the background's darkest colour, so a background change redraws
    // them too. The queue holds each tile once, so a change of both layers marks each once.
    colourSettled: (layer) => {
      thumbs.invalidate('object');
      if (layer !== 'object') thumbs.invalidate('background');
    },
    toggleFullscreen: () => {
      fullscreen.toggle();
    },
    installUpdate: () => {
      void updates.install();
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
  // Queued tiles are drawn only after the panel's opening transition (a draw can compile a shader
  // and stall a frame). `transitionend` on the clip-path ends the wait, and a timer does it where
  // that never fires (reduced motion, a hidden tab). The wait is a little over the 320 ms slide.
  const SETTLE_FALLBACK_MS = 400;
  let settleTimer = 0;
  const settlePanel = (): void => {
    window.clearTimeout(settleTimer);
    panelSettled = true;
  };
  panel.panel.addEventListener('transitionend', (e) => {
    if (e.target === panel.panel && e.propertyName === 'clip-path' && store.get().panelOpen) {
      settlePanel();
    }
  });
  store.subscribe(
    (s) => s.panelOpen,
    (open) => {
      panel.burger.toggleAttribute('inert', open);
      updatePlacement(true);
      window.clearTimeout(settleTimer);
      panelSettled = false;
      if (open) settleTimer = window.setTimeout(settlePanel, SETTLE_FALLBACK_MS);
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
    (s) => `${String(s.cubeSpin)}|${String(s.floating)}`,
    () => late.loop?.markDirty(),
  );
  store.subscribe(
    (s) =>
      `${String(s.breatheObject)}|${String(s.breatheBackground)}|${String(s.rainbowObject)}|${String(s.rainbowBackground)}|${String(s.objectColourSpeed)}|${String(s.backgroundColourSpeed)}`,
    () => late.loop?.markDirty(),
  );
  store.subscribe(
    (s) => s.whiteDwarf,
    (on) => {
      stage.setWhiteDwarf(on);
      late.loop?.markDirty();
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.gravity,
    (on) => {
      stage.setGravity(on);
      late.loop?.markDirty();
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.cursorReactions,
    (on) => {
      input.setCursorEnabled(on);
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.soundFrequency,
    (on) => {
      input.setBeatsEnabled(on);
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

  // Reduced motion: all five clocks start stopped for the session, and the colour goes back to
  // the base colour. Saved speeds stay as they are.
  const applyReduced = (): void => {
    const on = reducedQuery.matches;
    document.documentElement.classList.toggle('reduce-motion', on);
    store.set({
      reducedMotion: on,
      objectHeld: on,
      backgroundHeld: on,
      objectColourHeld: on,
      backgroundColourHeld: on,
    });
    if (on) {
      fx.reset(store.get());
      late.loop?.markDirty();
    }
  };
  document.documentElement.classList.toggle('reduce-motion', reducedQuery.matches);
  reducedQuery.addEventListener('change', applyReduced);

  // Loop, quality and the background services.
  const quality = new QualityController(store, viewport, stage);
  const sound = new SoundController(store);
  const loop = new FrameLoop(store, viewport, stage, placement, input, sound, {
    onFrameSample: (dtMs, nowMs) => {
      quality.frameSample(dtMs, nowMs);
    },
    stepPreview: (dt) => thumbs.step(dt, store.get().panelOpen && panelSettled),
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

  // Music bubble: fed by its own poller, which runs only while the bubble is on and the tab is
  // visible. State goes to the store; the bubble reacts to store changes only.
  const mediaPoller = new MediaPoller((m) => {
    store.set({
      mediaAvailable: m.available,
      mediaActive: m.active,
      mediaPlaying: m.playing,
      mediaTitle: m.title,
      mediaArtist: m.artist,
      mediaApp: m.app,
      mediaPosition: m.position,
      mediaDuration: m.duration,
      mediaCanSeek: m.canSeek,
    });
  });
  const bubble = createMusicBubble(store, new MediaController(store, mediaPoller));
  root.append(bubble.root);
  late.bubble = bubble;
  store.subscribe(
    (s) => s.showBubble,
    (on) => {
      mediaPoller.setEnabled(on);
    },
    { immediate: true },
  );
  mediaPoller.start();
  sound.start();

  // Notices from HomeBase: a toast, and a short reaction in the background. Timers and store
  // changes only; nothing here runs in the frame loop.
  const toast = createNoticeToast();
  root.append(toast.root, toast.liveRegion);
  const reactions = new NoticeReactions(input, () => {
    loop.markDirty();
  });
  const notify = new NotifyController(store, (notice) => {
    toast.show(notice);
    if (store.get().notificationReactions) reactions.play(notice.type);
  });
  store.subscribe(
    (s) => s.notifications,
    (on) => {
      if (!on) {
        toast.clear();
        reactions.cancel();
      }
    },
  );
  notify.start();

  new AutoHide(store, panel.burger, (s) => s.autoHide && !s.panelOpen).start();
  const bubbleHide = new AutoHide(store, bubble.root, (s) => s.bubbleAutoHide && s.showBubble);
  bubbleHide.start();
  // A bubble that comes back (a song starts) shows itself before it may fade again.
  store.subscribe(
    (s) => s.mediaActive && s.mediaAvailable,
    () => {
      bubbleHide.nudge();
    },
  );
  fullscreen.start();
  new WakeLockController(store).start();
  updates.start();
  loop.start();
  poller.start(store.get().interval);
  // Prepare the thumbnail tiles in idle time, so the first menu open has little left to do.
  thumbs.warmUp();
}
