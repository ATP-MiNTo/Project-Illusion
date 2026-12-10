import {
  NOTICE_BODY_MAX,
  NOTICE_TITLE_MAX,
  isAppId,
  isNoticePriority,
  isNoticeType,
} from '../../../../packages/schema/src/notice.ts';
import { cleanText } from '../media/types.ts';
import type { Notice, NoticePriority } from './types.ts';

export const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const RECEIVER = 'illusion';

/**
 * Validates one envelope from HomeBase field by field and rebuilds it from known fields. `data`
 * and everything else are ignored. Returns null for anything unexpected.
 */
export function parseEnvelope(raw: unknown, headerId: string | undefined): Notice | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.version !== 1) return null;
  const id = r.id;
  if (typeof id !== 'string' || !ID_PATTERN.test(id) || id !== headerId) return null;
  const from = r.from;
  if (!isAppId(from) || from === RECEIVER) return null;
  if (r.to !== RECEIVER) return null;
  const type = r.type;
  if (!isNoticeType(type)) return null;
  const priority: NoticePriority = isNoticePriority(r.priority) ? r.priority : 'normal';
  const title = cleanText(r.title, NOTICE_TITLE_MAX);
  if (title === null) return null;
  const body = r.body === undefined ? null : cleanText(r.body, NOTICE_BODY_MAX);
  const created = r.createdAt;
  if (typeof created !== 'string' || created.length > 40) return null;
  const createdMs = Date.parse(created);
  if (!Number.isFinite(createdMs)) return null;
  return {
    id,
    from,
    type,
    priority,
    title,
    body,
    createdAt: new Date(createdMs).toISOString(),
    createdMs,
  };
}
