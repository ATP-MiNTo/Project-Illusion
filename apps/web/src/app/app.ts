import { deriveTheme } from '@pi/colour';
import { DomInputSource } from '../input/input-source.ts';
import { followCustomModel } from '../objects/custom-model.ts';
import type { LookEntry, Settings } from '@pi/schema';
import {
  beginWelcome,
  loadLooks,
  loadSettings,
  watchLooks,
  watchSettings,
} from '../persistence/storage.ts';
import { QualityController } from '../quality/controller.ts';
import { MediaController } from '../media/media-controller.ts';
import { MediaPoller } from '../media/media-poller.ts';
import { NotifyController } from '../notify/notify-controller.ts';
import { NoticeReactions } from '../notify/reactions.ts';
import { SoundController } from '../sound/sound-controller.ts';
import { UpdateController } from '../update/update-controller.ts';
import { SystemPoller } from '../quality/system-poller.ts';
import { createAppStore } from '../store/state.ts';
import { ColourFx } from '../viewport/colour-fx.ts';
import { FrameLoop } from '../viewport/loop.ts';
import { Placement } from '../viewport/placement.ts';
import { Stage } from '../viewport/stage.ts';
import { RenderTheme } from '../viewport/theme.ts';
import { Thumbnails } from '../viewport/thumbnails.ts';
import { Viewport } from '../viewport/viewport.ts';
import { getAppSetup, openSettingsWindow, setAppMode } from './app-client.ts';
import { AutoHide } from './auto-hide.ts';
import { createCommitter } from './commit.ts';
import { el } from './dom.ts';
import { FullscreenController } from './fullscreen.ts';
import { computeTarget, freeLeft } from './layout.ts';
import type { Target } from './layout.ts';
import { createMusicBubble } from './music-bubble.ts';
import type { MusicBubble } from './music-bubble.ts';
import { createNoticeToast } from './notice-toast.ts';
import { createPanel } from './panel.ts';
import { MAIN_WALL, wallCap } from './screen-params.ts';
import type { WallParams } from './screen-params.ts';
import { WakeLockController } from './wake-lock.ts';
import { openWelcome } from './welcome.ts';
import { AppLink, WallpaperController, commandPatch } from './wallpaper.ts';

function showFatal(root: HTMLElement, message: string): void {
  root.replaceChildren(el('div', { class: 'fatal', attrs: { role: 'alert' }, text: message }));
}

/** `window`: the app as it always was. `background`: the wallpaper, with no controls. */
export type SceneView = 'window' | 'background' | 'saver';

/**
 * Wires the store, the renderer, the loop, the panel and the background services together. As the
 * wallpaper (`view` is `background`) it has no panel, music bubble, update dialog or fullscreen
 * control, it ignores the cursor and the keyboard (never saved), and it follows the app: the tray's
 * commands and pause, a locked screen, a full-screen app, battery and covering windows.
 *
 * The wallpaper window of another screen (`wallParams.screen` 1 to 7) only draws: it has no app
 * stream, update check, notice stream, sound capture, system poller or welcome, and never saves
 * anything. It follows the saved settings, or shows a preset's look over them (kept in memory
 * only). The app hides it while the main wallpaper is paused, and its loop stops with the page.
 *
 * The screensaver window (`view` is `saver`) draws like that too (no app stream, update check,
 * notice stream, sound capture, system poller, panel, music bubble or welcome), ignores the cursor
 * and the keyboard, never saves, shows the preset it was given over the saved settings and hides
 * the cursor. The window view stops its own loop while the screensaver shows.
 */
