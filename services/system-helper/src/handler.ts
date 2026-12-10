import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SystemReader, SystemReading } from './reader.ts';

export const SYSTEM_PATH = '/api/system';

/** The Host must be this machine's loopback address or `localhost`, with the served port. */
export function isAllowedHost(host: string | undefined, port: number | undefined): boolean {
  if (host === undefined || port === undefined) return false;
  const h = host.toLowerCase();
  return h === `127.0.0.1:${port}` || h === `localhost:${port}`;
}

export function send(res: ServerResponse, status: number, body: string, allow?: string): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (allow) res.setHeader('Allow', allow);
  res.end(body);
}

/** Exactly three values and nothing that identifies the machine. */
export function toBody(r: SystemReading): string {
  return JSON.stringify({ cpu: r.cpu, memory: r.memory, power: r.power });
}

/** A Connect-style handler for `GET /api/system`. Sends no CORS headers. */
export function createHandler(reader: SystemReader) {
  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    const url = req.url ?? '';
    const path = url.split('?')[0] ?? '';
    if (path !== SYSTEM_PATH) {
      next();
      return;
    }
    if (!isAllowedHost(req.headers.host, req.socket.localPort)) {
      send(res, 403, '{"error":"forbidden"}');
      return;
    }
    if (req.method !== 'GET') {
      send(res, 405, '{"error":"method not allowed"}', 'GET');
      return;
    }
    if (url !== SYSTEM_PATH) {
      send(res, 400, '{"error":"no parameters"}');
      return;
    }
    reader.read().then(
      (reading) => {
        send(res, 200, toBody(reading));
      },
      () => {
        send(res, 200, toBody({ cpu: null, memory: null, power: 'unknown' }));
      },
    );
  };
}
