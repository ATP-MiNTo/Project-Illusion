import {
  NOTICE_BODY_MAX,
  NOTICE_TITLE_MAX,
  cleanText,
  isAppId,
  isNoticePriority,
  isNoticeType,
} from '@pi/schema';
import type { NoticePriority, NoticeType } from '@pi/schema';

/** A notice as the page uses it. Only these fields are ever read from the stream. */
export interface PageNotice {
  readonly id: string;
  readonly from: string;
  readonly type: NoticeType;
  readonly priority: NoticePriority;
  readonly title: string;
  readonly body: string | null;
}

/** Longest line kept, in characters. A real line is under 600; anything longer is dropped. */
export const MAX_LINE = 1024;

export type ParsedLine =
  { readonly kind: 'notice'; readonly notice: PageNotice } | { readonly kind: 'heartbeat' };

/**
 * Checks one stream line field by field. `{}` is the heartbeat. Anything unexpected, and any
 * field that is not listed, is ignored. Returns null for a line that is not a valid notice.
 */
export function parseLine(line: string): ParsedLine | null {
  if (line.length === 0 || line.length > MAX_LINE) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (Object.keys(r).length === 0) return { kind: 'heartbeat' };
  const { id, type, from } = r;
  if (typeof id !== 'string' || id.length === 0 || id.length > 64 || !isNoticeType(type)) {
    return null;
  }
  if (!isAppId(from)) {
    return null;
  }
  const title = cleanText(r.title, NOTICE_TITLE_MAX);
  if (title === null) return null;
  return {
    kind: 'notice',
    notice: {
      id,
      from,
      type,
      priority: isNoticePriority(r.priority) ? r.priority : 'normal',
      title,
      body: cleanText(r.body, NOTICE_BODY_MAX),
    },
  };
}
