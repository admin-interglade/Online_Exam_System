import { type Kysely, sql } from 'kysely';

import {
  auditColumns,
  organizationColumn,
  timestamps,
  withUpdatedAtTrigger,
} from '../migration-helpers.js';

/**
 * Payments go live (registration fee, coupons, refunds, reconciliation) and students enrol in
 * competitions.
 *
 * - `fee_configurations`: the registration and re-attempt fee per student category and exam
 *   cycle, for an effective date range. There is no exam-cycle table yet: `exam_cycle_id` is an
 *   admin-chosen code (e.g. "2026-27"). Overlapping ACTIVE periods for the same category and cycle
 *   are refused by the service (under an advisory lock), not by a constraint.
 * - `coupons` (+ `coupon_schools`, empty = every school) and `coupon_redemptions` (one per
 *   successful payment; `used_count` is incremented in the same transaction).
 * - `payments` gains the fee breakdown, coupon, receipt number, gateway payment id and the
 *   payment it retries. `CANCELLED` is shown to admins as ABANDONED.
 * - `payment_events`: status timeline of a payment (who or what changed it).
 * - `payment_refunds`: admin-initiated refunds. Each settled refund also writes a REFUND row to
 *   `payment_transactions`, which revenue reporting already reads.
 * - `payment_reconciliation_runs` / `payment_reconciliation_mismatches`: daily and manual
 *   comparison of our payments with the gateway's.
 * - `exam_registrations` gains the guardian, contact and address captured at enrolment.
 *
 * Money is `numeric(12, 2)` in main units with an ISO-4217 currency; gateway calls convert to
 * integer minor units.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- fee_configurations ------------------------------------------------------------------
  await db.schema
    .createTable('fee_configurations')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('category_id', 'uuid', (col) =>
      col.notNull().references('student_categories.id').onDelete('restrict'),
    )
    .addColumn('exam_cycle_id', 'varchar(64)', (col) => col.notNull())
    .addColumn('registration_fee', 'numeric(12, 2)', (col) => col.notNull())
    .addColumn('reattempt_fee', 'numeric(12, 2)', (col) => col.notNull().defaultTo(0))
    .addColumn('currency', 'char(3)', (col) => col.notNull().defaultTo('INR'))
    .addColumn('effective_from', 'date', (col) => col.notNull())
    .addColumn('effective_to', 'date')
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('ACTIVE'))
    .$call(auditColumns)
    .addCheckConstraint('ck_fee_configurations_status', sql`status in ('ACTIVE', 'INACTIVE')`)
    .addCheckConstraint(
      'ck_fee_configurations_amounts',
      sql`registration_fee > 0 and reattempt_fee >= 0`,
    )
    .addCheckConstraint('ck_fee_configurations_currency', sql`currency ~ '^[A-Z]{3}$'`)
    .addCheckConstraint(
      'ck_fee_configurations_period',
      sql`effective_to is null or effective_to >= effective_from`,
    )
    .execute();
  await db.schema
    .createIndex('ix_fee_configurations_lookup')
    .on('fee_configurations')
    .columns(['organization_id', 'category_id', 'status', 'effective_from'])
    .execute();
  await withUpdatedAtTrigger(db, 'fee_configurations');

  // --- coupons -----------------------------------------------------------------------------
  await db.schema
    .createTable('coupons')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    // Stored upper-case; codes are matched case-insensitively by upper-casing the input.
    .addColumn('code', 'varchar(40)', (col) => col.notNull())
    .addColumn('discount_type', 'text', (col) => col.notNull())
    .addColumn('discount_value', 'numeric(12, 2)', (col) => col.notNull())
    .addColumn('currency', 'char(3)', (col) => col.notNull().defaultTo('INR'))
    .addColumn('valid_from', 'date', (col) => col.notNull())
    .addColumn('valid_to', 'date', (col) => col.notNull())
    .addColumn('usage_limit', 'integer')
    .addColumn('used_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('ACTIVE'))
    .$call(auditColumns)
    .addUniqueConstraint('uq_coupons_organization_code', ['organization_id', 'code'])
    .addCheckConstraint('ck_coupons_code', sql`code = upper(code) and code ~ '^[A-Z0-9_-]{3,40}$'`)
    .addCheckConstraint('ck_coupons_discount_type', sql`discount_type in ('PERCENTAGE', 'FLAT')`)
    .addCheckConstraint(
      'ck_coupons_discount_value',
      sql`discount_value > 0 and (discount_type <> 'PERCENTAGE' or discount_value <= 100)`,
    )
    .addCheckConstraint('ck_coupons_currency', sql`currency ~ '^[A-Z]{3}$'`)
    .addCheckConstraint('ck_coupons_period', sql`valid_to >= valid_from`)
    .addCheckConstraint(
      'ck_coupons_usage',
      sql`(usage_limit is null or usage_limit > 0) and used_count >= 0`,
    )
    .addCheckConstraint('ck_coupons_status', sql`status in ('ACTIVE', 'INACTIVE')`)
    .execute();
  await withUpdatedAtTrigger(db, 'coupons');

  await db.schema
    .createTable('coupon_schools')
    .addColumn('coupon_id', 'uuid', (col) =>
      col.notNull().references('coupons.id').onDelete('cascade'),
    )
    .addColumn('school_id', 'uuid', (col) =>
      col.notNull().references('schools.id').onDelete('restrict'),
    )
    .addPrimaryKeyConstraint('pk_coupon_schools', ['coupon_id', 'school_id'])
    .execute();

  // --- payments: fee breakdown, coupon, receipt, retry -------------------------------------
  await sql`create sequence payment_receipt_number_seq start 1001`.execute(db);
  await db.schema
    .alterTable('payments')
    .addColumn('base_amount', 'numeric(12, 2)')
    .addColumn('discount_amount', 'numeric(12, 2)', (col) => col.notNull().defaultTo(0))
    .addColumn('tax_amount', 'numeric(12, 2)')
    .addColumn('fee_configuration_id', 'uuid', (col) =>
      col.references('fee_configurations.id').onDelete('restrict'),
    )
    .addColumn('exam_cycle_id', 'varchar(64)')
    .addColumn('coupon_id', 'uuid', (col) => col.references('coupons.id').onDelete('restrict'))
    .addColumn('provider_payment_id', 'varchar(128)')
    .addColumn('failure_message', 'varchar(500)')
    .addColumn('retry_of_payment_id', 'uuid', (col) =>
      col.references('payments.id').onDelete('restrict'),
    )
    // Assigned once, when the payment succeeds (e.g. "RCPT-2026-001001").
    .addColumn('receipt_number', 'varchar(40)')
    .addColumn('receipt_emailed_at', 'timestamptz')
    .execute();
  await sql`
    alter table payments
      add constraint ck_payments_breakdown check (
        discount_amount >= 0 and (tax_amount is null or tax_amount >= 0)
        and (base_amount is null or base_amount > 0)
      )
  `.execute(db);
  await sql`
    create unique index uq_payments_receipt_number on payments (receipt_number)
    where receipt_number is not null
  `.execute(db);
  await sql`
    create unique index uq_payments_provider_payment on payments (provider, provider_payment_id)
    where provider_payment_id is not null
  `.execute(db);

  await db.schema
    .createTable('coupon_redemptions')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('coupon_id', 'uuid', (col) =>
      col.notNull().references('coupons.id').onDelete('restrict'),
    )
    .addColumn('payment_id', 'uuid', (col) =>
      col.notNull().unique().references('payments.id').onDelete('restrict'),
    )
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('student_profiles.user_id').onDelete('restrict'),
    )
    .addColumn('discount_amount', 'numeric(12, 2)', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('ix_coupon_redemptions_coupon')
    .on('coupon_redemptions')
    .column('coupon_id')
    .execute();

  // --- payment_events ----------------------------------------------------------------------
  await db.schema
    .createTable('payment_events')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('payment_id', 'uuid', (col) =>
      col.notNull().references('payments.id').onDelete('restrict'),
    )
    .addColumn('status', 'text', (col) => col.notNull())
    .addColumn('source', 'text', (col) => col.notNull())
    .addColumn('note', 'varchar(500)')
    .addColumn('actor_user_id', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('occurred_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_payment_events_source',
      sql`source in ('STUDENT', 'GATEWAY', 'WEBHOOK', 'ADMIN', 'SYSTEM', 'RECONCILIATION')`,
    )
    .execute();
  await db.schema
    .createIndex('ix_payment_events_payment')
    .on('payment_events')
    .columns(['payment_id', 'occurred_at'])
    .execute();

  // --- payment_refunds ---------------------------------------------------------------------
  await db.schema
    .createTable('payment_refunds')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('payment_id', 'uuid', (col) =>
      col.notNull().references('payments.id').onDelete('restrict'),
    )
    .addColumn('amount', 'numeric(12, 2)', (col) => col.notNull())
    .addColumn('currency', 'char(3)', (col) => col.notNull())
    .addColumn('reason', 'varchar(500)', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('PENDING'))
    .addColumn('provider_refund_id', 'varchar(128)')
    .addColumn('idempotency_key', 'varchar(160)', (col) => col.notNull())
    .addColumn('failure_reason', 'varchar(500)')
    .addColumn('requested_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('requested_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('completed_at', 'timestamptz')
    .$call(timestamps)
    .addUniqueConstraint('uq_payment_refunds_idempotency', ['payment_id', 'idempotency_key'])
    .addCheckConstraint(
      'ck_payment_refunds_status',
      sql`status in ('PENDING', 'SUCCESS', 'FAILED')`,
    )
    .addCheckConstraint('ck_payment_refunds_amount', sql`amount > 0`)
    .addCheckConstraint('ck_payment_refunds_currency', sql`currency ~ '^[A-Z]{3}$'`)
    .execute();
  await db.schema
    .createIndex('ix_payment_refunds_payment')
    .on('payment_refunds')
    .columns(['payment_id', 'requested_at'])
    .execute();
  await withUpdatedAtTrigger(db, 'payment_refunds');

  // --- reconciliation ----------------------------------------------------------------------
  await db.schema
    .createTable('payment_reconciliation_runs')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('IN_PROGRESS'))
    .addColumn('trigger', 'text', (col) => col.notNull())
    .addColumn('period_start', 'date', (col) => col.notNull())
    .addColumn('period_end', 'date', (col) => col.notNull())
    .addColumn('requested_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('idempotency_key', 'varchar(128)')
    .addColumn('processed_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('matched_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('mismatched_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('missing_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('discrepancy_amount', 'numeric(12, 2)', (col) => col.notNull().defaultTo(0))
    .addColumn('currency', 'char(3)', (col) => col.notNull().defaultTo('INR'))
    .addColumn('errors', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn('warnings', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn('attempts', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('locked_at', 'timestamptz')
    .addColumn('executed_at', 'timestamptz')
    .addColumn('completed_at', 'timestamptz')
    .$call(timestamps)
    .addCheckConstraint(
      'ck_payment_reconciliation_runs_status',
      sql`status in ('IN_PROGRESS', 'SUCCESS', 'PARTIAL', 'FAILED')`,
    )
    .addCheckConstraint(
      'ck_payment_reconciliation_runs_trigger',
      sql`trigger in ('SCHEDULED', 'MANUAL')`,
    )
    .addCheckConstraint('ck_payment_reconciliation_runs_period', sql`period_end >= period_start`)
    .execute();
  // One run in progress per organization; one run per manual request key.
  await sql`
    create unique index uq_payment_reconciliation_runs_in_progress
      on payment_reconciliation_runs (organization_id) where status = 'IN_PROGRESS'
  `.execute(db);
  await sql`
    create unique index uq_payment_reconciliation_runs_idempotency
      on payment_reconciliation_runs (organization_id, idempotency_key)
      where idempotency_key is not null
  `.execute(db);
  await db.schema
    .createIndex('ix_payment_reconciliation_runs_org_created')
    .on('payment_reconciliation_runs')
    .columns(['organization_id', 'created_at'])
    .execute();
  await withUpdatedAtTrigger(db, 'payment_reconciliation_runs');

  await db.schema
    .createTable('payment_reconciliation_mismatches')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('run_id', 'uuid', (col) =>
      col.notNull().references('payment_reconciliation_runs.id').onDelete('cascade'),
    )
    .addColumn('payment_id', 'uuid', (col) => col.references('payments.id').onDelete('restrict'))
    .addColumn('type', 'text', (col) => col.notNull())
    .addColumn('missing_from', 'text')
    .addColumn('internal_reference', 'varchar(128)')
    .addColumn('gateway_reference', 'varchar(128)')
    .addColumn('internal_amount', 'numeric(12, 2)')
    .addColumn('gateway_amount', 'numeric(12, 2)')
    .addColumn('currency', 'char(3)')
    .addColumn('internal_status', 'varchar(30)')
    .addColumn('gateway_status', 'varchar(50)')
    .addColumn('reason', 'varchar(500)')
    .addColumn('investigation_status', 'text', (col) => col.notNull().defaultTo('OPEN'))
    .addColumn('resolution_notes', 'varchar(1000)')
    .addColumn('detected_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_payment_reconciliation_mismatches_type',
      sql`type in ('MISSING_TRANSACTION', 'AMOUNT_MISMATCH', 'DUPLICATE', 'STATUS_MISMATCH', 'SETTLEMENT_MISMATCH')`,
    )
    .addCheckConstraint(
      'ck_payment_reconciliation_mismatches_missing_from',
      sql`missing_from is null or missing_from in ('INTERNAL', 'GATEWAY')`,
    )
    .addCheckConstraint(
      'ck_payment_reconciliation_mismatches_investigation',
      sql`investigation_status in ('OPEN', 'UNDER_REVIEW', 'RESOLVED')`,
    )
    .execute();
  await db.schema
    .createIndex('ix_payment_reconciliation_mismatches_run')
    .on('payment_reconciliation_mismatches')
    .columns(['run_id', 'detected_at'])
    .execute();

  // --- exam_registrations: enrolment details -----------------------------------------------
  await db.schema
    .alterTable('exam_registrations')
    .addColumn('parent_guardian_name', 'varchar(120)')
    .addColumn('contact_email', 'varchar(254)')
    .addColumn('contact_mobile', 'varchar(20)')
    .addColumn('address_line', 'varchar(300)')
    .addColumn('address_city', 'varchar(80)')
    .addColumn('address_region', 'varchar(80)')
    .addColumn('address_postal_code', 'varchar(10)')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('exam_registrations')
    .dropColumn('parent_guardian_name')
    .dropColumn('contact_email')
    .dropColumn('contact_mobile')
    .dropColumn('address_line')
    .dropColumn('address_city')
    .dropColumn('address_region')
    .dropColumn('address_postal_code')
    .execute();
  await db.schema.dropTable('payment_reconciliation_mismatches').execute();
  await db.schema.dropTable('payment_reconciliation_runs').execute();
  await db.schema.dropTable('payment_refunds').execute();
  await db.schema.dropTable('payment_events').execute();
  await db.schema.dropTable('coupon_redemptions').execute();
  await sql`alter table payments drop constraint ck_payments_breakdown`.execute(db);
  await db.schema
    .alterTable('payments')
    .dropColumn('base_amount')
    .dropColumn('discount_amount')
    .dropColumn('tax_amount')
    .dropColumn('fee_configuration_id')
    .dropColumn('exam_cycle_id')
    .dropColumn('coupon_id')
    .dropColumn('provider_payment_id')
    .dropColumn('failure_message')
    .dropColumn('retry_of_payment_id')
    .dropColumn('receipt_number')
    .dropColumn('receipt_emailed_at')
    .execute();
  await sql`drop sequence payment_receipt_number_seq`.execute(db);
  await db.schema.dropTable('coupon_schools').execute();
  await db.schema.dropTable('coupons').execute();
  await db.schema.dropTable('fee_configurations').execute();
}
