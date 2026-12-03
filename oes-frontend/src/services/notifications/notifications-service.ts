import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import { STUDENT_ENDPOINTS } from '@/services/endpoints';
import {
  NOTIFICATION_CATEGORIES,
  type NotificationFilters,
  type NotificationPage,
  type StudentNotification,
} from '@/types/notifications';

type UnknownRecord = Record<string, unknown>;

export const NOTIFICATIONS_PAGE_SIZE = 20;

export const NOTIFICATION_QUERY_KEYS = {
  all: ['student', 'notifications'] as const,
  unreadCount: () => [...NOTIFICATION_QUERY_KEYS.all, 'unread-count'] as const,
  list: (filters: NotificationFilters) =>
    [...NOTIFICATION_QUERY_KEYS.all, 'list', filters] as const,
};

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function invalid(what: string): ApiError {
  return new ApiError('unknown', { cause: `Unexpected ${what} response shape` });
}

/** Whitelisted fields only; items missing an id, title, date or read flag are dropped. */
export function parseNotification(value: unknown): StudentNotification | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  const title = text(value.title);
  const createdAt = text(value.createdAt);
  if (!id || !title || !createdAt || Number.isNaN(Date.parse(createdAt))) return null;
  if (typeof value.read !== 'boolean') return null;
  return {
    id,
    title,
    message: text(value.message),
    category: NOTIFICATION_CATEGORIES.find((category) => category === value.category) ?? null,
    read: value.read,
    createdAt,
    link: text(value.link),
  };
}

export function parseNotificationPage(payload: unknown, requestedPage: number): NotificationPage {
  if (!isRecord(payload) || !Array.isArray(payload.data)) throw invalid('notifications');
  const pagination =
    isRecord(payload.meta) && isRecord(payload.meta.pagination) ? payload.meta.pagination : {};
  return {
    items: payload.data.flatMap((item) => parseNotification(item) ?? []),
    page: count(pagination.page) ?? requestedPage,
    totalPages: count(pagination.totalPages) ?? requestedPage,
  };
}

function readUnreadCount(payload: unknown, what: string): number {
  const value =
    isRecord(payload) && isRecord(payload.data) ? count(payload.data.unreadCount) : null;
  if (value === null) throw invalid(what);
  return value;
}

/**
 * Student notifications. The backend scopes every call to the signed-in student (session cookie);
 * no student id is sent. Mark-read calls are idempotent on the backend.
 */
export const notificationsService = {
  async fetchPage(
    filters: NotificationFilters,
    page: number,
    signal?: AbortSignal,
  ): Promise<NotificationPage> {
    const params: Record<string, string | number | boolean> = {
      page,
      limit: NOTIFICATIONS_PAGE_SIZE,
    };
    if (filters.category) params.category = filters.category;
    if (filters.unreadOnly) params.unreadOnly = true;
    const payload = await http.get<unknown>(STUDENT_ENDPOINTS.notifications, { params, signal });
    return parseNotificationPage(payload, page);
  },

  async fetchUnreadCount(signal?: AbortSignal): Promise<number> {
    const payload = await http.get<unknown>(STUDENT_ENDPOINTS.notificationsUnreadCount, { signal });
    return readUnreadCount(payload, 'unread count');
  },

  /** Resolves with the backend's unread count after the change. */
  async markRead(id: string): Promise<{ unreadCount: number }> {
    const payload = await http.put<unknown>(STUDENT_ENDPOINTS.notificationRead(id));
    return { unreadCount: readUnreadCount(payload, 'mark read') };
  },

  async markAllRead(): Promise<{ unreadCount: number }> {
    const payload = await http.put<unknown>(STUDENT_ENDPOINTS.notificationsReadAll);
    return { unreadCount: readUnreadCount(payload, 'mark all read') };
  },
};
