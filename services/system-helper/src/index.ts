import type { Plugin } from 'vite';
import { createAudioHandler } from './audio/handler.ts';
import { createAudioBackend } from './audio/service.ts';
import { SYSTEM_PATH, createHandler } from './handler.ts';
import { createMediaHandler } from './media/handler.ts';
import { createMediaBackend } from './media/service.ts';
import { SystemReader } from './reader.ts';

export { SYSTEM_PATH };

interface Closable {
  once(event: 'close', listener: () => void): unknown;
}

/**
 * Serves `GET /api/system`, the media endpoints (`GET /api/media`, `POST /api/media/<action>`)
 * and the audio endpoints (`GET /api/audio`, `GET /api/audio/stream`) from both the dev server
 * and the preview server.
 */
export function systemHelper(): Plugin {
  const handler = createHandler(new SystemReader());
  const media = createMediaBackend();
  const mediaHandler = createMediaHandler(media);
  const audio = createAudioBackend();
  const audioHandler = createAudioHandler(audio);
  // The capture child also ends when this process does, whatever way it ends.
  process.once('exit', () => {
    audio.dispose();
  });
  const closeWith = (httpServer: Closable | null): void => {
    httpServer?.once('close', () => {
      media.dispose();
      audio.dispose();
    });
  };
  return {
    name: 'project-illusion-system-helper',
    configureServer(server) {
      server.middlewares.use(handler);
      server.middlewares.use(mediaHandler);
      server.middlewares.use(audioHandler);
      closeWith(server.httpServer);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
      server.middlewares.use(mediaHandler);
      server.middlewares.use(audioHandler);
      closeWith(server.httpServer);
    },
  };
}
