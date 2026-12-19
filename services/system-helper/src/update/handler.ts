import type { IncomingMessage, ServerResponse } from 'node:http';
import { send } from '../handler.ts';
import { checkRequest, isUpdatePath } from '../media/guard.ts';
import { isSourceCheckout, pullMain, runGit } from './git.ts';
import type { GitRunner } from './git.ts';

/** At most one pull in this long. */
export const PULL_INTERVAL_MS = 30000;

export interface UpdateHandlerOptions {
  readonly run?: GitRunner;
  readonly now?: () => number;
}

/**
 * `GET /api/update`, `POST /api/update/check`, `/download`, `/defer`, `/install` and `/seen`: only
 * the desktop app updates itself, so here the state and the check answer `{"supported":false}`,
 * download, defer and install are refused with 409 and "seen" answers 204. The routes exist so the page uses one contract in development and in the app,
 * and the page shows no update control when `supported` is false. The one addition is
 * `POST /api/update/pull` (this Node helper only): it fast-forwards a clean `main` checkout from
 * `origin main` with fixed `git` commands (see `git.ts`), one at a time (409), at most one every 30 s
 * (429). `GET /api/update` adds `"source":true` when the root is a git checkout, found once at start.
 * They pass the same zero-trust
 * checks as every media request first, send no CORS headers, answer no preflight and read no body. Only the pull runs `git`.
 */
export function createUpdateHandler(options: UpdateHandlerOptions = {}) {
  const run = options.run ?? runGit;
  const now = options.now ?? Date.now;
  // One git call at start, never per poll.
  const sourcePromise = isSourceCheckout(run);
  let pulling = false;
  let lastPull = -Infinity;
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
        sourcePromise.then(
          (source) => {
            send(res, 200, source ? '{"supported":false,"source":true}' : '{"supported":false}');
          },
          () => {
            send(res, 200, '{"supported":false}');
          },
        );
        return;
      case 'update-pull': {
        if (pulling) {
          send(res, 409, '{"error":"busy"}');
          return;
        }
        const at = now();
        if (at - lastPull < PULL_INTERVAL_MS) {
          send(res, 429, '{"error":"too many requests"}');
          return;
        }
        pulling = true;
        lastPull = at;
        pullMain(run).then(
          (result) => {
            pulling = false;
            send(res, 200, JSON.stringify({ result }));
          },
          () => {
            pulling = false;
            send(res, 200, '{"result":"failed"}');
          },
        );
        return;
      }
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
