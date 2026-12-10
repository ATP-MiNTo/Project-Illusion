import type { IncomingMessage, ServerResponse } from 'node:http';
import { send } from '../handler.ts';
import { ActionLimiter, checkRequest, isMediaPath } from './guard.ts';
import { UNAVAILABLE, toMediaBody } from './types.ts';
import type { MediaBackend } from './types.ts';

/**
 * `GET /api/media` and `POST /api/media/<action>`. Every request passes the zero-trust checks
 * first. Sends no CORS headers, answers no preflight and logs nothing about the media.
 */
export function createMediaHandler(backend: MediaBackend, now: () => number = Date.now) {
  const limiter = new ActionLimiter();

  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    if (!isMediaPath(req.url)) {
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
    const route = verdict.route;
    if (route.kind === 'audio' || route.kind === 'audio-stream') {
      send(res, 404, '{"error":"not found"}');
      return;
    }
    if (route.kind === 'state') {
      backend.read().then(
        (state) => {
          send(res, 200, toMediaBody(state));
        },
        () => {
          send(res, 200, toMediaBody(UNAVAILABLE));
        },
      );
      return;
    }
    if (!limiter.tryStart(now())) {
      send(res, 429, '{"ok":false}');
      return;
    }
    backend.command(route.action).then(
      (ok) => {
        limiter.finish();
        if (ok) sendNoContent(res);
        else send(res, 503, '{"ok":false}');
      },
      () => {
        limiter.finish();
        send(res, 503, '{"ok":false}');
      },
    );
  };
}

function sendNoContent(res: ServerResponse): void {
  res.statusCode = 204;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end();
}
