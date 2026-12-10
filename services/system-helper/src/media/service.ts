import { MacMedia } from './macos.ts';
import { UNAVAILABLE } from './types.ts';
import type { MediaBackend } from './types.ts';
import { WindowsMedia } from './windows.ts';

/** Picks the backend for this system. Other systems report that media is not available. */
export function createMediaBackend(platform: NodeJS.Platform = process.platform): MediaBackend {
  if (platform === 'win32') return new WindowsMedia();
  if (platform === 'darwin') return new MacMedia();
  return {
    read: () => Promise.resolve({ ...UNAVAILABLE }),
    command: () => Promise.resolve(false),
    dispose: () => undefined,
  };
}
