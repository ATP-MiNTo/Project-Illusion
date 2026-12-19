import { BACKGROUND_IDS, OBJECT_IDS } from '@pi/schema';
import type { BackgroundId, ObjectId } from '@pi/schema';
import type { Power } from '@pi/quality';
import type { QualityController } from '../quality/controller.ts';
import type { AppState, AppStore } from '../store/state.ts';
import type { FrameLoop } from '../viewport/loop.ts';
import { AppStream } from './app-client.ts';
import type { AppCommand, AppEvent } from './app-client.ts';

/** The frame rate while a window covers the desktop and "Slow down" is on. */
export const SLOW_FPS = 10;
const BACKOFF_START_MS = 2000;
const BACKOFF_MAX_MS = 30_000;

export interface WallpaperInputs {
  readonly locked: boolean;
  readonly appPaused: boolean;
  readonly appSaver: boolean;
  readonly fullscreenApp: boolean;
  readonly covered: boolean;
  readonly power: Power;
  readonly bgPauseFullscreen: boolean;
  readonly bgPauseBattery: boolean;
  readonly bgSlowCovered: boolean;
}

export interface WallpaperPlan {
  /** The frame loop is stopped. */
  readonly paused: boolean;
  /** The frame rate is held low (never while paused). */
  readonly slow: boolean;
}

/**
 * What the wallpaper does with what the app reports and the settings. Always paused while the
 * screen is locked, the screensaver shows or the tray's Pause is on; paused for a full-screen app or on battery only when
 * those settings are on; slowed while a window covers the desktop when that setting is on.
 */
export function planWallpaper(i: WallpaperInputs): WallpaperPlan {
  const paused =
    i.locked ||
    i.appPaused ||
    i.appSaver ||
    (i.fullscreenApp && i.bgPauseFullscreen) ||
    (i.power === 'battery' && i.bgPauseBattery);
  return { paused, slow: !paused && i.covered && i.bgSlowCovered };
}

function inputsOf(s: Readonly<AppState>): WallpaperInputs {
  return {
    locked: s.appLocked,
    appPaused: s.appPaused,
    appSaver: s.appSaver,
    fullscreenApp: s.appFullscreenApp,
    covered: s.appCovered,
    power: s.power,
    bgPauseFullscreen: s.bgPauseFullscreen,
    bgPauseBattery: s.bgPauseBattery,
    bgSlowCovered: s.bgSlowCovered,
  };
}

/** The id after `current` in `ids`, wrapping at the end. An unknown id gives the first. */
export function nextInOrder<T extends string>(ids: readonly T[], current: T): T {
  const at = ids.indexOf(current);
  return ids[(at + 1) % ids.length] ?? current;
}

/**
 * Stops the frame loop while the plan says paused and starts it again (with a fresh clock and one
 * redraw) when it no longer does; holds the frame rate low while the plan says slow. Changes only
 * on a change of the plan, never per frame.
 */
export class WallpaperController {
  private running = false;

  constructor(
    private readonly store: AppStore,
    private readonly loop: FrameLoop,
    private readonly quality: QualityController,
  ) {}

  /** Applies the plan now and follows it from then on. Starts the loop unless it is paused. */
  start(): void {
    this.store.subscribe(
      (s) => {
        const plan = planWallpaper(inputsOf(s));
        return `${String(plan.paused)}|${String(plan.slow)}`;
      },
      () => {
        this.apply();
      },
    );
    this.apply();
  }

  private apply(): void {
    const plan = planWallpaper(inputsOf(this.store.get()));
    this.store.set({ wallPaused: plan.paused });
    this.loop.setSlowCap(plan.slow ? SLOW_FPS : 0);
    if (plan.paused) {
      if (this.running) {
        this.running = false;
        this.loop.stop();
      }
      return;
    }
    if (!this.running) {
      this.running = true;
      this.loop.resetClock();
      this.loop.markDirty();
      this.quality.disturb(performance.now());
      this.loop.start();
    }
  }
}

/**
 * Holds the one app stream open (the main window, in window and in background mode; never the
 * settings window): state lines go to the store, commands to
 * `onCommand`. A dropped stream is opened again after 2, 4, 8 s and so on up to 30 s, and what it
 * reported is cleared meanwhile, so the wallpaper never stays paused by a stale reading.
 */
export class AppLink {
  private readonly stream: AppStream;
  private retryTimer = 0;
  private backoff = BACKOFF_START_MS;

  constructor(
    private readonly store: AppStore,
    private readonly onCommand: (command: AppCommand) => void,
  ) {
    this.stream = new AppStream({
      onEvent: (event) => {
        this.handle(event);
      },
      onEnd: (opened) => {
        this.store.set({
          appFullscreenApp: false,
          appLocked: false,
          appCovered: false,
          appPaused: false,
          appSaver: false,
        });
        window.clearTimeout(this.retryTimer);
        this.retryTimer = window.setTimeout(
          () => {
            this.retryTimer = 0;
            this.stream.start();
          },
          opened ? BACKOFF_START_MS : this.backoff,
        );
        if (!opened) this.backoff = Math.min(this.backoff * 2, BACKOFF_MAX_MS);
      },
    });
  }

  start(): void {
    this.stream.start();
  }

  private handle(event: AppEvent): void {
    this.backoff = BACKOFF_START_MS;
    if (event.kind === 'command') {
      this.onCommand(event.command);
      return;
    }
    const i = event.info;
    this.store.set({
      appAvailable: i.available,
      appMode: i.mode,
      appFullscreenApp: i.fullscreenApp,
      appLocked: i.locked,
      appCovered: i.covered,
      appPaused: i.paused,
      appSaver: i.saver,
    });
  }
}

/** The commit that a tray command makes: the next object or background, in registry order. */
export function commandPatch(
  command: AppCommand,
  s: Readonly<AppState>,
): { object: ObjectId } | { background: BackgroundId } {
  return command === 'next-object'
    ? { object: nextInOrder(OBJECT_IDS, s.object) }
    : { background: nextInOrder(BACKGROUND_IDS, s.background) };
}
