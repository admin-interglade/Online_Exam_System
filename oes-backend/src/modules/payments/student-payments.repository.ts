import { type Insertable, sql, type Updateable } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type {
  PaymentEventSource,
  PaymentEventsTable,
  PaymentRowStatus,
  PaymentsTable,
  PaymentTransactionsTable,
} from './payments.tables.js';
import type { CouponRule } from './pricing.js';

/** Columns every student payment read needs. */
const PAYMENT_COLUMNS = [
  'id',
  'organization_id',
  'school_id',
  'student_id',
  'purpose',
  'exam_registration_id',
  'amount',
  'currency',
  'status',
  'provider',
  'provider_order_id',
  'provider_payment_id',
  'idempotency_key',
  'paid_at',
  'failure_code',
  'failure_message',
  'base_amount',
  'discount_amount',
  'coupon_id',
  'fee_configuration_id',
  'exam_cycle_id',
  'retry_of_payment_id',
  'receipt_number',
  'receipt_emailed_at',
  'created_at',
  'updated_at',
] as const;

export type PaymentRow = NonNullable<
  Awaited<ReturnType<StudentPaymentsRepository['findOwnPayment']>>
>;

/**
 * Data access for the student's registration fee, payments, receipts and the payment state
 * transitions. Every student query is scoped to the student id from the session; gateway lookups
 * are scoped to the provider.
 */
