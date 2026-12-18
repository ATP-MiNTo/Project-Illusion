import type { IncomingMessage, ServerResponse } from 'node:http';
import { send } from '../handler.ts';
import { checkRequest, isWakePath } from '../media/guard.ts';

/**
 * `GET /api/wake`, `POST /api/wake/on` and `POST /api/wake/off`: whether the helper itself keeps
 * the display awake. Only the desktop app does (a macOS power assertion), so here every answer is
 * `{"held":false}` and the two switch routes do nothing. The route exists so
 * the page uses one contract in development and in the app. It passes the same zero-trust checks
 * as every media request first, sends no CORS headers, answers no preflight and reads nothing.
 */
export function createWakeHandler() {
  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    if (!isWakePath(req.url)) {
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
    const kind = verdict.route.kind;
    if (kind !== 'wake' && kind !== 'wake-on' && kind !== 'wake-off') {
      send(res, 404, '{"error":"not found"}');
      return;
    }
    send(res, 200, '{"held":false}');
  };
}
