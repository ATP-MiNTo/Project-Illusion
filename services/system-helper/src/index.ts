import type { Plugin } from 'vite';
import { createAppHandler } from './app/handler.ts';
import { createAudioHandler } from './audio/handler.ts';
import { createAudioBackend } from './audio/service.ts';
import { SYSTEM_PATH, createHandler } from './handler.ts';
import { createNotifyHandler } from './notify/handler.ts';
import { NoticeHub } from './notify/hub.ts';
import { isValidToken } from './notify/signature.ts';
import { createWebhookHandler } from './notify/webhook.ts';
import { createUpdateHandler } from './update/handler.ts';
import { createWakeHandler } from './wake/handler.ts';
import { createMediaHandler } from './media/handler.ts';
import { createMediaBackend } from './media/service.ts';
import { SystemReader } from './reader.ts';

export { SYSTEM_PATH };

interface Closable {
  once(event: 'close', listener: () => void): unknown;
}

/**
 * Serves `GET /api/system`, the media endpoints (`GET /api/media`, `POST /api/media/<action>`)
 * the audio endpoints (`GET /api/audio`, `GET /api/audio/stream`), `GET /api/wake` (always
 * `{"held":false}`: only the desktop app holds a power assertion), the update routes (always
 * `{"supported":false}`: only the desktop app updates itself), `GET /api/app` (always
 * `{"available":false,...}`: only the desktop app has a background mode, an overlay and a
 * shortcut), the notice endpoints for the
 * page (`GET /api/notify`, `GET /api/notify/stream`) and HomeBase's signed `POST /homebase/notify`
 * from both the dev server and the preview server.
 */
export function systemHelper(): Plugin {
  const handler = createHandler(new SystemReader());
  const media = createMediaBackend();
  const mediaHandler = createMediaHandler(media);
  const audio = createAudioBackend();
  const audioHandler = createAudioHandler(audio);
  const wakeHandler = createWakeHandler();
  const updateHandler = createUpdateHandler();
  const appHandler = createAppHandler();
  // HomeBase sets the token for this run. It is read once, never logged and never sent anywhere.
  const rawToken = process.env.HOMEBASE_HUB_TOKEN;
  const token = isValidToken(rawToken) ? rawToken : null;
  const hub = new NoticeHub(Date.now);
  const webhook = createWebhookHandler({ token, hub, now: Date.now });
  const notify = createNotifyHandler(hub, token !== null);
  // The capture child also ends when this process does, whatever way it ends.
  process.once('exit', () => {
    audio.dispose();
    notify.dispose();
  });
  const closeWith = (httpServer: Closable | null): void => {
    httpServer?.once('close', () => {
      media.dispose();
      audio.dispose();
      notify.dispose();
    });
  };
  return {
    name: 'project-illusion-system-helper',
    configureServer(server) {
      server.middlewares.use(handler);
      server.middlewares.use(mediaHandler);
      server.middlewares.use(audioHandler);
      server.middlewares.use(wakeHandler);
      server.middlewares.use(updateHandler);
      server.middlewares.use(appHandler);
      server.middlewares.use(webhook);
      server.middlewares.use(notify);
      closeWith(server.httpServer);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
      server.middlewares.use(mediaHandler);
      server.middlewares.use(audioHandler);
      server.middlewares.use(wakeHandler);
      server.middlewares.use(updateHandler);
      server.middlewares.use(appHandler);
      server.middlewares.use(webhook);
      server.middlewares.use(notify);
      closeWith(server.httpServer);
    },
  };
}