export class StudentPaymentsRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- student ---------------------------------------------------------------------------

  findStudent(userId: string) {
    return this.db
      .selectFrom('student_profiles as sp')
      .innerJoin('users as u', 'u.id', 'sp.user_id')
      .leftJoin('schools as s', 's.id', 'sp.school_id')
      .select([
        'sp.user_id',
        'sp.organization_id',
        'sp.school_id',
        'sp.category_id',
        'sp.full_name',
        'u.email',
        'u.status as account_status',
        's.name as school_name',
      ])
      .where('sp.user_id', '=', userId)
      .executeTakeFirst();
  }

  /** Serializes a student's payment writes (create-order, enrolment). Call inside a transaction. */
  async lockStudent(userId: string): Promise<void> {
    await this.db
      .selectFrom('student_profiles')
      .select('user_id')
      .where('user_id', '=', userId)
      .forUpdate()
      .executeTakeFirst();
  }

  // --- fee and coupons -------------------------------------------------------------------

  /** The ACTIVE fee of the category on `today`; the latest `effective_from` wins. */
  findFeeConfiguration(organizationId: string, categoryId: string, today: string) {
    return this.db
      .selectFrom('fee_configurations')
      .select(['id', 'exam_cycle_id', 'registration_fee', 'currency'])
      .where('organization_id', '=', organizationId)
      .where('category_id', '=', categoryId)
      .where('status', '=', 'ACTIVE')
      .where(sql<boolean>`effective_from <= ${today}::date`)
      .where(sql<boolean>`(effective_to is null or effective_to >= ${today}::date)`)
      .orderBy('effective_from', 'desc')
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  findFeeConfigurationById(organizationId: string, id: string) {
    return this.db
      .selectFrom('fee_configurations')
      .select(['id', 'exam_cycle_id'])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .executeTakeFirst();
  }

  async findCoupon(organizationId: string, code: string): Promise<CouponRule | undefined> {
    const row = await this.db
      .selectFrom('coupons')
      .select([
        'id',
        'organization_id',
        'discount_type',
        'discount_value',
        'currency',
        'status',
        'usage_limit',
        'used_count',
        sql<string>`to_char(valid_from, 'YYYY-MM-DD')`.as('valid_from_text'),
        sql<string>`to_char(valid_to, 'YYYY-MM-DD')`.as('valid_to_text'),
      ])
      .where('organization_id', '=', organizationId)
      .where('code', '=', code)
      .executeTakeFirst();
    return row ? this.couponRule(row) : undefined;
  }

  /** The code a coupon was entered with, to hand an open order back to the browser. */
  async couponCode(id: string): Promise<string | null> {
    const row = await this.db
      .selectFrom('coupons')
      .select('code')
      .where('id', '=', id)
      .executeTakeFirst();
    return row?.code ?? null;
  }

  async findCouponById(id: string): Promise<CouponRule | undefined> {
    const row = await this.db
      .selectFrom('coupons')
      .select([
        'id',
        'organization_id',
        'discount_type',
        'discount_value',
        'currency',
        'status',
        'usage_limit',
        'used_count',
        sql<string>`to_char(valid_from, 'YYYY-MM-DD')`.as('valid_from_text'),
        sql<string>`to_char(valid_to, 'YYYY-MM-DD')`.as('valid_to_text'),
      ])
      .where('id', '=', id)
      .executeTakeFirst();
    return row ? this.couponRule(row) : undefined;
  }

  private async couponRule(row: {
    id: string;
    organization_id: string;
    discount_type: CouponRule['discountType'];
    discount_value: string;
    currency: string;
    status: CouponRule['status'];
    usage_limit: number | null;
    used_count: number;
    valid_from_text: string;
    valid_to_text: string;
  }): Promise<CouponRule> {
    const schools = await this.db
      .selectFrom('coupon_schools')
      .select('school_id')
      .where('coupon_id', '=', row.id)
      .execute();
    return {
      id: row.id,
      organizationId: row.organization_id,
      discountType: row.discount_type,
      discountValue: row.discount_value,
      currency: row.currency,
      status: row.status,
      validFrom: row.valid_from_text,
      validTo: row.valid_to_text,
      usageLimit: row.usage_limit,
      usedCount: row.used_count,
      schoolIds: schools.map((school) => school.school_id),
    };
  }

  // --- payments --------------------------------------------------------------------------

  findOwnPayment(studentId: string, paymentId: string) {
    return this.db
      .selectFrom('payments')
      .select(PAYMENT_COLUMNS)
      .where('id', '=', paymentId)
      .where('student_id', '=', studentId)
      .executeTakeFirst();
  }

  /** The latest paid registration fee, or the latest attempt when none is paid. */
  async latestRegistrationFee(studentId: string) {
    const paid = await this.paidRegistrationFee(studentId);
    if (paid) return { latest: paid, paid };
    const latest = await this.db
      .selectFrom('payments')
      .select(PAYMENT_COLUMNS)
      .where('student_id', '=', studentId)
      .where('purpose', '=', 'REGISTRATION_FEE')
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    return { latest, paid: undefined };
  }

  paidRegistrationFee(studentId: string, exceptPaymentId?: string) {
    let query = this.db
      .selectFrom('payments')
      .select(PAYMENT_COLUMNS)
      .where('student_id', '=', studentId)
      .where('purpose', '=', 'REGISTRATION_FEE')
      .where('status', 'in', ['SUCCEEDED', 'PARTIALLY_REFUNDED']);
    if (exceptPaymentId) query = query.where('id', '<>', exceptPaymentId);
    return query.orderBy('created_at', 'desc').limit(1).executeTakeFirst();
  }

  findByIdempotencyKey(studentId: string, key: string) {
    return this.db
      .selectFrom('payments')
      .select(PAYMENT_COLUMNS)
      .where('student_id', '=', studentId)
      .where('idempotency_key', '=', key)
      .executeTakeFirst();
  }

  findByProviderOrder(provider: string, orderId: string) {
    return this.db
      .selectFrom('payments')
      .select(PAYMENT_COLUMNS)
      .where('provider', '=', provider)
      .where('provider_order_id', '=', orderId)
      .executeTakeFirst();
  }

  /** Locks the payment row for a state transition. Call inside a transaction. */
  lockPayment(paymentId: string) {
    return this.db
      .selectFrom('payments')
      .select(PAYMENT_COLUMNS)
      .where('id', '=', paymentId)
      .forUpdate()
      .executeTakeFirst();
  }

  async insertPayment(values: Insertable<PaymentsTable>) {
    return this.db
      .insertInto('payments')
      .values(values)
      .returning(PAYMENT_COLUMNS)
      .executeTakeFirstOrThrow();
  }

  async updatePayment(paymentId: string, values: Updateable<PaymentsTable>) {
    await this.db.updateTable('payments').set(values).where('id', '=', paymentId).execute();
  }

  /** Marks the student's other open attempts CANCELLED; returns their ids. */
  async cancelOpenAttempts(studentId: string, exceptPaymentId: string | null) {
    let query = this.db
      .updateTable('payments')
      .set({ status: 'CANCELLED' })
      .where('student_id', '=', studentId)
      .where('purpose', '=', 'REGISTRATION_FEE')
      .where('status', 'in', ['CREATED', 'PENDING']);
    if (exceptPaymentId) query = query.where('id', '<>', exceptPaymentId);
    const rows = await query.returning('id').execute();
    return rows.map((row) => row.id);
  }

  async insertEvent(values: {
    paymentId: string;
    status: PaymentRowStatus;
    source: PaymentEventSource;
    note?: string | null;
    actorUserId?: string | null;
    occurredAt?: Date;
  }) {
    const row: Insertable<PaymentEventsTable> = {
      payment_id: values.paymentId,
      status: values.status,
      source: values.source,
      note: values.note?.slice(0, 500) ?? null,
      actor_user_id: values.actorUserId ?? null,
      ...(values.occurredAt ? { occurred_at: values.occurredAt } : {}),
    };
    await this.db.insertInto('payment_events').values(row).execute();
  }

  /** Inserts a gateway transaction once (unique on provider + gateway payment id). */
  async insertTransaction(values: Insertable<PaymentTransactionsTable>): Promise<boolean> {
    const result = await this.db
      .insertInto('payment_transactions')
      .values(values)
      .onConflict((conflict) =>
        conflict
          .columns(['provider', 'provider_transaction_id'])
          .where('provider_transaction_id', 'is not', null)
          .doNothing(),
      )
      .returning('id')
      .executeTakeFirst();
    return result !== undefined;
  }

  async webhookEventSeen(provider: string, eventId: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('payment_transactions')
      .select('id')
      .where('provider', '=', provider)
      .where('provider_event_id', '=', eventId)
      .executeTakeFirst();
    return row !== undefined;
  }

  async nextReceiptSequence(): Promise<string> {
    const { rows } = await sql<{
      value: string;
    }>`select nextval('payment_receipt_number_seq')::text as value`.execute(this.db);
    const value = rows[0]?.value;
    if (!value) throw new Error('payment_receipt_number_seq returned no value');
    return value;
  }

  /** Records the redemption once per payment; returns false when it already existed. */
  async redeemCoupon(values: {
    couponId: string;
    paymentId: string;
    studentId: string;
    discountAmount: string;
  }): Promise<boolean> {
    const inserted = await this.db
      .insertInto('coupon_redemptions')
      .values({
        coupon_id: values.couponId,
        payment_id: values.paymentId,
        student_id: values.studentId,
        discount_amount: values.discountAmount,
      })
      .onConflict((conflict) => conflict.column('payment_id').doNothing())
      .returning('id')
      .executeTakeFirst();
    if (!inserted) return false;
    await this.db
      .updateTable('coupons')
      .set((eb) => ({ used_count: eb('used_count', '+', 1) }))
      .where('id', '=', values.couponId)
      .execute();
    return true;
  }

  /**
   * The student's enrolments waiting for the registration fee become CONFIRMED. Returns how many.
   * A re-attempt registration waits for its own exam fee, never for this one.
   */
  async confirmPendingRegistrations(studentId: string, at: Date): Promise<number> {
    const rows = await this.db
      .updateTable('exam_registrations')
      .set({ status: 'CONFIRMED', confirmed_at: at })
      .where('student_id', '=', studentId)
      .where('status', '=', 'PENDING_PAYMENT')
      .where('registration_type', '=', 'INITIAL')
      .returning('id')
      .execute();
    return rows.length;
  }

  /**
   * Confirms the registration an exam fee was paid for, once: only a PENDING_PAYMENT row changes,
   * so a repeated success (verify, webhook, status re-check) returns nothing the second time.
   */
  async confirmExamFeeRegistration(registrationId: string, at: Date) {
    return this.db
      .updateTable('exam_registrations')
      .set({ status: 'CONFIRMED', confirmed_at: at })
      .where('id', '=', registrationId)
      .where('status', '=', 'PENDING_PAYMENT')
      .returning([
        'id',
        'exam_id',
        'student_id',
        'organization_id',
        'school_id',
        'registration_type',
        'attempt_number',
      ])
      .executeTakeFirst();
  }

  /** A registration with the exam it is for (the payment hook and the re-attempt module). */
  findExamRegistration(registrationId: string) {
    return this.db
      .selectFrom('exam_registrations as r')
      .innerJoin('exams as e', 'e.id', 'r.exam_id')
      .select([
        'r.id',
        'r.exam_id',
        'r.student_id',
        'r.organization_id',
        'r.school_id',
        'r.status',
        'r.registration_type',
        'r.attempt_number',
        'e.title as exam_title',
        'e.starts_at as exam_starts_at',
      ])
      .where('r.id', '=', registrationId)
      .executeTakeFirst();
  }

  /** The newest exam-fee payment of a registration. */
  latestExamFeePayment(registrationId: string) {
    return this.db
      .selectFrom('payments')
      .select(PAYMENT_COLUMNS)
      .where('exam_registration_id', '=', registrationId)
      .where('purpose', '=', 'EXAM_FEE')
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  async countExamFeePayments(registrationId: string): Promise<number> {
    const row = await this.db
      .selectFrom('payments')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('exam_registration_id', '=', registrationId)
      .where('purpose', '=', 'EXAM_FEE')
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  accountStatus(userId: string) {
    return this.db.selectFrom('users').select('status').where('id', '=', userId).executeTakeFirst();
  }

  // --- history and receipts --------------------------------------------------------------

  async listHistory(studentId: string, limit: number, offset: number) {
    const [rows, total] = await Promise.all([
      this.db
        .selectFrom('payments')
        .select(['id', 'amount', 'currency', 'status', 'paid_at', 'created_at', 'receipt_number'])
        .where('student_id', '=', studentId)
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .limit(limit)
        .offset(offset)
        .execute(),
      this.db
        .selectFrom('payments')
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .where('student_id', '=', studentId)
        .executeTakeFirstOrThrow(),
    ]);
    return { rows, total: Number(total.total) };
  }

  /** What a receipt shows. Scoped to the student. */
  findReceipt(studentId: string, paymentId: string) {
    return this.db
      .selectFrom('payments as p')
      .innerJoin('student_profiles as sp', 'sp.user_id', 'p.student_id')
      .innerJoin('users as u', 'u.id', 'p.student_id')
      .innerJoin('organizations as o', 'o.id', 'p.organization_id')
      .leftJoin('schools as s', 's.id', 'p.school_id')
      .leftJoin('coupons as c', 'c.id', 'p.coupon_id')
      .select([
        'p.id',
        'p.organization_id',
        'p.student_id',
        'p.purpose',
        'p.status',
        'p.amount',
        'p.base_amount',
        'p.discount_amount',
        'p.tax_amount',
        'p.currency',
        'p.paid_at',
        'p.provider_payment_id',
        'p.receipt_number',
        'p.receipt_emailed_at',
        'p.exam_cycle_id',
        'sp.full_name',
        'u.email',
        'o.name as organization_name',
        's.name as school_name',
        'c.code as coupon_code',
      ])
      .where('p.id', '=', paymentId)
      .where('p.student_id', '=', studentId)
      .executeTakeFirst();
  }

  /** The payment method of the successful charge, for the receipt. */
  async chargeMethod(paymentId: string): Promise<string | null> {
    const row = await this.db
      .selectFrom('payment_transactions')
      .select('method')
      .where('payment_id', '=', paymentId)
      .where('type', '=', 'CHARGE')
      .where('status', '=', 'SUCCEEDED')
      .orderBy('occurred_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row?.method ?? null;
  }

  async markReceiptEmailed(paymentId: string, at: Date): Promise<void> {
    await this.db
      .updateTable('payments')
      .set({ receipt_emailed_at: at })
      .where('id', '=', paymentId)
      .execute();
  }
}
