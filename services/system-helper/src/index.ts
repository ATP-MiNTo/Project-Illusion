import type { Plugin } from 'vite';
import { SYSTEM_PATH, createHandler } from './handler.ts';
import { createMediaHandler } from './media/handler.ts';
import { createMediaBackend } from './media/service.ts';
import { SystemReader } from './reader.ts';

export { SYSTEM_PATH };

interface Closable {
  once(event: 'close', listener: () => void): unknown;
}

/**
 * Serves `GET /api/system` and the media endpoints (`GET /api/media`, `POST /api/media/<action>`)
 * from both the dev server and the preview server.
 */
export function systemHelper(): Plugin {
  const handler = createHandler(new SystemReader());
  const media = createMediaBackend();
  const mediaHandler = createMediaHandler(media);
  const closeWith = (httpServer: Closable | null): void => {
    httpServer?.once('close', () => {
      media.dispose();
    });
  };
  return {
    name: 'project-illusion-system-helper',
    configureServer(server) {
      server.middlewares.use(handler);
      server.middlewares.use(mediaHandler);
      closeWith(server.httpServer);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
      server.middlewares.use(mediaHandler);
      closeWith(server.httpServer);
    },
  };
}
