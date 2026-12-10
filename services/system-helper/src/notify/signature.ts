import { createHmac, timingSafeEqual } from 'node:crypto';

/** The token HomeBase sets for this run: 43 characters of base64url. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const SIGNATURE_PATTERN = /^sha256=[0-9a-f]{64}$/;
const TIMESTAMP_PATTERN = /^[0-9]{1,12}$/;

/** How far the sender's clock may differ from ours, in seconds. */
export const MAX_SKEW_SECONDS = 300;

export function isValidToken(value: string | undefined): value is string {
  return value !== undefined && TOKEN_PATTERN.test(value);
}

/** Digits only, and within the allowed skew of `nowMs`. */
export function isFreshTimestamp(header: string | undefined, nowMs: number): boolean {
  if (header === undefined || !TIMESTAMP_PATTERN.test(header)) return false;
  return Math.abs(Number(header) - nowMs / 1000) <= MAX_SKEW_SECONDS;
}

/**
 * True when `signature` is `sha256=` and the hex HMAC-SHA256 of `timestamp + "." + body`, keyed
 * with the token. The comparison takes the same time wherever the two differ.
 */
export function verifySignature(
  token: string,
  timestamp: string,
  body: Buffer,
  signature: string | undefined,
): boolean {
  if (signature === undefined || !SIGNATURE_PATTERN.test(signature)) return false;
  const want = Buffer.from(
    `sha256=${createHmac('sha256', token).update(`${timestamp}.`).update(body).digest('hex')}`,
  );
  const got = Buffer.from(signature);
  return got.length === want.length && timingSafeEqual(got, want);
}
