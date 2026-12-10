import { toNoticeLine } from './types.ts';
import type { Notice } from './types.ts';

/** Most notices kept for a stream that connects later. */
export const HUB_BUFFER = 20;
/** A notice older than this (by its own `createdAt`) is never shown. */
export const MAX_AGE_MS = 10 * 60 * 1000;
/** Most lines waiting for a slow stream before the oldest is dropped. */
export const MAX_PENDING_LINES = 20;

export interface NoticeSink {
  /** Called once per notice, in order. */
  notice(line: string): void;
}

/**
 * Holds the clean notices to relay. A notice older than ten minutes is accepted by the caller but
 * never kept or shown. The rest sit in a small ring until a stream has been sent them; a stream
 * that connects gets the ones it has not had yet, then the live ones. One sink at a time.
 */
export class NoticeHub {
  private readonly ring: (Notice | undefined)[] = new Array<Notice | undefined>(HUB_BUFFER);
  private readonly sent = new Set<string>();
  private next = 0;
  private sink: NoticeSink | null = null;

  constructor(private readonly now: () => number) {}

  /** Takes a notice. Returns false when it is too old to show. */
  publish(notice: Notice): boolean {
    if (this.now() - notice.createdMs > MAX_AGE_MS) return false;
    const old = this.ring[this.next];
    if (old !== undefined) this.sent.delete(old.id);
    this.ring[this.next] = notice;
    this.next = (this.next + 1) % HUB_BUFFER;
    if (this.sink) {
      this.sent.add(notice.id);
      this.sink.notice(toNoticeLine(notice));
    }
    return true;
  }

  /** Connects a stream, ending the previous one's delivery. Replays what it has not had. */
  attach(sink: NoticeSink): void {
    this.sink = sink;
    const now = this.now();
    const pending: Notice[] = [];
    for (let i = 0; i < HUB_BUFFER; i++) {
      const n = this.ring[(this.next + i) % HUB_BUFFER];
      if (n !== undefined && !this.sent.has(n.id) && now - n.createdMs <= MAX_AGE_MS) {
        pending.push(n);
      }
    }
    for (const n of pending) {
      this.sent.add(n.id);
      sink.notice(toNoticeLine(n));
    }
  }

  detach(sink: NoticeSink): void {
    if (this.sink === sink) this.sink = null;
  }
}
