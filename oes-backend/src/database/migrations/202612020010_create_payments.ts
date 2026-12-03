import { type Kysely, sql } from 'kysely';

import { organizationColumn, timestamps, withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Payments (data model epic). Card or bank details are NEVER stored: the payment gateway holds
 * them, and only its order / transaction ids come back here.
 *
 * - `payments`: what the student owes and its state: the registration fee (account becomes
 *   ACTIVE) or an exam fee (linked to `exam_registrations`).
 * - `payment_transactions`: every gateway interaction for a payment (charge attempts, refunds),
 *   append-mostly. `provider_event_id` makes webhook processing idempotent.
 *
 * Money is `numeric(12, 2)` with an ISO-4217 currency, never floating point.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('payments')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('school_id', 'uuid', (col) => col.references('schools.id').onDelete('restrict'))
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('student_profiles.user_id').onDelete('restrict'),
    )
    .addColumn('purpose', 'text', (col) => col.notNull())
    .addColumn('exam_registration_id', 'uuid', (col) =>
      col.references('exam_registrations.id').onDelete('restrict'),
    )
    .addColumn('amount', 'numeric(12, 2)', (col) => col.notNull())
    .addColumn('currency', 'char(3)', (col) => col.notNull().defaultTo('INR'))
    .addColumn('amount_refunded', 'numeric(12, 2)', (col) => col.notNull().defaultTo(0))
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('CREATED'))
    .addColumn('provider', 'varchar(50)', (col) => col.notNull())
    .addColumn('provider_order_id', 'varchar(128)')
    // Client-supplied key that makes "create payment" safe to retry.
    .addColumn('idempotency_key', 'varchar(128)', (col) => col.notNull())
    .addColumn('paid_at', 'timestamptz')
    .addColumn('failure_code', 'varchar(100)')
    .$call(timestamps)
    .addUniqueConstraint('uq_payments_student_idempotency_key', ['student_id', 'idempotency_key'])
    .addCheckConstraint('ck_payments_purpose', sql`purpose in ('REGISTRATION_FEE', 'EXAM_FEE')`)
    .addCheckConstraint(
      'ck_payments_exam_registration',
      sql`(purpose = 'EXAM_FEE') = (exam_registration_id is not null)`,
    )
    .addCheckConstraint(
      'ck_payments_status',
      sql`status in ('CREATED', 'PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'PARTIALLY_REFUNDED', 'REFUNDED')`,
    )
    .addCheckConstraint(
      'ck_payments_amounts',
      sql`amount > 0 and amount_refunded >= 0 and amount_refunded <= amount`,
    )
    .addCheckConstraint('ck_payments_currency', sql`currency ~ '^[A-Z]{3}$'`)
    .addCheckConstraint(
      'ck_payments_paid',
      sql`status not in ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED') or paid_at is not null`,
    )
    .execute();
  await sql`
    create unique index uq_payments_provider_order on payments (provider, provider_order_id)
    where provider_order_id is not null
  `.execute(db);
  // At most one successful registration fee per student.
  await sql`
    create unique index uq_payments_registration_fee_paid on payments (student_id)
    where purpose = 'REGISTRATION_FEE' and status in ('SUCCEEDED', 'PARTIALLY_REFUNDED')
  `.execute(db);
  await db.schema
    .createIndex('ix_payments_student_created_at')
    .on('payments')
    .columns(['student_id', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_payments_organization_school_status')
    .on('payments')
    .columns(['organization_id', 'school_id', 'status', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_payments_exam_registration_id')
    .on('payments')
    .column('exam_registration_id')
    .execute();
  await withUpdatedAtTrigger(db, 'payments');

  await db.schema
    .createTable('payment_transactions')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('payment_id', 'uuid', (col) =>
      col.notNull().references('payments.id').onDelete('restrict'),
    )
    .addColumn('type', 'text', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull())
    .addColumn('amount', 'numeric(12, 2)', (col) => col.notNull())
    .addColumn('currency', 'char(3)', (col) => col.notNull())
    .addColumn('provider', 'varchar(50)', (col) => col.notNull())
    .addColumn('provider_transaction_id', 'varchar(128)')
    .addColumn('provider_event_id', 'varchar(128)')
    // Gateway's own status string and method family (e.g. "upi", "card"), for reconciliation.
    .addColumn('provider_status', 'varchar(50)')
    .addColumn('method', 'varchar(30)')
    .addColumn('failure_code', 'varchar(100)')
    .addColumn('failure_message', 'varchar(500)')
    .addColumn('occurred_at', 'timestamptz', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint('ck_payment_transactions_type', sql`type in ('CHARGE', 'REFUND')`)
    .addCheckConstraint(
      'ck_payment_transactions_status',
      sql`status in ('PENDING', 'SUCCEEDED', 'FAILED')`,
    )
    .addCheckConstraint('ck_payment_transactions_amount', sql`amount > 0`)
    .addCheckConstraint('ck_payment_transactions_currency', sql`currency ~ '^[A-Z]{3}$'`)
    .execute();
  await sql`
    create unique index uq_payment_transactions_provider_txn
      on payment_transactions (provider, provider_transaction_id)
      where provider_transaction_id is not null
  `.execute(db);
  await sql`
    create unique index uq_payment_transactions_provider_event
      on payment_transactions (provider, provider_event_id)
      where provider_event_id is not null
  `.execute(db);
  await db.schema
    .createIndex('ix_payment_transactions_payment_occurred_at')
    .on('payment_transactions')
    .columns(['payment_id', 'occurred_at'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('payment_transactions').execute();
  await db.schema.dropTable('payments').execute();
}
