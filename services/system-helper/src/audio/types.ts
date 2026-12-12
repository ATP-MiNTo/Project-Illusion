/** Why system audio cannot be captured. `null` means it can. */
export type AudioReason = 'unsupported' | 'needs-permission' | 'needs-swiftc';

const REASONS: readonly string[] = ['unsupported', 'needs-permission', 'needs-swiftc'];

export function isAudioReason(value: unknown): value is AudioReason {
  return typeof value === 'string' && REASONS.includes(value);
}

/** Exactly what `GET /api/audio` returns. Nothing else about the machine or the sound. */
export interface AudioAvailability {
  readonly available: boolean;
  readonly reason: AudioReason | null;
}

export const AUDIO_OK: AudioAvailability = { available: true, reason: null };

export function unavailable(reason: AudioReason): AudioAvailability {
  return { available: false, reason };
}

/** One analysis frame: loudness, bass, mid and treble, each 0 to 1. Numbers only. */
export interface AudioFrame {
  readonly l: number;
  readonly b: number;
  readonly m: number;
  readonly t: number;
}

/** Longest line a capture child may send, in characters. A real line is about 30. */
export const MAX_AUDIO_LINE = 256;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Reads one line from the capture child. A frame needs four finite numbers (clamped to 0 to 1).
 * `{"available":false}` ends capture and may carry a known reason. Anything else is ignored.
 */
export function parseAudioLine(
  line: string,
): { kind: 'frame'; frame: AudioFrame } | { kind: 'unavailable'; reason: AudioReason } | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.available === false) {
    return { kind: 'unavailable', reason: isAudioReason(r.reason) ? r.reason : 'unsupported' };
  }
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
    return null;
  }
  return { kind: 'frame', frame: { l: clamp01(l), b: clamp01(b), m: clamp01(m), t: clamp01(t) } };
}

/** The line sent to the page, rebuilt from validated numbers. */
export function toFrameLine(f: AudioFrame): string {
  return `{"l":${f.l.toFixed(3)},"b":${f.b.toFixed(3)},"m":${f.m.toFixed(3)},"t":${f.t.toFixed(3)}}\n`;
}

/** The `GET /api/audio` body, rebuilt from validated values. */
export function toAvailabilityBody(a: AudioAvailability): string {
  const reason = a.available ? null : isAudioReason(a.reason) ? a.reason : 'unsupported';
  return JSON.stringify({ available: a.available, reason });
}

/** Where frames go. `end` is called once, when the capture ends for this listener. */
export interface AudioSink {
  frame(f: AudioFrame): void;
  end(): void;
}

export interface AudioSession {
  /** Stops listening. The capture child stops within two seconds when nobody else listens. */
  close(): void;
}

export interface AudioBackend {
  availability(): Promise<AudioAvailability>;
  /** At most one session is live: opening a new one ends the previous one. */
  open(sink: AudioSink): AudioSession;
  dispose(): void;
}
