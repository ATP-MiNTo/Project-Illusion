import type { IncomingMessage, ServerResponse } from 'node:http';
import { send } from '../handler.ts';
import { SeenIds, TokenBucket } from './dedupe.ts';
import { parseEnvelope } from './envelope.ts';
import type { NoticeHub } from './hub.ts';
import { isFreshTimestamp, verifySignature } from './signature.ts';
import { checkWebhookHead, checkWebhookStart, isNotifyPath } from './webhook-guard.ts';

const READ_TIMEOUT_MS = 2000;

export interface WebhookOptions {
  /** The token HomeBase set for this run, already validated. Null when there is none. */
  readonly token: string | null;
  readonly hub: NoticeHub;
  readonly now: () => number;
}

function fail(res: ServerResponse, status: number, error: string, allow?: string): void {
  send(res, status, JSON.stringify({ error }), allow);
}

/**
 * `POST /homebase/notify`: the one route that takes a body, and the one that is called by
 * HomeBase and not by the page. Its checks are in `webhook-guard.ts` and below, in a fixed order,
 * failing closed. Sends no CORS headers, logs nothing and never repeats the token.
 */
export function createWebhookHandler(opts: WebhookOptions) {
  const seen = new SeenIds(1000);
  const bucket = new TokenBucket(10, 30);
  const { token, hub, now } = opts;

  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    if (!isNotifyPath(req.url)) {
      next();
      return;
    }
    const input = {
      method: req.method,
      url: req.url,
      headers: req.headers,
      rawHeaders: req.rawHeaders,
      port: req.socket.localPort,
    };
    // 1 to 4: path, Host, method, query.
    const start = checkWebhookStart(input);
    if (start) {
      fail(res, start.status, start.error, start.allow);
      return;
    }
    // 8 (placed early so an app run without HomeBase reveals nothing else): no token, no endpoint.
    if (token === null) {
      fail(res, 503, 'unavailable');
      return;
    }
    // 5 to 7: browser markers, content type, length.
    const head = checkWebhookHead(input);
    if ('status' in head) {
      fail(res, head.status, head.error, head.allow);
      return;
    }
    // 9: rate limit, before any body is read.
    if (!bucket.take(now())) {
      res.setHeader('Retry-After', '1');
      fail(res, 429, 'rate limited');
      return;
    }
    // 10: the raw body, never more than it said, never longer than 2 s.
    readBody(req, res, head.length, (body) => {
      // 11: timestamp and signature, before any parsing.
      const timestamp = req.headers['x-homebase-timestamp'];
      const signature = req.headers['x-homebase-signature'];
      if (
        typeof timestamp !== 'string' ||
        typeof signature !== 'string' ||
        !isFreshTimestamp(timestamp, now()) ||
        !verifySignature(token, timestamp, body, signature)
      ) {
        fail(res, 401, 'unauthenticated');
        return;
      }
      // 12: the envelope.
      let raw: unknown;
      try {
        raw = JSON.parse(body.toString('utf8'));
      } catch {
        fail(res, 422, 'invalid');
        return;
      }
      const messageId = req.headers['x-homebase-message-id'];
      const notice = parseEnvelope(raw, typeof messageId === 'string' ? messageId : undefined);
      if (notice === null) {
        fail(res, 422, 'invalid');
        return;
      }
      // 13: a message HomeBase sent again is answered but not relayed again.
      if (!seen.add(notice.id)) {
        send(res, 200, '{}');
        return;
      }
      // 14: answer now, relay after.
      send(res, 202, '{}');
      setImmediate(() => {
        hub.publish(notice);
      });
    });
  };
}

function readBody(
  req: IncomingMessage,
  res: ServerResponse,
  length: number,
  done: (body: Buffer) => void,
): void {
  const chunks: Buffer[] = [];
  let total = 0;
  let over = false;
  let finished = false;
  const stop = (): void => {
    finished = true;
    clearTimeout(timer);
    req.off('data', onData);
  };
  const timer = setTimeout(() => {
    if (finished) return;
    stop();
    req.destroy();
  }, READ_TIMEOUT_MS);
  timer.unref();
  const onData = (chunk: Buffer): void => {
    if (finished) return;
    total += chunk.length;
    if (total > length) {
      over = true;
      stop();
      res.once('finish', () => {
        req.destroy();
      });
      fail(res, 413, 'too large');
      return;
    }
    chunks.push(chunk);
  };
  req.on('data', onData);
  req.once('end', () => {
    if (finished || over) return;
    stop();
    if (total !== length) {
      fail(res, 400, 'bad request');
      return;
    }
    done(Buffer.concat(chunks, total));
  });
  req.once('error', stop);
  req.once('close', stop);
}
