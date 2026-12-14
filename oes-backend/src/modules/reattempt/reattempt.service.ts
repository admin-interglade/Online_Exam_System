import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { PaymentGateway } from '../../integrations/payments/payment-gateway.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { ExamFeePayments, notifyRegistrationConfirmed } from '../payments/index.js';

import { DEFAULT_CURRENCY, ReattemptEligibility, resultStateOf } from './reattempt.eligibility.js';
import {
  type HistoryRow,
  ReattemptRepository,
  type RegistrationRow,
  type StudentRow,
} from './reattempt.repository.js';
import { resolveRule, toResolvedRule, toRuleDto } from './reattempt.resolution.js';
import {
  dayInZone,
  DEFAULT_RULE,
  feeToDecimal,
  historyStatus,
  paymentRequired,
  type ReasonCode,
  registrationApiStatus,
  registrationPaymentStatus,
  ruleChanged,
  type RuleValues,
  validateRule,
} from './reattempt.rules.js';
import type {
  CreateOrderResultDto,
  CycleDto,
  EligibilityDto,
  GrantBody,
  GrantDto,
  HistoryItemDto,
  RegisterResultDto,
  RegistrationDetailDto,
  RuleBody,
  RuleQuery,
  RuleSavedDto,
  RuleWithHistoryDto,
} from './reattempt.schemas.js';

export interface ReattemptDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly logger: Logger;
  readonly gateway: PaymentGateway;
  /** The organization time zone: the day a date refers to. */
  readonly timeZone: string;
  /** Whether the student may start the exam now (the existing eligibility check). */
  readonly examAccess?: (principal: Principal, examId: string) => Promise<boolean>;
  readonly now?: () => Date;
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

function ruleValuesOf(body: RuleBody): RuleValues {
  return {
    maxAttempts: body.maxAttempts,
    coolingPeriodDays: body.coolingPeriodDays,
    minimumGapDays: body.minimumGapDays,
    eligibilityCycleMode: body.eligibilityCycleMode,
    reattemptFee: body.reattemptFee,
    freeReattempt: body.freeReattempt,
    questionReusePolicy: body.questionReusePolicy,
    reuseFallback: body.reuseFallback,
    limitedReuseCount: body.limitedReuseCount,
    autoEligibleAfterFail: body.autoEligibleAfterFail,
  };
}

function pickRuleValues(rule: RuleValues): RuleValues {
  return {
    maxAttempts: rule.maxAttempts,
    coolingPeriodDays: rule.coolingPeriodDays,
    minimumGapDays: rule.minimumGapDays,
    eligibilityCycleMode: rule.eligibilityCycleMode,
    reattemptFee: rule.reattemptFee,
    freeReattempt: rule.freeReattempt,
    questionReusePolicy: rule.questionReusePolicy,
    reuseFallback: rule.reuseFallback,
    limitedReuseCount: rule.limitedReuseCount,
    autoEligibleAfterFail: rule.autoEligibleAfterFail,
  };
}

/**
 * Level 1 re-attempts (docs/reattempt-api.md): the rules administrators set, the eligibility the
 * server decides, the one-click re-registration (free or paid through the payments module) and
 * the attempt history. The student is always the session's user; another student's registration
 * is a 404. Nothing here ever writes to an earlier attempt, answer, result or ranking.
 */
export class ReattemptService {
  private readonly fees: ExamFeePayments;
  private readonly eligibilityReader: ReattemptEligibility;

