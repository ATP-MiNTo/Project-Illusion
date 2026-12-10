import { AUDIO_OK, unavailable } from './types.ts';
import type { AudioBackend, AudioSink } from './types.ts';
import { ChildAudio } from './capture.ts';
import { launchMac, probeMac } from './macos.ts';
import { launchWindows } from './windows.ts';

/** Picks the capture for this system. Other systems report that audio is not available. */
export function createAudioBackend(platform: NodeJS.Platform = process.platform): AudioBackend {
  if (platform === 'win32') {
    return new ChildAudio({ probe: () => Promise.resolve(AUDIO_OK), launch: launchWindows });
  }
  if (platform === 'darwin') return new ChildAudio({ probe: probeMac, launch: launchMac });
  return {
    availability: () => Promise.resolve(unavailable('unsupported')),
    open: (sink: AudioSink) => {
      sink.end();
      return { close: () => undefined };
    },
    dispose: () => undefined,
  };
}
