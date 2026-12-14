import type { ColumnType, Generated } from 'kysely';

/**
 * Kysely types for the tables the payments module owns (migrations 202612020009/0010 and
 * 202612090001). `exam_registrations` is declared here too because paying the fee confirms the
 * student's pending registrations; the exam-registrations module reads and writes it through the
 * same declaration.
 *
 * Money and counts from `numeric` come back from pg as strings: convert with the helpers in
 * `money.ts`, never with `Number()` arithmetic on floats.
 */
type Numeric = ColumnType<string, string | number, string | number>;
type NullableNumeric = ColumnType<string | null, string | number | null, string | number | null>;
type Json<T> = ColumnType<T, string, string>;

export type ConfigStatus = 'ACTIVE' | 'INACTIVE';
export type DiscountType = 'PERCENTAGE' | 'FLAT';

export type PaymentRowStatus =
  'CREATED' | 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'PARTIALLY_REFUNDED' | 'REFUNDED';

export type PaymentEventSource =
  'STUDENT' | 'GATEWAY' | 'WEBHOOK' | 'ADMIN' | 'SYSTEM' | 'RECONCILIATION';

export type ExamRegistrationStatus = 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED';
export type ExamRegistrationType = 'INITIAL' | 'REATTEMPT';

export interface ExamRegistrationsTable {
  id: Generated<string>;
  organization_id: string;
  school_id: string | null;
  exam_id: string;
  student_id: string;
  status: Generated<ExamRegistrationStatus>;
  confirmed_at: Date | null;
  cancelled_at: Date | null;
  cancel_reason: string | null;
  parent_guardian_name: string | null;
  contact_email: string | null;
  contact_mobile: string | null;
  address_line: string | null;
  address_city: string | null;
  address_region: string | null;
  address_postal_code: string | null;
  /** Slot booking (migration 202612090002, ADR 0021); written by the exam-scheduling module. */
  slot_id: Generated<string | null>;
  slot_assigned_at: Generated<Date | null>;
  slot_assigned_by: Generated<string | null>;
  slot_assigned_via: Generated<'ADMIN' | 'SCHOOL' | 'STUDENT' | null>;
  /**
   * Re-attempts (migration 202612190001, docs/reattempt-api.md). A database trigger fills the
   * level and the attempt number when an insert leaves them out (enrolment, level eligibility).
   */
  exam_level_id: Generated<string>;
  attempt_number: Generated<number>;
  registration_type: Generated<ExamRegistrationType>;
  reattempt_rule_id: Generated<string | null>;
  idempotency_key: Generated<string | null>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface FeeConfigurationsTable {
  id: Generated<string>;
  organization_id: string;
  category_id: string;
  exam_cycle_id: string;
  registration_fee: Numeric;
  reattempt_fee: Numeric;
  currency: Generated<string>;
  effective_from: ColumnType<Date, string, string>;
  effective_to: ColumnType<Date | null, string | null, string | null>;
  status: Generated<ConfigStatus>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export interface CouponsTable {
  id: Generated<string>;
  organization_id: string;
  code: string;
  discount_type: DiscountType;
  discount_value: Numeric;
  currency: Generated<string>;
  valid_from: ColumnType<Date, string, string>;
  valid_to: ColumnType<Date, string, string>;
  usage_limit: number | null;
  used_count: Generated<number>;
  status: Generated<ConfigStatus>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export interface CouponSchoolsTable {
  coupon_id: string;
  school_id: string;
}

export interface CouponRedemptionsTable {
  id: Generated<string>;
  coupon_id: string;
  payment_id: string;
  student_id: string;
  discount_amount: Numeric;
  created_at: Generated<Date>;
}

export interface PaymentsTable {
  id: Generated<string>;
  organization_id: string;
  school_id: string | null;
  student_id: string;
  purpose: 'REGISTRATION_FEE' | 'EXAM_FEE';
  exam_registration_id: string | null;
  amount: Numeric;
  currency: Generated<string>;
  amount_refunded: ColumnType<string, string | number | undefined, string | number>;
  status: Generated<PaymentRowStatus>;
  provider: string;
  provider_order_id: string | null;
  idempotency_key: string;
  paid_at: Date | null;
  failure_code: string | null;
  base_amount: NullableNumeric;
  discount_amount: ColumnType<string, string | number | undefined, string | number>;
  tax_amount: NullableNumeric;
  fee_configuration_id: string | null;
  exam_cycle_id: string | null;
  coupon_id: string | null;
  provider_payment_id: string | null;
  failure_message: string | null;
  retry_of_payment_id: string | null;
  receipt_number: string | null;
  receipt_emailed_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PaymentTransactionsTable {
  id: Generated<string>;
  payment_id: string;
  type: 'CHARGE' | 'REFUND';
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
  amount: Numeric;
  currency: string;
  provider: string;
  provider_transaction_id: string | null;
  provider_event_id: string | null;
  provider_status: string | null;
  method: string | null;
  failure_code: string | null;
  failure_message: string | null;
  occurred_at: Date;
  created_at: Generated<Date>;
}

export interface PaymentEventsTable {
  id: Generated<string>;
  payment_id: string;
  status: string;
  source: PaymentEventSource;
  note: string | null;
  actor_user_id: string | null;
  occurred_at: Generated<Date>;
}

export interface PaymentRefundsTable {
  id: Generated<string>;
  organization_id: string;
  payment_id: string;
  amount: Numeric;
  currency: string;
  reason: string;
  status: Generated<'PENDING' | 'SUCCESS' | 'FAILED'>;
  provider_refund_id: string | null;
  idempotency_key: string;
  failure_reason: string | null;
  requested_by: string | null;
  requested_at: Generated<Date>;
  completed_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type ReconciliationRunStatus = 'IN_PROGRESS' | 'SUCCESS' | 'PARTIAL' | 'FAILED';

export interface PaymentReconciliationRunsTable {
  id: Generated<string>;
  organization_id: string;
  status: Generated<ReconciliationRunStatus>;
  trigger: 'SCHEDULED' | 'MANUAL';
  period_start: ColumnType<Date, string, string>;
  period_end: ColumnType<Date, string, string>;
  requested_by: string | null;
  idempotency_key: string | null;
  processed_count: Generated<number>;
  matched_count: Generated<number>;
  mismatched_count: Generated<number>;
  missing_count: Generated<number>;
  discrepancy_amount: ColumnType<string, string | number | undefined, string | number>;
  currency: Generated<string>;
  errors: Json<string[]>;
  warnings: Json<string[]>;
  attempts: Generated<number>;
  locked_at: Date | null;
  executed_at: Date | null;
  completed_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type MismatchType =
  | 'MISSING_TRANSACTION'
  | 'AMOUNT_MISMATCH'
  | 'DUPLICATE'
  | 'STATUS_MISMATCH'
  | 'SETTLEMENT_MISMATCH';

export interface PaymentReconciliationMismatchesTable {
  id: Generated<string>;
  organization_id: string;
  run_id: string;
  payment_id: string | null;
  type: MismatchType;
  missing_from: 'INTERNAL' | 'GATEWAY' | null;
  internal_reference: string | null;
  gateway_reference: string | null;
  internal_amount: NullableNumeric;
  gateway_amount: NullableNumeric;
  currency: string | null;
  internal_status: string | null;
  gateway_status: string | null;
  reason: string | null;
  investigation_status: Generated<'OPEN' | 'UNDER_REVIEW' | 'RESOLVED'>;
  resolution_notes: string | null;
  detected_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    exam_registrations: ExamRegistrationsTable;
    fee_configurations: FeeConfigurationsTable;
    coupons: CouponsTable;
    coupon_schools: CouponSchoolsTable;
    coupon_redemptions: CouponRedemptionsTable;
    payments: PaymentsTable;
    payment_transactions: PaymentTransactionsTable;
    payment_events: PaymentEventsTable;
    payment_refunds: PaymentRefundsTable;
    payment_reconciliation_runs: PaymentReconciliationRunsTable;
    payment_reconciliation_mismatches: PaymentReconciliationMismatchesTable;
  }
}
