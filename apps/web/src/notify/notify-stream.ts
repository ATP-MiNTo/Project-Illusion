import { CLIENT_HEADERS } from '../media/media-poller.ts';
import { MAX_LINE, parseLine } from './notice.ts';
import type { PageNotice } from './notice.ts';

export interface NoticeStreamHandlers {
  /** The helper accepted the stream. */
  onOpen(): void;
  /** One validated notice. */
  onNotice(notice: PageNotice): void;
  /** A heartbeat: the connection is alive. */
  onAlive(): void;
  /** The stream ended without the page asking for it. `opened` is false when it never started. */
  onEnd(opened: boolean): void;
}

/**
 * The one notice stream: `fetch` with a stream reader, because an `EventSource` cannot send the
 * client header. Aborting the fetch closes the connection.
 */
export class NoticeStream {
  private controller: AbortController | null = null;

  constructor(private readonly handlers: NoticeStreamHandlers) {}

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
    let opened = false;
    try {
      const response = await fetch('/api/notify/stream', {
        method: 'GET',
        headers: CLIENT_HEADERS,
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      });
      const body = response.body;
      if (!response.ok || body === null) return;
      opened = true;
      this.handlers.onOpen();
      const reader = body.getReader();
      const decoder = new TextDecoder();
      let pending = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        let nl = pending.indexOf('\n');
        while (nl !== -1) {
          const parsed = parseLine(pending.slice(0, nl));
          if (parsed?.kind === 'notice') this.handlers.onNotice(parsed.notice);
          else if (parsed?.kind === 'heartbeat') this.handlers.onAlive();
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
        this.handlers.onEnd(opened);
      }
    }
  }
}
