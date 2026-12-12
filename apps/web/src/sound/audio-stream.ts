import { CLIENT_HEADERS } from '../media/media-poller.ts';

/** Longest line kept, in characters. A real line is about 30; anything longer is dropped. */
export const MAX_LINE = 256;

export interface StreamHandlers {
  /** One validated frame: loudness, bass, mid and treble, each 0 to 1. */
  onFrame(level: number, bass: number, mid: number, treble: number): void;
  /** The stream ended without the page asking for it. */
  onEnd(gotFrames: boolean): void;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Checks one line field by field. Returns false for anything unexpected. */
export function parseFrame(
  line: string,
  into: (level: number, bass: number, mid: number, treble: number) => void,
): boolean {
  if (line.length === 0 || line.length > MAX_LINE) return false;
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return false;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false;
  const r = raw as Record<string, unknown>;
  const { l, b, m, t } = r;
  if (
    typeof l !== 'number' ||
    typeof b !== 'number' ||
    typeof m !== 'number' ||
    typeof t !== 'number' ||
    !Number.isFinite(l) ||
    !Number.isFinite(b) ||
    !Number.isFinite(m) ||
    !Number.isFinite(t)
  ) {
    return false;
  }
  into(clamp01(l), clamp01(b), clamp01(m), clamp01(t));
  return true;
}

/**
 * The one audio stream: `fetch` with a stream reader, because an `EventSource` cannot send the
 * client header. Aborting the fetch closes the connection, which makes the helper stop capturing.
 */
export class AudioStream {
  private controller: AbortController | null = null;

  constructor(private readonly handlers: StreamHandlers) {}

  get running(): boolean {
    return this.controller !== null;
  }

  start(): void {
    if (this.controller) return;
    const controller = new AbortController();
    this.controller = controller;
    void this.run(controller);
  }

  stop(): void {
    this.controller?.abort();
    this.controller = null;
  }

  private async run(controller: AbortController): Promise<void> {
    let got = false;
    try {
      const response = await fetch('/api/audio/stream', {
        method: 'GET',
        headers: CLIENT_HEADERS,
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      });
      const body = response.body;
      if (!response.ok || body === null) return;
      const reader = body.getReader();
      const decoder = new TextDecoder();
      let pending = '';
      const onParsed = (level: number, bass: number, mid: number, treble: number): void => {
        got = true;
        this.handlers.onFrame(level, bass, mid, treble);
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        let nl = pending.indexOf('\n');
        while (nl !== -1) {
          parseFrame(pending.slice(0, nl), onParsed);
          pending = pending.slice(nl + 1);
          nl = pending.indexOf('\n');
        }
        // A line that never ends is dropped, so the buffer cannot grow.
        if (pending.length > MAX_LINE) pending = '';
      }
    } catch {
      // The helper is missing or the connection dropped.
    } finally {
      if (this.controller === controller) {
        this.controller = null;
        this.handlers.onEnd(got);
      }
    }
  }
}
