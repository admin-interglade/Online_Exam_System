import type { Generated, Selectable } from 'kysely';

export const NOTIFICATION_CATEGORIES = [
  'PAYMENT',
  'EXAM_SCHEDULE',
  'RESULT',
  'STUDY_MATERIAL',
  'REATTEMPT_REMINDER',
  // Migration 202612070003.
  'ANNOUNCEMENT',
  'EXAM_REMINDER',
  // Migration 202612180001.
  'IMPROVEMENT_PLAN',
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

/** `notifications` (migration 202612030001): messages for ONE user, with a per-row read state. */
export interface NotificationsTable {
  id: Generated<string>;
  organization_id: string;
  user_id: string;
  category: NotificationCategory;
  title: string;
  message: string;
  /** In-app path of the related screen, or null. Never an external URL. */
  link: string | null;
  read_at: Date | null;
  created_at: Generated<Date>;
}

export type NotificationRow = Selectable<NotificationsTable>;

declare module '../../database/schema.js' {
  interface Database {
    notifications: NotificationsTable;
  }
}
