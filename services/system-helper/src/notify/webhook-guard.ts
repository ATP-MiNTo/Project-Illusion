import { isAllowedHost } from '../handler.ts';
import type { GuardInput } from '../media/guard.ts';

export const NOTIFY_PATH = '/homebase/notify';
/** Largest body accepted, in bytes. */
export const MAX_BODY = 65_536;

export interface WebhookDeny {
  readonly status: 400 | 403 | 404 | 405 | 411 | 413 | 415;
  readonly error: string;
  readonly allow?: string;
}

const deny = (status: WebhookDeny['status'], error: string, allow?: string): WebhookDeny =>
  allow === undefined ? { status, error } : { status, error, allow };

/** True for `/homebase/notify` and anything under it, whatever else is wrong with the request. */
export function isNotifyPath(url: string | undefined): boolean {
  const path = (url ?? '').split('?')[0] ?? '';
  return path === NOTIFY_PATH || path.startsWith(`${NOTIFY_PATH}/`);
}

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** `application/json`, optionally with `; charset=utf-8`, and nothing else. */
export function isJsonType(value: string | undefined): boolean {
  if (value === undefined) return false;
  const v = value.toLowerCase().replaceAll(' ', '');
  return v === 'application/json' || v === 'application/json;charset=utf-8';
}

/** The length of the body, from a `Content-Length` of digits only. */
export function parseLength(value: string | undefined): number | WebhookDeny {
  if (value === undefined) return deny(411, 'length required');
  if (!/^[0-9]{1,9}$/.test(value)) return deny(400, 'bad request');
  const n = Number(value);
  if (n < 1) return deny(400, 'bad request');
  if (n > MAX_BODY) return deny(413, 'too large');
  return n;
}

export interface WebhookHead {
  readonly length: number;
}

/**
 * Steps 1 to 4, in order, failing closed: path, Host (one header, this machine's loopback name and
 * port), method (POST only, OPTIONS too is refused) and no query string.
 */
export function checkWebhookStart(req: GuardInput): WebhookDeny | null {
  const url = req.url ?? '';
  const queryAt = url.indexOf('?');
  const path = queryAt === -1 ? url : url.slice(0, queryAt);
  if (path !== NOTIFY_PATH) return deny(404, 'not found');
  const hostCount = req.rawHeaders
    ? req.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === 'host').length
    : 1;
  if (hostCount !== 1 || !isAllowedHost(single(req.headers.host), req.port)) {
    return deny(403, 'forbidden');
  }
  if (req.method !== 'POST') return deny(405, 'method not allowed', 'POST');
  if (queryAt !== -1) return deny(400, 'bad request');
  return null;
}

/**
 * Steps 5 to 7: no browser markers, the content type and the length. HomeBase is not a page, so
 * none of the page checks apply: a request that carries `Origin` or `Sec-Fetch-Site` came from a
 * browser and is refused.
 */
export function checkWebhookHead(req: GuardInput): WebhookDeny | WebhookHead {
  if (req.headers.origin !== undefined || req.headers['sec-fetch-site'] !== undefined) {
    return deny(403, 'forbidden');
  }
  if (!isJsonType(single(req.headers['content-type']))) return deny(415, 'unsupported media type');
  if (req.headers['transfer-encoding'] !== undefined) return deny(400, 'bad request');
  const length = parseLength(single(req.headers['content-length']));
  if (typeof length !== 'number') return length;
  return { length };
}
