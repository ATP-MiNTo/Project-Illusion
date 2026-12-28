import type { IncomingMessage, ServerResponse } from 'node:http';
import { send } from '../handler.ts';
import { checkRequest, isAppPath } from '../media/guard.ts';

/**
 * `GET /api/app` and the routes under it. Only the desktop app has a background mode, a tray and
 * a settings window, so here the state is always `{"available":false,"mode":"window",...}` with
 * every flag false, and the stream, the two mode switches, the settings opener and the choice,
 * overlay, shortcut and delete-data routes answer 404. The
 * routes exist so the page uses one contract in development and in the app, and the page shows no
 * app-mode control when `available` is false. They pass the same zero-trust checks as every
 * media request first, send no CORS headers, answer no preflight, read nothing and keep nothing.
 */
const STATE =
  '{"available":false,"mode":"window","fullscreenApp":false,"locked":false,"covered":false,"paused":false,"saver":false,"autostart":false,"shortcut":null,"shortcutActive":false,"screens":[],"span":false,"canSpan":false,"saverAvailable":false,"saverOn":false,"saverAfter":10,"saverLook":"same","seeThrough":0,"desktop":false}';

export function createAppHandler() {
  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    if (!isAppPath(req.url)) {
      next();
      return;
    }
    const verdict = checkRequest({
      method: req.method,
      url: req.url,
      headers: req.headers,
      rawHeaders: req.rawHeaders,
      port: req.socket.localPort,
    });
    if (!verdict.ok) {
      const text = {
        400: 'bad request',
        403: 'forbidden',
        404: 'not found',
        405: 'method not allowed',
      };
      send(res, verdict.status, JSON.stringify({ error: text[verdict.status] }), verdict.allow);
      return;
    }
    if (verdict.route.kind === 'app') {
      send(res, 200, STATE);
      return;
    }
    send(res, 404, '{"error":"not found"}');
  };
}