export function startApp(
  root: HTMLElement,
  view: SceneView = 'window',
  wallParams: WallParams = MAIN_WALL,
  saverLook: string | null = null,
): void {
  const saver = view === 'saver';
  const wall = view === 'background';
  const secondary = wall && wallParams.screen >= 1;
  // Only draws: no services of its own.
  const drawOnly = secondary || saver;
  // The preset this screen shows (secondary windows only), or null for the saved settings. A
  // preset that no longer exists means the same look as the main screen, for good.
  let lookId: string | null = secondary ? wallParams.look : saver ? saverLook : null;
  const withLook = (base: Settings, looks: readonly LookEntry[] = loadLooks()): Settings => {
    if (lookId === null) return base;
    const entry = looks.find((e) => e.id === lookId);
    if (!entry) {
      lookId = null;
      return base;
    }
    return { ...base, ...entry.look };
  };
  // Decided first of all: the update check stores a key of its own, which would hide a first run.
  const welcome = !wall && !saver && beginWelcome();
  const settings = withLook(loadSettings());
  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const store = createAppStore(settings, reducedQuery.matches);
  const theme = new RenderTheme();
  const placement = new Placement();
  const input = new DomInputSource();
  if (wall || saver) document.documentElement.classList.add('wallpaper');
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
          stage.releaseTargets();
          thumbs?.stopPreview();
        },
        onContextRestored: () => {
          stage.syncBackgroundSize();
          stage.rebake();
          thumbs?.contextRestored();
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
  // The wallpaper has no menu, so no tiles.
  const thumbs = wall || saver ? null : new Thumbnails(viewport, stage, theme);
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

  const { commit, preview } = createCommitter(store);
  /**
   * The app's one stream (tray commands, and in the wallpaper also what it detects). The main
   * window opens it in either mode, once; the settings window never does.
   */
  const startAppLink = (): void => {
    new AppLink(store, (command) => {
      commit(commandPatch(command, store.get()));
    }).start();
  };
  const fullscreen = wall || saver ? null : new FullscreenController(store);
  const updates = new UpdateController(store, true);
  const panel = thumbs
    ? createPanel({
        store,
        thumbs,
        version: __APP_VERSION__,
        app: {
          setMode: (mode) => {
            void setAppMode(mode);
          },
          openSettings: () => {
            void openSettingsWindow();
          },
        },
        host: 'panel',
        commit,
        preview,
        // Object tiles stand on the background's darkest colour, so a background change redraws
        // them too. The queue holds each tile once, so a change of both layers marks each once.
        colourSettled: (layer) => {
          thumbs.invalidate('object');
          if (layer !== 'object') thumbs.invalidate('background');
        },
        toggleFullscreen: () => {
          fullscreen?.toggle();
        },
        updates,
        setPanelOpen: (open) => {
          if (!panel || store.get().panelOpen === open) return;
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
      })
    : null;
  if (panel) {
    panelRight = () => panel.restingRight();
    root.append(panel.menu);

    // Panel: Esc, outside click and the close button all close it.
    const closePanel = (): void => {
      if (!store.get().panelOpen) return;
      store.set({ panelOpen: false });
      panel.burger.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented && store.get().panelOpen) {
        e.preventDefault();
        closePanel();
      }
    });
    document.addEventListener('pointerdown', (e) => {
      const t = e.target;
      // A dialog standing over the page is part of the menu.
      if (t instanceof Element && t.closest('dialog')) return;
      if (store.get().panelOpen && t instanceof Node && !panel.menu.contains(t)) {
        closePanel();
      }
    });
    // Queued tiles are drawn only after the panel's opening transition (a draw can compile a
    // shader and stall a frame). `transitionend` on the clip-path ends the wait, and a timer does
    // it where that never fires (reduced motion, a hidden tab). The wait is a little over the
    // 320 ms slide.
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
    // The studio is wider than Home: the object moves to the free part of the screen again.
    store.subscribe(
      (s) => s.view,
      () => {
        if (store.get().panelOpen) updatePlacement(true);
      },
    );
    // The app-mode controls need to know whether this is the desktop app. In the desktop app the
    // window also opens the app stream (the tray's Next object and Next background).
    void getAppSetup().then((setup) => {
      if (!setup) return;
      const { info, startup } = setup;
      store.set({ appAvailable: info.available, appMode: info.mode, appDesktop: startup.desktop });
      if (startup.desktop) {
        startAppLink();
      }
    });
  }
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
  // Your own model: read once, then followed. What shows it is made again.
  store.subscribe(
    (s) => s.modelRevision,
    () => {
      stage.modelChanged();
      thumbs?.modelChanged();
      updatePlacement(false);
    },
  );
  followCustomModel(store);
  // One subscription for both: a preset that changes the two builds the background once.
  store.subscribe(
    (s) => `${s.background}|${String(s.enchant)}`,
    () => {
      const s = store.get();
      stage.setBackground(s.background, s.enchant);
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
    (s) => `${String(s.cubeSpin)}|${String(s.wheelSpin)}|${String(s.floating)}`,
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
    (s) => s.finish,
    (finish) => {
      stage.setFinish(finish);
      late.loop?.markDirty();
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.dustDetail,
    (detail) => {
      stage.setDustDetail(detail);
      late.loop?.markDirty();
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.reflection,
    (reflection) => {
      stage.setReflection(reflection / 100);
      late.loop?.markDirty();
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.aura,
    (on) => {
      stage.setAura(on);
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
    // The wallpaper never reacts to the cursor or the keyboard (the saved settings stay).
    (s) => s.cursorReactions && !wall && !saver,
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
    (s) => s.keyboardReactions && !wall && !saver,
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
    onSlowEnd: (nowMs) => {
      // The graphics card may need a moment to speed up again: take no samples yet.
      quality.disturb(nowMs);
    },
    stepPreview: (dt) => thumbs?.step(dt, store.get().panelOpen && panelSettled) ?? false,
  });
  late.quality = quality;
  late.loop = loop;
  input.attach();
  quality.start(loop);
  // Auto stays at High (Medium with three or more windows) behind the desktop icons. Runtime only.
  if (wall) quality.capAt(wallCap(wallParams.screens));
  // The screensaver is the only window then: High at most, like a wallpaper.
  if (saver) quality.capAt(wallCap(1));
  updatePlacement(false);

  const poller = new SystemPoller((sample) => {
    quality.reading(sample.cpu, sample.memory, sample.power, performance.now());
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      loop.resetClock();
      quality.disturb(performance.now());
      loop.markDirty();
    }
  });

  // Music bubble: fed by its own poller, which runs only while the bubble is on and the tab is
  // visible. State goes to the store; the bubble reacts to store changes only. The wallpaper has
  // no bubble and no poller.
  let bubbleHide: AutoHide | null = null;
  if (!wall && !saver) {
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
    bubbleHide = new AutoHide(store, bubble.root, (s) => s.bubbleAutoHide && s.showBubble);
  }
  if (!drawOnly) sound.start();

  // Notices from HomeBase: a toast, and a short reaction in the background. Timers and store
  // changes only; nothing here runs in the frame loop.
  if (!drawOnly) {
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
  }

  if (panel) new AutoHide(store, panel.burger, (s) => s.autoHide && !s.panelOpen).start();
  if (bubbleHide) {
    const hide = bubbleHide;
    hide.start();
    // A bubble that comes back (a song starts) shows itself before it may fade again.
    store.subscribe(
      (s) => s.mediaActive && s.mediaAvailable,
      () => {
        hide.nudge();
      },
    );
  }
  fullscreen?.start();
  // The main wallpaper has no lock of its own: it only tells the app what is wanted.
  if (!drawOnly) {
    new WakeLockController(store, wall).start();
    updates.start();
    poller.start();
  }
  if (drawOnly) {
    // Another screen's window or the screensaver: the app hides the first while the main
    // wallpaper is paused, and a hidden page draws nothing.
    const follow = (): void => {
      if (document.hidden) {
        loop.stop();
        return;
      }
      loop.resetClock();
      loop.markDirty();
      loop.start();
    };
    document.addEventListener('visibilitychange', follow);
    follow();
  } else if (wall) {
    // The app's stream: tray commands (a saved change) and the detected states that pause or slow
    // the loop. The loop starts here unless the plan says paused.
    startAppLink();
    new WallpaperController(store, loop, quality).start();
  } else {
    loop.start();
    // The screensaver covers the window: nothing draws behind it, and the loop starts again when
    // it closes. Subscription only; the stream that reports it is opened with the panel.
    store.subscribe(
      (s) => s.appSaver,
      (showing) => {
        if (showing) {
          loop.stop();
          return;
        }
        loop.resetClock();
        loop.markDirty();
        loop.start();
      },
    );
  }
  // Prepare the thumbnail tiles in idle time, so the first menu open has little left to do.
  thumbs?.warmUp();

  // Another window saved a setting (the settings window): take it, and do not save it again.
  watchSettings((next) => {
    store.set(withLook(next));
  });
  if (drawOnly) {
    // A preset that changes shows at once; one that is deleted gives way to the saved settings.
    watchLooks((looks) => {
      if (lookId === null) return;
      store.set(withLook(loadSettings(), looks));
    });
  }

  // The first run only: the welcome, over the scene.
  if (welcome) {
    void openWelcome({
      store,
      version: __APP_VERSION__,
      preview,
      commit,
      looksChanged: () => {
        thumbs?.invalidate('object');
        thumbs?.invalidate('background');
      },
      setMode: setAppMode,
    });
  }
}