  constructor(private readonly deps: ReattemptDeps) {
    this.eligibilityReader = new ReattemptEligibility({
      db: deps.db,
      timeZone: deps.timeZone,
      ...(deps.now ? { now: deps.now } : {}),
    });
    this.fees = new ExamFeePayments({
      db: deps.db,
      audit: deps.audit,
      logger: deps.logger,
      gateway: deps.gateway,
    });
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private repository(db: DbExecutor = this.deps.db) {
    return new ReattemptRepository(db);
  }

  private async student(principal: Principal, db: DbExecutor = this.deps.db): Promise<StudentRow> {
    const student = await this.repository(db).findStudent(principal.userId);
    if (!student) throw AppError.forbidden(undefined, 'student-profile-missing');
    return student;
  }

  // --- admin: rules ----------------------------------------------------------------------------

  private async adminScope(principal: Principal, examId: string | null | undefined) {
    const { organizationId } = requireTenant(principal);
    const repository = this.repository();
    const level = await repository.levelOne(organizationId);
    if (!level) throw AppError.notFound('exam level');
    if (examId) {
      const exam = await repository.findExam(organizationId, examId);
      if (exam?.level_sequence !== 1) {
        throw AppError.validation([
          { field: 'examId', issue: 'This must be a Level 1 exam of your organization.' },
        ]);
      }
    }
    return { organizationId, levelId: level.id, examId: examId ?? null };
  }

  async getRule(principal: Principal, query: RuleQuery): Promise<RuleWithHistoryDto> {
    const scope = await this.adminScope(principal, query.examId);
    const repository = this.repository();
    const rule = await resolveRule(this.deps.db, scope.organizationId, scope.levelId, scope.examId);
    const dto: RuleWithHistoryDto = toRuleDto(rule);
    if (!query.history) return dto;
    const versions = await repository.ruleVersions(
      scope.organizationId,
      scope.levelId,
      scope.examId,
    );
    return {
      ...dto,
      history: versions.map((row) =>
        toRuleDto(toResolvedRule(row, row.exam_id ? 'EXAM' : 'LEVEL')),
      ),
    };
  }

  /** Closes the active version of the scope and inserts the next one; a no-op when unchanged. */
  async putRule(principal: Principal, body: RuleBody): Promise<RuleSavedDto> {
    const values = ruleValuesOf(body);
    const details = validateRule(values);
    if (details.length > 0) throw AppError.validation(details);
    const scope = await this.adminScope(principal, body.examId);
    const now = this.now();

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = this.repository(trx);
      await repository.lockRuleScope(scope.organizationId, scope.levelId, scope.examId);
      const current = await repository.activeRule(
        scope.organizationId,
        scope.levelId,
        scope.examId,
      );
      const previous = current
        ? toResolvedRule(current, scope.examId ? 'EXAM' : 'LEVEL')
        : undefined;
      if (previous && !ruleChanged(previous, values)) {
        return { changed: false as const, row: current as NonNullable<typeof current>, previous };
      }
      if (current) await repository.closeRule(current.id, now);
      const version =
        (await repository.latestRuleVersion(scope.organizationId, scope.levelId, scope.examId)) + 1;
      const row = await repository.insertRule({
        organization_id: scope.organizationId,
        exam_level_id: scope.levelId,
        exam_id: scope.examId,
        version,
        max_attempts: values.maxAttempts,
        cooling_period_days: values.coolingPeriodDays,
        minimum_gap_days: values.minimumGapDays,
        eligibility_cycle_mode: values.eligibilityCycleMode,
        reattempt_fee: feeToDecimal(values.reattemptFee),
        free_reattempt: values.freeReattempt,
        question_reuse_policy: values.questionReusePolicy,
        reuse_fallback: values.reuseFallback,
        limited_reuse_count: values.limitedReuseCount,
        auto_eligible_after_fail: values.autoEligibleAfterFail,
        effective_from: now,
        effective_to: null,
        created_by: principal.userId,
      });
      return { changed: true as const, row, previous };
    });

