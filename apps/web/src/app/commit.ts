import type { Settings } from '@pi/schema';
import { saveSettings } from '../persistence/storage.ts';
import type { AppState, AppStore } from '../store/state.ts';

export interface Committer {
  /** Sets state and saves the changed keys. For buttons, and for sliders at the end of a drag. */
  readonly commit: (patch: Partial<Settings>) => void;
  /** Sets state without saving. For the live preview while a slider is dragged. */
  readonly preview: (patch: Partial<AppState>) => void;
}

/**
 * Saving: buttons on click, sliders on release. Previews never write. A saved speed also lets go
 * of the reduced-motion hold on its layer. Only the changed keys are written.
 */
export function createCommitter(store: AppStore): Committer {
  return {
    commit: (patch) => {
      const release: Partial<AppState> = {};
      if (patch.objectSpeed !== undefined) release.objectHeld = false;
      if (patch.backgroundSpeed !== undefined) release.backgroundHeld = false;
      if (patch.objectColourSpeed !== undefined) release.objectColourHeld = false;
      if (patch.backgroundColourSpeed !== undefined) release.backgroundColourHeld = false;
      store.set({ ...patch, ...release });
      saveSettings(patch);
    },
    preview: (patch) => {
      store.set(patch);
    },
  };
}
