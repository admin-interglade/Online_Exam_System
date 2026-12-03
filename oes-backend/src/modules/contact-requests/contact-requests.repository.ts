import type { TenantRef } from '../../common/security/tenant.js';
import type { DbExecutor } from '../../database/transaction.js';

import type {
  ContactChannel,
  ContactRequestRow,
  ContactStatus,
  ContactTopic,
  NewContactRequestRow,
} from './contact-requests.tables.js';

/** Data access for enquiries. Admin reads are scoped to the caller's organization. */
export class ContactRequestsRepository {
  constructor(private readonly db: DbExecutor) {}

  /** Atomically takes the next number of a daily counter (inside the caller's transaction). */
  async nextReference(name: string, period: string): Promise<number> {
    const row = await this.db
      .insertInto('reference_counters')
      .values({ name, period, last_value: 1 })
      .onConflict((oc) =>
        oc.columns(['name', 'period']).doUpdateSet((eb) => ({
          last_value: eb('reference_counters.last_value', '+', 1),
        })),
      )
      .returning('last_value')
      .executeTakeFirstOrThrow();
    return row.last_value;
  }

  create(values: NewContactRequestRow): Promise<ContactRequestRow> {
    return this.db
      .insertInto('contact_requests')
      .values(values)
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  private scoped(
    tenant: TenantRef,
    filter: { status?: ContactStatus; topic?: ContactTopic; channel?: ContactChannel },
  ) {
    let query = this.db
      .selectFrom('contact_requests')
      .where('organization_id', '=', tenant.organizationId);
    if (filter.status) query = query.where('status', '=', filter.status);
    if (filter.topic) query = query.where('topic', '=', filter.topic);
    if (filter.channel) query = query.where('channel', '=', filter.channel);
    return query;
  }

  async list(
    tenant: TenantRef,
    filter: { status?: ContactStatus; topic?: ContactTopic; channel?: ContactChannel },
    page: { limit: number; offset: number },
  ) {
    const [rows, count] = await Promise.all([
      this.scoped(tenant, filter)
        .selectAll()
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .limit(page.limit)
        .offset(page.offset)
        .execute(),
      this.scoped(tenant, filter)
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .executeTakeFirstOrThrow(),
    ]);
    return { rows, total: Number(count.total) };
  }

  /** Locks the row for a status change. */
  findForUpdate(tenant: TenantRef, id: string): Promise<ContactRequestRow | undefined> {
    return this.scoped(tenant, {}).selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
  }

  findById(tenant: TenantRef, id: string): Promise<ContactRequestRow | undefined> {
    return this.scoped(tenant, {}).selectAll().where('id', '=', id).executeTakeFirst();
  }

  updateStatus(id: string, status: ContactStatus, handledBy: string): Promise<ContactRequestRow> {
    return this.db
      .updateTable('contact_requests')
      .set({ status, handled_by: handledBy, handled_at: new Date() })
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirstOrThrow();
  }
}
