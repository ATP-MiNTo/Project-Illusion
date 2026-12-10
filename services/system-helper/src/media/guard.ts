import { isAllowedHost } from '../handler.ts';
import { isMediaAction } from './types.ts';
import type { MediaAction } from './types.ts';

export const MEDIA_PATH = '/api/media';
export const CLIENT_HEADER = 'x-illusion-client';

/** The slice of a request the checks read. A plain object works, so the checks are testable. */
export interface GuardInput {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly rawHeaders?: readonly string[];
  readonly port: number | undefined;
}

export type Route = { readonly kind: 'state' } | { readonly kind: 'action'; action: MediaAction };

export type Verdict =
  | { readonly ok: true; readonly route: Route }
  | { readonly ok: false; readonly status: 400 | 403 | 404 | 405; readonly allow?: string };

const deny = (status: 400 | 403 | 404 | 405, allow?: string): Verdict =>
  allow === undefined ? { ok: false, status } : { ok: false, status, allow };

/** True when the request is for a path under `/api/media`, whatever else is wrong with it. */
export function isMediaPath(url: string | undefined): boolean {
  const path = (url ?? '').split('?')[0] ?? '';
  return path === MEDIA_PATH || path.startsWith(`${MEDIA_PATH}/`);
}

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * Zero-trust checks for every media request, in a fixed order, failing closed:
 * path, Host, method, query, client header, Origin, Sec-Fetch-Site, body.
 */
export function checkMediaRequest(req: GuardInput): Verdict {
  const url = req.url ?? '';
  const queryAt = url.indexOf('?');
  const path = queryAt === -1 ? url : url.slice(0, queryAt);

  // 1. Path: exactly the state path or one allow-listed action.
  let route: Route;
  if (path === MEDIA_PATH) {
    route = { kind: 'state' };
  } else if (path.startsWith(`${MEDIA_PATH}/`)) {
    const name = path.slice(MEDIA_PATH.length + 1);
    if (!isMediaAction(name)) return deny(404);
    route = { kind: 'action', action: name };
  } else {
    return deny(404);
  }

  // 2. Host: this machine's loopback name with the served port. One Host header only.
  const hostCount = req.rawHeaders
    ? req.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === 'host').length
    : 1;
  if (hostCount !== 1 || !isAllowedHost(single(req.headers.host), req.port)) return deny(403);

  // 3. Method: GET for the state, POST for an action. OPTIONS is refused like the rest.
  const wanted = route.kind === 'state' ? 'GET' : 'POST';
  if (req.method !== wanted) return deny(405, wanted);

  // 4. No query string.
  if (queryAt !== -1) return deny(400);

  // 5. A header no plain form or image request can send. It forces a CORS preflight, which fails.
  if (single(req.headers[CLIENT_HEADER]) !== '1') return deny(403);

  // 6. Origin: this page only. A POST must carry one.
  const origin = req.headers.origin;
  if (origin === undefined) {
    if (route.kind === 'action') return deny(403);
  } else {
    const port = req.port;
    if (port === undefined) return deny(403);
    if (
      origin !== `http://127.0.0.1:${String(port)}` &&
      origin !== `http://localhost:${String(port)}`
    ) {
      return deny(403);
    }
  }

  // 7. Fetch metadata: same-origin only. A direct GET (no page) reports `none`.
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined) {
    const value = single(site);
    if (value !== 'same-origin' && !(route.kind === 'state' && value === 'none')) {
      return deny(403);
    }
  }

  // 8. No body: no Content-Length above 0 and no Transfer-Encoding.
  const length = req.headers['content-length'];
  if (req.headers['transfer-encoding'] !== undefined) return deny(400);
  if (length !== undefined && length !== '0') return deny(400);

  return { ok: true, route };
}

/** At most one command at a time and at most `max` starts in any one `windowMs`. */
export class ActionLimiter {
  private busy = false;
  private readonly starts: number[] = [];

  constructor(
    private readonly max = 5,
    private readonly windowMs = 1000,
  ) {}

  tryStart(now: number): boolean {
    if (this.busy) return false;
    while (this.starts.length > 0 && now - (this.starts[0] ?? 0) >= this.windowMs) {
      this.starts.shift();
    }
    if (this.starts.length >= this.max) return false;
    this.starts.push(now);
    this.busy = true;
    return true;
  }

  finish(): void {
    this.busy = false;
  }
}
