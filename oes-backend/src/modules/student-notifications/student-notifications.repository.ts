import type { DbExecutor } from '../../database/transaction.js';

import type { ListNotificationsQuery } from './student-notifications.schemas.js';
import type { NewNotification } from './student-notifications.types.js';

/** Data access for notifications. Every query is keyed by the owner's user id. */
export class StudentNotificationsRepository {
  constructor(private readonly db: DbExecutor) {}

  private filtered(userId: string, query: Pick<ListNotificationsQuery, 'category' | 'unreadOnly'>) {
    let builder = this.db.selectFrom('notifications').where('user_id', '=', userId);
    if (query.category) builder = builder.where('category', '=', query.category);
    if (query.unreadOnly) builder = builder.where('read_at', 'is', null);
    return builder;
  }

  async count(userId: string, query: Pick<ListNotificationsQuery, 'category' | 'unreadOnly'>) {
    const row = await this.filtered(userId, query)
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  /** Newest first; `id` breaks ties so pages never overlap. */
  async list(userId: string, query: ListNotificationsQuery) {
    return this.filtered(userId, query)
      .select(['id', 'category', 'title', 'message', 'link', 'read_at', 'created_at'])
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(query.limit)
      .offset((query.page - 1) * query.limit)
      .execute();
  }

  async unreadCount(userId: string): Promise<number> {
    return this.count(userId, { unreadOnly: true });
  }

  /**
   * Marks one of the caller's notifications read. Idempotent: an already-read row keeps its
   * first read time. Returns false when the id does not exist or belongs to someone else.
   */
  async markRead(userId: string, id: string, now: Date): Promise<boolean> {
    const row = await this.db
      .updateTable('notifications')
      .set((eb) => ({ read_at: eb.fn.coalesce('read_at', eb.val(now)) }))
      .where('id', '=', id)
      .where('user_id', '=', userId)
      .returning('id')
      .executeTakeFirst();
    return row !== undefined;
  }

  async markAllRead(userId: string, now: Date): Promise<number> {
    const result = await this.db
      .updateTable('notifications')
      .set({ read_at: now })
      .where('user_id', '=', userId)
      .where('read_at', 'is', null)
      .executeTakeFirst();
    return Number(result.numUpdatedRows);
  }

  async insert(values: NewNotification): Promise<{ id: string }> {
    return this.db
      .insertInto('notifications')
      .values({
        organization_id: values.organizationId,
        user_id: values.userId,
        category: values.category,
        title: values.title,
        message: values.message,
        link: values.link ?? null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
  }
}
