import type { IncomingMessage, ServerResponse } from 'node:http';
import { send } from '../handler.ts';
import { checkRequest, isAudioPath } from '../media/guard.ts';
import { toAvailabilityBody, toFrameLine, unavailable } from './types.ts';
import type { AudioBackend, AudioFrame, AudioSession } from './types.ts';

/**
 * `GET /api/audio` (availability) and `GET /api/audio/stream` (newline-delimited loudness
 * numbers). Both pass the same zero-trust checks as every media request first. Sends no CORS
 * headers, answers no preflight and logs nothing about the audio.
 */
export function createAudioHandler(backend: AudioBackend) {
  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    if (!isAudioPath(req.url)) {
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
    if (route.kind === 'audio') {
      backend.availability().then(
        (a) => {
          send(res, 200, toAvailabilityBody(a));
        },
        () => {
          send(res, 200, toAvailabilityBody(unavailable('unsupported')));
        },
      );
      return;
    }
    if (route.kind === 'audio-stream') {
      stream(backend, req, res);
      return;
    }
    send(res, 404, '{"error":"not found"}');
  };
}

function stream(backend: AudioBackend, req: IncomingMessage, res: ServerResponse): void {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  req.socket.setNoDelay(true);

  // A frame that cannot be written now is dropped, never queued.
  let waiting = false;
  let session: AudioSession | null = null;
  let closed = false;
  const onDrain = (): void => {
    waiting = false;
  };
  const write = (frame: AudioFrame): void => {
    if (closed || waiting || res.writableEnded) return;
    if (!res.write(toFrameLine(frame))) {
      waiting = true;
      res.once('drain', onDrain);
    }
  };
  res.once('close', () => {
    closed = true;
    res.off('drain', onDrain);
    session?.close();
  });
  session = backend.open({
    frame: write,
    end: () => {
      if (!res.writableEnded) res.end();
    },
  });
  // The response may have closed while the session was being opened.
  if (closed) session.close();
}
