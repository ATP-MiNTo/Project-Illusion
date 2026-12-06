import type { Plugin } from 'vite';
import { SYSTEM_PATH, createHandler } from './handler.ts';
import { SystemReader } from './reader.ts';

export { SYSTEM_PATH };

/** Serves `GET /api/system` from both the dev server and the preview server. */
export function systemHelper(): Plugin {
  const handler = createHandler(new SystemReader());
  return {
    name: 'project-illusion-system-helper',
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}
