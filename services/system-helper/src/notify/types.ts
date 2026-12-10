import type { NoticePriority, NoticeType } from '../../../../packages/schema/src/notice.ts';

export type { NoticePriority, NoticeType };

/** A notice that passed every check. Only these fields ever leave the helper. */
export interface Notice {
  readonly id: string;
  /** The id of the HomeBase app that sent it. */
  readonly from: string;
  readonly type: NoticeType;
  readonly priority: NoticePriority;
  readonly title: string;
  readonly body: string | null;
  /** The sender's time, as an ISO string. */
  readonly createdAt: string;
  /** `createdAt` in milliseconds since the epoch. */
  readonly createdMs: number;
}

/** What the page is sent for each notice: a fresh object of known fields, one JSON line. */
export function toNoticeLine(n: Notice): string {
  return `${JSON.stringify({
    id: n.id,
    from: n.from,
    type: n.type,
    priority: n.priority,
    title: n.title,
    body: n.body,
    createdAt: n.createdAt,
  })}\n`;
}

export const HEARTBEAT_LINE = '{}\n';
