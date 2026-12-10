import type { IncomingMessage, ServerResponse } from 'node:http';
import { send } from '../handler.ts';
import { checkRequest, isNotifyApiPath } from '../media/guard.ts';
import { MAX_PENDING_LINES } from './hub.ts';
import type { NoticeHub, NoticeSink } from './hub.ts';
import { HEARTBEAT_LINE } from './types.ts';

const HEARTBEAT_MS = 25_000;

export interface NotifyHandler {
  (req: IncomingMessage, res: ServerResponse, next: () => void): void;
  /** Ends the open stream and clears its timer. Safe to call more than once. */
  dispose(): void;
}

/**
 * `GET /api/notify` (is a HomeBase token set) and `GET /api/notify/stream` (one notice per line,
 * `{}` as a heartbeat every 25 s). Both pass the same zero-trust checks as every page request
 * first. One stream at a time: a new one ends the previous. Notices are never dropped because the
 * socket is slow: up to 20 wait for it to drain. Sends no CORS headers and logs nothing.
 */
export function createNotifyHandler(hub: NoticeHub, available: boolean): NotifyHandler {
  let ending: (() => void) | null = null;

  const handler = (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    if (!isNotifyApiPath(req.url)) {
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
    if (route.kind === 'notify') {
      send(res, 200, JSON.stringify({ available }));
      return;
    }
    if (route.kind === 'notify-stream') {
      if (!available) {
        send(res, 503, '{"error":"unavailable"}');
        return;
      }
      stream(hub, req, res);
      return;
    }
    send(res, 404, '{"error":"not found"}');
  };

  function stream(h: NoticeHub, req: IncomingMessage, res: ServerResponse): void {
    // A new stream ends the previous one.
    ending?.();
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    req.socket.setNoDelay(true);

    // Lines that wait for a full socket, at most 20. The oldest goes first.
    const pending: string[] = [];
    let waiting = false;
    let closed = false;
    const flush = (): void => {
      while (!closed && !res.writableEnded && pending.length > 0) {
        const line = pending.shift();
        if (line !== undefined && !res.write(line)) {
          waiting = true;
          res.once('drain', onDrain);
          return;
        }
      }
      waiting = false;
    };
    function onDrain(): void {
      waiting = false;
      flush();
    }
    const push = (line: string): void => {
      if (closed || res.writableEnded) return;
      if (pending.length >= MAX_PENDING_LINES) pending.shift();
      pending.push(line);
      if (!waiting) flush();
    };
    const sink: NoticeSink = { notice: push };
    // The heartbeat exists only while this stream is open. It is dropped, not queued, when full.
    const timer = setInterval(() => {
      if (!waiting && !closed && !res.writableEnded) {
        if (!res.write(HEARTBEAT_LINE)) {
          waiting = true;
          res.once('drain', onDrain);
        }
      }
    }, HEARTBEAT_MS);
    timer.unref();

    const finish = (): void => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      res.off('drain', onDrain);
      h.detach(sink);
      pending.length = 0;
      if (ending === end) ending = null;
    };
    const end = (): void => {
      finish();
      if (!res.writableEnded) res.end();
    };
    ending = end;
    res.once('close', finish);
    h.attach(sink);
  }

  const result = handler as NotifyHandler;
  result.dispose = () => {
    ending?.();
  };
  return result;
}