    const resolved = toResolvedRule(outcome.row, scope.examId ? 'EXAM' : 'LEVEL');
    if (outcome.changed) {
      await this.deps.audit.record({
        action: 'reattempt.rules.updated',
        outcome: 'success',
        resource: { type: 'reattempt-rule', id: outcome.row.id },
        tenant: { organizationId: scope.organizationId, schoolId: null },
        metadata: {
          examId: scope.examId,
          version: resolved.version,
          previousVersion: outcome.previous?.version ?? null,
          previous: outcome.previous ? pickRuleValues(outcome.previous) : null,
          next: pickRuleValues(values),
        },
      });
    }
    return { ...toRuleDto(resolved), changed: outcome.changed };
  }

  // --- admin: grants ---------------------------------------------------------------------------

  async grant(
    principal: Principal,
    body: GrantBody,
  ): Promise<{ grant: GrantDto; created: boolean }> {
    const scope = await this.adminScope(principal, null);
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = this.repository(trx);
      if (!(await repository.studentOfOrganization(body.studentId, scope.organizationId))) {
        throw AppError.notFound('student');
      }
      const inserted = await repository.insertGrant({
        organizationId: scope.organizationId,
        studentId: body.studentId,
        levelId: scope.levelId,
        grantedBy: principal.userId,
        reason: body.reason,
      });
      if (inserted) return { row: inserted, created: true };
      const existing = await repository.activeGrant(body.studentId, scope.levelId);
      if (!existing) throw AppError.conflict('The approval could not be saved. Please try again.');
      return { row: existing, created: false };
    });
    if (outcome.created) {
      await this.deps.audit.record({
        action: 'reattempt.grant.created',
        outcome: 'success',
        resource: { type: 'reattempt-grant', id: outcome.row.id },
        tenant: { organizationId: scope.organizationId, schoolId: null },
        metadata: { studentId: body.studentId, reason: body.reason },
      });
    }
    return { grant: this.grantDto(outcome.row), created: outcome.created };
  }

  async revoke(principal: Principal, body: GrantBody): Promise<GrantDto> {
    const scope = await this.adminScope(principal, null);
    const repository = this.repository();
    if (!(await repository.studentOfOrganization(body.studentId, scope.organizationId))) {
      throw AppError.notFound('student');
    }
    const grant = await repository.activeGrant(body.studentId, scope.levelId);
    if (!grant) throw AppError.notFound('approval');
    const revoked = await repository.revokeGrant(
      grant.id,
      principal.userId,
      body.reason,
      this.now(),
    );
    if (!revoked) throw AppError.notFound('approval');
    await this.deps.audit.record({
      action: 'reattempt.grant.revoked',
      outcome: 'success',
      resource: { type: 'reattempt-grant', id: revoked.id },
      tenant: { organizationId: scope.organizationId, schoolId: null },
      metadata: { studentId: body.studentId, reason: body.reason },
    });
    return this.grantDto(revoked);
  }

  private grantDto(row: {
    id: string;
    student_id: string;
    reason: string | null;
    granted_at: Date;
    revoked_at: Date | null;
  }): GrantDto {
    return {
      grantId: row.id,
      studentId: row.student_id,
      reason: row.reason,
      grantedAt: row.granted_at.toISOString(),
      revokedAt: iso(row.revoked_at),
    };
  }

  // --- eligibility -----------------------------------------------------------------------------

  // --- eligibility -----------------------------------------------------------------------------

  async eligibility(principal: Principal): Promise<EligibilityDto> {
    const student = await this.student(principal);
    const context = await this.eligibilityReader.load(student, this.deps.db, this.now());
    return this.eligibilityReader.toDto(context);
  }

  async cycles(principal: Principal): Promise<CycleDto[]> {
    const student = await this.student(principal);
    const now = this.now();
    const context = await this.eligibilityReader.load(student, this.deps.db, now);
    return this.eligibilityReader.cycleDtos(context, now);
  }

  // --- register --------------------------------------------------------------------------------

  private notEligible(code: ReasonCode, message: string | null): AppError {
    const details: ErrorDetail[] = [{ field: 'examId', issue: code }];
    return new AppError('REATTEMPT_NOT_ELIGIBLE', {
      ...(message ? { message } : {}),
      details,
    });
  }

  private async registerResult(
    registration: RegistrationRow,
    options: { readonly payment: CreateOrderResultDto | null; readonly examCompleted: boolean },
  ): Promise<RegisterResultDto> {
    const latest = await this.repository().latestPayment(registration.id);
    return {
      registrationId: registration.id,
      attemptNumber: registration.attempt_number,
      examId: registration.exam_id,
      examName: registration.exam_title,
      paymentRequired: registration.status === 'PENDING_PAYMENT',
      status: registrationApiStatus({
        rowStatus: registration.status,
        latestPaymentStatus: latest?.status ?? null,
        examCompleted: options.examCompleted,
      }),
      payment: options.payment ? this.checkout(options.payment) : null,
    };
  }

  private checkout(order: CreateOrderResultDto) {
    return {
      paymentId: order.paymentId,
      orderId: order.orderId,
      gatewayOrderId: order.gatewayOrderId,
      amount: order.amount,
      currency: order.currency,
      gatewayKey: order.gatewayKey,
      checkoutRequired: order.checkoutRequired,
    };
  }

  /**
   * One transaction under the student's per-level lock: the repeated request is answered with the
   * existing registration, otherwise eligibility is recomputed with server time and the
   * registration is inserted (CONFIRMED when free, PENDING_PAYMENT with a payment when not).
   * The gateway order is created after commit.
   */
  async register(
    principal: Principal,
    examId: string,
    idempotencyKey: string | null,
  ): Promise<{ result: RegisterResultDto; created: boolean }> {
    const student = await this.student(principal);
    const now = this.now();

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = this.repository(trx);
      const level = await repository.levelOne(student.organization_id);
      if (!level) throw this.notEligible('NO_PREVIOUS_ATTEMPT', null);
      await repository.lockStudentLevel(student.user_id, level.id);

      const byKey = idempotencyKey
        ? await repository.registrationByKey(student.user_id, idempotencyKey)
        : undefined;
      if (byKey && byKey.exam_id !== examId) throw new AppError('IDEMPOTENCY_KEY_REUSED');
      const existing = byKey ?? (await repository.registrationOfExam(student.user_id, examId));
      if (existing) return { kind: 'existing' as const, registration: existing };

      const context = await this.eligibilityReader.load(student, trx, now);
      const { reasonCode, message } = context.evaluation;
      if (reasonCode !== null && reasonCode !== 'NO_ELIGIBLE_CYCLE') {
        throw this.notEligible(reasonCode, message);
      }
      const exam = await repository.findExam(student.organization_id, examId);
      if (
        !exam ||
        exam.level_sequence !== 1 ||
        exam.category_id !== student.category_id ||
        exam.status !== 'PUBLISHED' ||
        exam.cancelled_at !== null ||
        !exam.starts_at ||
        exam.starts_at <= now
      ) {
        throw this.notEligible('NO_ELIGIBLE_CYCLE', null);
      }
      if (
        (exam.registration_opens_at && exam.registration_opens_at > now) ||
        (exam.registration_closes_at && exam.registration_closes_at <= now)
      ) {
        throw new AppError('REGISTRATION_CLOSED');
      }
      if (!context.cycles.some((cycle) => cycle.examId === examId)) {
        throw this.notEligible('NO_ELIGIBLE_CYCLE', null);
      }

      // The fee and the rule come from the server only: the exam's own rule, else the level's.
      const rule = await resolveRule(trx, student.organization_id, level.id, examId);
      const payable = paymentRequired(rule);
      const attemptNumber = await repository.nextAttemptNumber(student.user_id, level.id);
      const registrationId = await repository.insertRegistration({
        organizationId: student.organization_id,
        schoolId: student.school_id,
        examId,
        studentId: student.user_id,
        levelId: level.id,
        attemptNumber,
        ruleId: rule.ruleId,
        idempotencyKey,
        confirmed: !payable,
        now,
      });
      let paymentId: string | null = null;
      if (payable) {
        const opened = await this.fees.openPayment(trx, {
          organizationId: student.organization_id,
          schoolId: student.school_id,
          studentId: student.user_id,
          registrationId,
          amount: feeToDecimal(rule.reattemptFee),
          currency: exam.currency,
        });
        paymentId = opened.payment.id;
      } else {
        await notifyRegistrationConfirmed(trx, {
          organizationId: student.organization_id,
          studentId: student.user_id,
          examId,
          examTitle: exam.title,
        });
      }
      const registration = await repository.registrationById(student.user_id, registrationId);
      if (!registration) throw new Error('re-attempt registration disappeared after insert');
      return { kind: 'created' as const, registration, paymentId, rule };
    });

    if (outcome.kind === 'created') {
      await this.deps.audit.record({
        action: 'reattempt.registration.created',
        outcome: 'success',
        resource: { type: 'exam-registration', id: outcome.registration.id },
        tenant: { organizationId: student.organization_id, schoolId: student.school_id },
        metadata: {
          examId,
          attemptNumber: outcome.registration.attempt_number,
          ruleId: outcome.rule.ruleId,
          ruleVersion: outcome.rule.version,
          paymentRequired: outcome.paymentId !== null,
          status: outcome.registration.status,
        },
      });
      const payment = outcome.paymentId
        ? await this.fees.ensureOrder(student.user_id, outcome.paymentId)
        : null;
      return {
        result: await this.registerResult(outcome.registration, {
          payment: payment ? { ...payment, registrationId: outcome.registration.id } : null,
          examCompleted: false,
        }),
        created: true,
      };
    }

    // A repeated request: the existing registration, with its open order when it is waiting.
    const existing = outcome.registration;
    const latest = await this.repository().latestPayment(existing.id);
    const open =
      existing.status === 'PENDING_PAYMENT' &&
      latest &&
      (latest.status === 'CREATED' || latest.status === 'PENDING');
    const payment = open ? await this.fees.ensureOrder(student.user_id, latest.id) : null;
    return {
      result: await this.registerResult(existing, {
        payment: payment ? { ...payment, registrationId: existing.id } : null,
        examCompleted: await this.repository().examCompleted(student.user_id, existing.exam_id),
      }),
      created: false,
    };
  }

  // --- create order ----------------------------------------------------------------------------

  async createOrder(
    principal: Principal,
    examId: string,
  ): Promise<{ order: CreateOrderResultDto; created: boolean }> {
    const student = await this.student(principal);
    const repository = this.repository();
    const registration = await repository.registrationOfExam(student.user_id, examId);
    if (registration?.registration_type !== 'REATTEMPT') {
      throw new AppError('REGISTRATION_NOT_FOUND');
    }
    if (registration.status !== 'PENDING_PAYMENT') throw new AppError('REGISTRATION_NOT_PAYABLE');
    const ruleRow = registration.reattempt_rule_id
      ? await repository.ruleById(registration.reattempt_rule_id)
      : undefined;
    const rule = ruleRow
      ? toResolvedRule(ruleRow, ruleRow.exam_id ? 'EXAM' : 'LEVEL')
      : DEFAULT_RULE;
    if (!paymentRequired(rule)) throw new AppError('REGISTRATION_NOT_PAYABLE');
    const exam = await repository.findExam(student.organization_id, examId);

    const opened = await withTransaction(this.deps.db, async (trx) => {
      const inner = this.repository(trx);
      const level = await inner.levelOne(student.organization_id);
      if (level) await inner.lockStudentLevel(student.user_id, level.id);
      return this.fees.openPayment(trx, {
        organizationId: student.organization_id,
        schoolId: student.school_id,
        studentId: student.user_id,
        registrationId: registration.id,
        amount: feeToDecimal(rule.reattemptFee),
        currency: exam?.currency ?? DEFAULT_CURRENCY,
      });
    });
    const payment = await this.fees.ensureOrder(student.user_id, opened.payment.id);
    return { order: { ...payment, registrationId: registration.id }, created: opened.created };
  }

  // --- registration status ---------------------------------------------------------------------

  async registrationDetail(
    principal: Principal,
    registrationId: string,
  ): Promise<RegistrationDetailDto> {
    const student = await this.student(principal);
    const repository = this.repository();
    const registration = await repository.registrationById(student.user_id, registrationId);
    if (!registration) throw new AppError('REGISTRATION_NOT_FOUND');
    const [payment, examCompleted] = await Promise.all([
      repository.latestPayment(registration.id),
      repository.examCompleted(student.user_id, registration.exam_id),
    ]);
    const status = registrationApiStatus({
      rowStatus: registration.status,
      latestPaymentStatus: payment?.status ?? null,
      examCompleted,
    });
    let amount: number | null = payment ? Number(payment.amount) : null;
    if (amount === null && registration.reattempt_rule_id) {
      const rule = await repository.ruleById(registration.reattempt_rule_id);
      if (rule && !rule.free_reattempt && Number(rule.reattempt_fee) > 0) {
        amount = Number(rule.reattempt_fee);
      }
    }
    const examAccess =
      registration.status === 'CONFIRMED' && this.deps.examAccess
        ? await this.deps.examAccess(principal, registration.exam_id)
        : false;
    return {
      registrationId: registration.id,
      examId: registration.exam_id,
      examName: registration.exam_title,
      attemptNumber: registration.attempt_number,
      registrationType: registration.registration_type,
      status,
      paymentStatus: registrationPaymentStatus({
        rowStatus: registration.status,
        latestPaymentStatus: payment?.status ?? null,
      }),
      examAccess,
      amount,
      registeredAt: registration.created_at.toISOString(),
    };
  }

  // --- history ---------------------------------------------------------------------------------

  async history(principal: Principal): Promise<HistoryItemDto[]> {
    const student = await this.student(principal);
    const repository = this.repository();
    const level = await repository.levelOne(student.organization_id);
    if (!level) return [];
    const rows = await repository.history(student.user_id, level.id);
    return rows.map((row) => this.historyItem(row));
  }

  private historyItem(row: HistoryRow): HistoryItemDto {
    const finished =
      row.attempt_id !== null &&
      row.attempt_status !== 'IN_PROGRESS' &&
      row.attempt_status !== 'ABANDONED';
    const published = finished && row.result_status === 'PUBLISHED';
    const state = finished
      ? resultStateOf({
          attempt_status: row.attempt_status ?? '',
          result_status: row.result_status,
          result_outcome: row.result_outcome,
          qualification_status: row.qualification_status,
        })
      : null;
    return {
      attemptNumber: row.attempt_number,
      registrationId: row.registration_id,
      examId: row.exam_id,
      examName: row.exam_name,
      attemptDate: row.attempt_at ? dayInZone(row.attempt_at, this.deps.timeZone) : null,
      attemptId: row.attempt_id,
      status: historyStatus({
        rowStatus: row.registration_status,
        attemptStatus: row.attempt_status,
      }),
      score: published && row.score !== null ? Number(row.score) : null,
      percentage: published && row.percentage !== null ? Number(row.percentage) : null,
      result: state === null ? null : state === 'NOT_PUBLISHED' ? 'PENDING' : state,
      resultPublished: published,
      rank: published ? row.rank : null,
    };
  }
}
