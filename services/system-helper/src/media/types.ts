import { cleanText } from '../../../../packages/schema/src/text.ts';

/** The only commands the helper will ever send to a media player. */
export const MEDIA_ACTIONS = ['play', 'pause', 'toggle', 'next', 'previous', 'restart'] as const;
export type MediaAction = (typeof MEDIA_ACTIONS)[number];

export function isMediaAction(value: string): value is MediaAction {
  return (MEDIA_ACTIONS as readonly string[]).includes(value);
}

/** Exactly what `GET /api/media` returns. Nothing else ever leaves the helper. */
export interface MediaState {
  available: boolean;
  active: boolean;
  playing: boolean;
  title: string | null;
  artist: string | null;
  app: string | null;
  position: number | null;
  duration: number | null;
  canSeek: boolean;
}

export const UNAVAILABLE: Readonly<MediaState> = {
  available: false,
  active: false,
  playing: false,
  title: null,
  artist: null,
  app: null,
  position: null,
  duration: null,
  canSeek: false,
};

/** Supported system, but no player is open. */
export const IDLE: Readonly<MediaState> = { ...UNAVAILABLE, available: true };

/** A backend reads the player state and runs the allow-listed commands. */
export interface MediaBackend {
  read(): Promise<MediaState>;
  command(action: MediaAction): Promise<boolean>;
  dispose(): void;
}

export { cleanText };
const MAX_SECONDS = 10_000_000;

/**
 * A readable app name from a Windows app id. Takes the part after `!` (unless it is "App"),
 * otherwise the part before it, then drops the package publisher suffix, a Chromium app hash and
 * `.exe`. "music.youtube.com-5929F88E_vezhnr0wkvrcy!App" becomes "music.youtube.com".
 */
export function friendlyAppName(value: string | null): string | null {
  if (value === null) return null;
  let name = value.trim();
  const bang = name.indexOf('!');
  if (bang !== -1) {
    const after = name.slice(bang + 1);
    name = after !== '' && after.toLowerCase() !== 'app' ? after : name.slice(0, bang);
  }
  name = name.replace(/_[a-z0-9]{13}$/i, '').replace(/-[0-9a-f]{8}$/i, '');
  if (name.toLowerCase().endsWith('.exe')) name = name.slice(0, -4);
  return cleanText(name);
}

export function cleanSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_SECONDS
    ? value
    : null;
}

/** Validates an untrusted object field by field. Anything unexpected becomes a safe default. */
export function normaliseState(raw: unknown): MediaState {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ...UNAVAILABLE };
  const r = raw as Record<string, unknown>;
  if (r.available !== true) return { ...UNAVAILABLE };
  if (r.active !== true) return { ...IDLE };
  const duration = cleanSeconds(r.duration);
  let position = cleanSeconds(r.position);
  const knownDuration = duration !== null && duration > 0 ? duration : null;
  if (position !== null && knownDuration !== null && position > knownDuration) {
    position = knownDuration;
  }
  return {
    available: true,
    active: true,
    playing: r.playing === true,
    title: cleanText(r.title),
    artist: cleanText(r.artist),
    app: cleanText(r.app),
    position,
    duration: knownDuration,
    canSeek: r.canSeek === true,
  };
}

/** The response body: the nine fields, rebuilt from validated values. */
export function toMediaBody(state: MediaState): string {
  const s = normaliseState(state);
  return JSON.stringify({
    available: s.available,
    active: s.active,
    playing: s.playing,
    title: s.title,
    artist: s.artist,
    app: s.app,
    position: s.position,
    duration: s.duration,
    canSeek: s.canSeek,
  });
}
