import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import type { DbExecutor } from '../../database/transaction.js';

import { StudentNotificationsRepository } from './student-notifications.repository.js';
import { isInAppLink } from './student-notifications.rules.js';
import type { ListNotificationsQuery, NotificationDto } from './student-notifications.schemas.js';
import type { NotificationRow } from './student-notifications.tables.js';
import type { NewNotification } from './student-notifications.types.js';

type ListedRow = Pick<
  NotificationRow,
  'id' | 'category' | 'title' | 'message' | 'link' | 'read_at' | 'created_at'
>;

export function toNotificationDto(row: ListedRow): NotificationDto {
  return {
    id: row.id,
    title: row.title,
    message: row.message,
    category: row.category,
    read: row.read_at !== null,
    createdAt: row.created_at.toISOString(),
    // Defence in depth: the table and `NotificationPublisher` already refuse external links.
    link: row.link !== null && isInAppLink(row.link) ? row.link : null,
  };
}

/**
 * The student's notification centre. The owner is always the authenticated principal: no request
 * field chooses whose notifications are read or changed, and another user's id looks like a
 * missing notification (404), so ids cannot be probed.
 */
export class StudentNotificationsService {
  private readonly repository: StudentNotificationsRepository;

  constructor(
    db: DbExecutor,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.repository = new StudentNotificationsRepository(db);
  }

  async list(principal: Principal, query: ListNotificationsQuery) {
    const [total, rows] = await Promise.all([
      this.repository.count(principal.userId, query),
      this.repository.list(principal.userId, query),
    ]);
    return {
      items: rows.map(toNotificationDto),
      pagination: buildPageMeta({ page: query.page, pageSize: query.limit }, total),
    };
  }

  async unreadCount(principal: Principal): Promise<{ unreadCount: number }> {
    return { unreadCount: await this.repository.unreadCount(principal.userId) };
  }

  async markRead(principal: Principal, id: string) {
    const found = await this.repository.markRead(principal.userId, id, this.now());
    if (!found) throw AppError.notFound('notification');
    return {
      id,
      read: true as const,
      unreadCount: await this.repository.unreadCount(principal.userId),
    };
  }

  async markAllRead(principal: Principal) {
    const updated = await this.repository.markAllRead(principal.userId, this.now());
    return { updated, unreadCount: await this.repository.unreadCount(principal.userId) };
  }
}

/**
 * Creates notifications for backend events (payment updated, exam rescheduled, result published,
 * study material added, re-attempt reminder). Event code calls `notify` with its own transaction
 * so the notification commits or rolls back with the change that caused it.
 */
export class NotificationPublisher {
  constructor(private readonly db: DbExecutor) {}

  async notify(input: NewNotification): Promise<{ id: string }> {
    if (input.link != null && !isInAppLink(input.link)) {
      throw new Error('A notification link must be an in-app path, never an external URL.');
    }
    if (input.title.trim() === '') throw new Error('A notification needs a title.');
    return new StudentNotificationsRepository(this.db).insert({
      ...input,
      title: input.title.slice(0, 200),
    });
  }
}
