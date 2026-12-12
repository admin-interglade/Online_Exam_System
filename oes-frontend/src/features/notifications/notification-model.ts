import { normalizeApiError } from '@/services/api/api-error';
import {
  NOTIFICATION_CATEGORIES,
  type NotificationCategory,
  type StudentNotification,
} from '@/types/notifications';

export const CATEGORY_LABELS: Readonly<Record<NotificationCategory, string>> = {
  PAYMENT: 'Payment',
  EXAM_SCHEDULE: 'Exam schedule',
  RESULT: 'Results',
  STUDY_MATERIAL: 'Study material',
  REATTEMPT_REMINDER: 'Re-attempt reminder',
  ANNOUNCEMENT: 'Announcement',
  EXAM_REMINDER: 'Exam reminder',
};

export const ALL_CATEGORIES = 'ALL';

export const CATEGORY_OPTIONS = [
  { value: ALL_CATEGORIES, label: 'All categories' },
  ...NOTIFICATION_CATEGORIES.map((category) => ({
    value: category,
    label: CATEGORY_LABELS[category],
  })),
];

export function toCategory(value: string | null): NotificationCategory | null {
  return NOTIFICATION_CATEGORIES.find((category) => category === value) ?? null;
}

/** "99+" above 99; null for zero so no badge is shown. */
export function formatUnreadCount(count: number | undefined): string | null {
  if (!count || count <= 0) return null;
  return count > 99 ? '99+' : String(count);
}

export function bellLabel(count: number | undefined): string {
  if (!count || count <= 0) return 'Notifications';
  return `Notifications, ${count > 99 ? 'more than 99' : String(count)} unread`;
}

/** Placeholder origin used only to parse relative links; never requested. */
const PARSE_BASE = 'https://app.invalid';

/**
 * The in-app destination of a notification, or null. Only same-app paths are allowed: no other
 * host, protocol, `//` or backslash tricks, and the path must match an existing route
 * (`isKnownPath`). Anything else is shown without a navigation action.
 */
export function safeNotificationLink(
  link: string | null,
  isKnownPath: (pathname: string) => boolean,
): string | null {
  if (!link || !link.startsWith('/') || link.startsWith('//') || link.includes('\\')) return null;
  let parsed: URL;
  try {
    parsed = new URL(link, PARSE_BASE);
  } catch {
    return null;
  }
  if (parsed.origin !== PARSE_BASE) return null;
  if (!isKnownPath(parsed.pathname)) return null;
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

/** Notifications in backend order with duplicates (same id on two pages) removed. */
export function uniqueById(items: readonly StudentNotification[]): StudentNotification[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

export function formatNotificationTime(iso: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

/** Our own wording for a failed read update; never backend text. */
export function readErrorMessage(error: unknown): string {
  const apiError = normalizeApiError(error);
  return apiError.kind === 'network' || apiError.kind === 'timeout' || apiError.kind === 'server'
    ? `${apiError.userMessage} Nothing was changed.`
    : 'We could not update your notifications. Nothing was changed. Please try again.';
}
