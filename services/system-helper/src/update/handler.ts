import type { IncomingMessage, ServerResponse } from 'node:http';
import { send } from '../handler.ts';
import { checkRequest, isUpdatePath } from '../media/guard.ts';

/**
 * `GET /api/update`, `POST /api/update/check`, `/download`, `/defer`, `/install` and `/seen`: only
 * the desktop app updates itself, so here the state and the check answer `{"supported":false}`,
 * download, defer and install are refused with 409 and "seen" answers 204. The routes exist so the page uses one contract in development and in the app,
 * and the page shows no update control when `supported` is false. They pass the same zero-trust
 * checks as every media request first, send no CORS headers, answer no preflight, read nothing
 * and reach no network.
 */
export function createUpdateHandler() {
  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    if (!isUpdatePath(req.url)) {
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
    switch (verdict.route.kind) {
      case 'update':
      case 'update-check':
        send(res, 200, '{"supported":false}');
        return;
      case 'update-install':
      case 'update-download':
      case 'update-defer':
        send(res, 409, '{"ok":false}');
        return;
      case 'update-seen':
        res.statusCode = 204;
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.end();
        return;
      default:
        send(res, 404, '{"error":"not found"}');
    }
  };
}
