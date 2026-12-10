/** What the page knows about the player. Runtime only, never saved. */
export interface MediaSnapshot {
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

export const NO_MEDIA: Readonly<MediaSnapshot> = {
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

const MAX_TEXT = 200;

function text(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim().slice(0, MAX_TEXT);
  return t === '' ? null : t;
}

function seconds(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 10_000_000 ? v : null;
}

/** Checks the response field by field. Anything unexpected gives the "no media" snapshot. */
export function parseMedia(data: unknown): MediaSnapshot {
  if (typeof data !== 'object' || data === null) return { ...NO_MEDIA };
  const d = data as Record<string, unknown>;
  if (d.available !== true) return { ...NO_MEDIA };
  if (d.active !== true) return { ...NO_MEDIA, available: true };
  return {
    available: true,
    active: true,
    playing: d.playing === true,
    title: text(d.title),
    artist: text(d.artist),
    app: text(d.app),
    position: seconds(d.position),
    duration: seconds(d.duration),
    canSeek: d.canSeek === true,
  };
}
