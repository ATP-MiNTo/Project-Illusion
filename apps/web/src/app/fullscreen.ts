import type { AppStore } from '../store/state.ts';

/** Fullscreen from a click. Refusal is shown, never thrown. */
export class FullscreenController {
  constructor(private readonly store: AppStore) {}

  start(): void {
    document.addEventListener('fullscreenchange', () => {
      this.store.set({ fullscreen: document.fullscreenElement !== null });
    });
  }

  toggle(): void {
    const done = (): void => {
      this.store.set({ fullscreenNote: '' });
    };
    const refused = (): void => {
      this.store.set({ fullscreenNote: 'Fullscreen was refused by the browser.' });
    };
    try {
      if (document.fullscreenElement) {
        document.exitFullscreen().then(done, refused);
      } else {
        document.documentElement.requestFullscreen().then(done, refused);
      }
    } catch {
      refused();
    }
  }
}
