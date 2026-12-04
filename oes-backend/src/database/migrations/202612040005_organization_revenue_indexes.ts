import { type Kysely, sql } from 'kysely';

/**
 * Indexes for the Organization Admin revenue dashboard (ADR 0016).
 *
 * - Every revenue figure selects an organization's payments by transaction date
 *   (`coalesce(paid_at, created_at)`), across schools. The existing
 *   `ix_payments_organization_school_status` leads with the school and cannot serve
 *   organization-wide date ranges.
 * - Refunds are selected by their own date. Successful refunds are few compared with charges, so a
 *   partial index keeps this small.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create index ix_payments_organization_transaction_date
      on payments (organization_id, (coalesce(paid_at, created_at)))
  `.execute(db);
  await sql`
    create index ix_payment_transactions_refunds_occurred_at
      on payment_transactions (occurred_at, payment_id)
      where type = 'REFUND' and status = 'SUCCEEDED'
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists ix_payment_transactions_refunds_occurred_at`.execute(db);
  await sql`drop index if exists ix_payments_organization_transaction_date`.execute(db);
}
