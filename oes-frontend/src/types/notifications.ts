/**
 * Student notifications. Contract PROPOSED by the frontend, PENDING BACKEND CONFIRMATION
 * (docs/api-contracts/student-notifications.md).
 */

export const NOTIFICATION_CATEGORIES = [
  'PAYMENT',
  'EXAM_SCHEDULE',
  'RESULT',
  'STUDY_MATERIAL',
  'REATTEMPT_REMINDER',
] as const;

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export interface StudentNotification {
  id: string;
  title: string;
  message: string | null;
  category: NotificationCategory | null;
  read: boolean;
  /** ISO 8601 instant. */
  createdAt: string;
  /** In-app path from the backend; only opened when it matches an existing route. */
  link: string | null;
}

export interface NotificationFilters {
  /** null = all categories. */
  category: NotificationCategory | null;
  unreadOnly: boolean;
}

export interface NotificationPage {
  items: StudentNotification[];
  page: number;
  totalPages: number;
}
