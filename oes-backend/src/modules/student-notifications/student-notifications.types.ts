import type { NotificationCategory } from './student-notifications.tables.js';

/** What a backend event supplies to notify one user. */
export interface NewNotification {
  readonly organizationId: string;
  readonly userId: string;
  readonly category: NotificationCategory;
  readonly title: string;
  readonly message: string;
  /** In-app path (`/app/...`) or omitted. Anything else is refused. */
  readonly link?: string | null;
}
