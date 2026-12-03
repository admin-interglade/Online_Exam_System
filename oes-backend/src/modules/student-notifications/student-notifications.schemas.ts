import { z } from 'zod';

import { pageMetaSchema } from '../../common/http/pagination.js';

import { NOTIFICATION_CATEGORIES } from './student-notifications.tables.js';

export const MAX_PAGE_SIZE = 50;

/** `?page=1&limit=20&category=PAYMENT&unreadOnly=true` (all optional). */
export const listNotificationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
  category: z.enum(NOTIFICATION_CATEGORIES).optional(),
  unreadOnly: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

export const notificationParamsSchema = z.object({ id: z.uuid() });

export const notificationSchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    message: z.string(),
    category: z.enum(NOTIFICATION_CATEGORIES),
    read: z.boolean(),
    createdAt: z.iso.datetime(),
    /** In-app path of the related screen, or null. */
    link: z.string().nullable(),
  })
  .meta({ id: 'StudentNotification' });

export type NotificationDto = z.infer<typeof notificationSchema>;

export const notificationListSchema = z.object({
  data: z.array(notificationSchema),
  meta: z.object({ pagination: pageMetaSchema }),
});

export const unreadCountSchema = z.object({ unreadCount: z.int() });

export const markedReadSchema = z.object({
  id: z.uuid(),
  read: z.literal(true),
  unreadCount: z.int(),
});

export const markedAllReadSchema = z.object({ updated: z.int(), unreadCount: z.int() });
