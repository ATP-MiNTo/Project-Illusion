/** The message types the app accepts from HomeBase. Also listed in `homebase.json`. */
export const NOTICE_TYPES = ['pr.merged', 'ticket.moved', 'pr.new', 'ci.failed'] as const;
export type NoticeType = (typeof NOTICE_TYPES)[number];

export function isNoticeType(value: unknown): value is NoticeType {
  return typeof value === 'string' && (NOTICE_TYPES as readonly string[]).includes(value);
}

export const NOTICE_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type NoticePriority = (typeof NOTICE_PRIORITIES)[number];

export function isNoticePriority(value: unknown): value is NoticePriority {
  return typeof value === 'string' && (NOTICE_PRIORITIES as readonly string[]).includes(value);
}

/** Longest title and body kept, in characters. Applied by the helper and again by the page. */
export const NOTICE_TITLE_MAX = 120;
export const NOTICE_BODY_MAX = 240;
