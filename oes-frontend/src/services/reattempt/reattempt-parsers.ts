import {
  bool,
  count,
  isRecord,
  list,
  nullableText,
  oneOf,
  parseEnvelope,
  record,
  ShapeError,
  text,
  type UnknownRecord,
} from '@/services/api/response-narrowing';
import {
  type ActiveRegistration,
  type AttemptHistoryItem,
  type AttemptHistoryStatus,
  type AttemptResult,
  type CoolingPeriod,
  type CycleMode,
  type LastAttempt,
  type NextEligibleExam,
  type QuestionReusePolicy,
  REASON_CODES,
  type ReattemptCycle,
  type ReattemptEligibility,
  type ReattemptFee,
  type ReattemptOrder,
  type ReattemptPayment,
  type ReattemptPaymentStatus,
  type ReattemptReason,
  type ReattemptRegistration,
  type ReattemptRegistrationStatus,
  type ReattemptRegistrationStatusView,
  type ReattemptRule,
  REGISTRATION_STATUSES,
  RESULT_VALUES,
  type ReuseFallback,
  type RuleSaveResult,
  type RuleSource,
} from '@/types/reattempt';

/*
 * Strict readers for the re-attempt responses (docs/reattempt-api.md). A missing id, status or
 * count is a broken response and becomes an ApiError: eligibility is never guessed.
 */

const HISTORY_STATUSES = [
  'REGISTERED',
  'PENDING_PAYMENT',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
] as const satisfies readonly AttemptHistoryStatus[];
const PAYMENT_STATUSES = [
  'NOT_REQUIRED',
  'PENDING',
  'PAID',
  'FAILED',
] as const satisfies readonly ReattemptPaymentStatus[];
const CYCLE_MODES = ['NEXT_CYCLE', 'ANY_UPCOMING_CYCLE'] as const satisfies readonly CycleMode[];
const REUSE_POLICIES = [
  'EXCLUDE_PREVIOUSLY_SEEN',
  'ALLOW_REUSE',
] as const satisfies readonly QuestionReusePolicy[];
const REUSE_FALLBACKS = [
  'STRICT_EXCLUSION',
  'ALLOW_LIMITED_REUSE',
] as const satisfies readonly ReuseFallback[];
const RULE_SOURCES = ['DEFAULT', 'LEVEL', 'EXAM'] as const satisfies readonly RuleSource[];

const nullable = <T>(value: unknown, read: (item: unknown) => T): T | null =>
  value === null || value === undefined ? null : read(value);

/** A non-negative amount: a number, or a decimal string (as PostgreSQL `numeric` serializes). */
export function money(value: unknown): number {
  const parsed =
    typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isFinite(parsed) || parsed < 0) throw new ShapeError();
  return parsed;
}

function percent(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

function currency(value: unknown): string {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(code)) throw new ShapeError();
  return code;
}

function readFee(value: unknown): ReattemptFee {
  const raw = record(value);
  return {
    amount: money(raw.amount),
    currency: currency(raw.currency),
    required: bool(raw.required),
    free: bool(raw.free),
  };
}

function readReason(value: unknown): ReattemptReason | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new ShapeError();
  return REASON_CODES.find((code) => code === value) ?? 'UNKNOWN';
}

function readCooling(value: unknown): CoolingPeriod {
  const raw = record(value);
  return {
    requiredDays: count(raw.requiredDays),
    completedDays: count(raw.completedDays),
    eligibleFrom: nullableText(raw.eligibleFrom),
  };
}

function readResult(value: unknown): AttemptResult {
  return oneOf(value, RESULT_VALUES);
}

function readLastAttempt(value: unknown): LastAttempt {
  const raw = record(value);
  return {
    attemptNumber: count(raw.attemptNumber),
    examName: text(raw.examName),
    attemptDate: nullableText(raw.attemptDate),
    scorePercentage: nullable(raw.scorePercentage, percent),
    result: nullable(raw.result, readResult),
  };
}

function readNextExam(value: unknown): NextEligibleExam {
  const raw = record(value);
  return {
    examId: text(raw.examId),
    name: text(raw.name),
    examDate: nullableText(raw.examDate),
    registrationOpensAt: nullableText(raw.registrationOpensAt),
    registrationDeadline: nullableText(raw.registrationDeadline),
  };
}

function readStatus(value: unknown): ReattemptRegistrationStatus {
  return oneOf(value, REGISTRATION_STATUSES);
}

function readActive(value: unknown): ActiveRegistration {
  const raw = record(value);
  return { registrationId: text(raw.registrationId), status: readStatus(raw.status) };
}

export const parseEligibility = (payload: unknown): ReattemptEligibility =>
  parseEnvelope(payload, 're-attempt eligibility', (data) => {
    const raw = record(data);
    return {
      eligible: bool(raw.eligible),
      reasonCode: readReason(raw.reasonCode),
      message: nullableText(raw.message),
      previousAttempts: count(raw.previousAttempts),
      maxAttempts: count(raw.maxAttempts),
      remainingAttempts: count(raw.remainingAttempts),
      coolingPeriod: nullable(raw.coolingPeriod, readCooling),
      lastAttempt: nullable(raw.lastAttempt, readLastAttempt),
      nextEligibleExam: nullable(raw.nextEligibleExam, readNextExam),
      fee: nullable(raw.fee, readFee),
      activeRegistration: nullable(raw.activeRegistration, readActive),
      ruleVersion: nullable(raw.ruleVersion, count),
    };
  });

export const parseCycles = (payload: unknown): ReattemptCycle[] =>
  parseEnvelope(payload, 're-attempt cycles', (data) =>
    list(data).map((item): ReattemptCycle => {
      const raw = record(item);
      return {
        examId: text(raw.examId),
        name: text(raw.name),
        examDate: nullableText(raw.examDate),
        startsAt: nullableText(raw.startsAt),
        registrationOpensAt: nullableText(raw.registrationOpensAt),
        registrationDeadline: nullableText(raw.registrationDeadline),
        registrationOpen: bool(raw.registrationOpen),
        fee: nullable(raw.fee, readFee),
      };
    }),
  );

/** The order the checkout needs; whitelisted fields only. */
function readPayment(value: unknown): ReattemptPayment {
  const raw = record(value);
  const checkoutRequired = raw.checkoutRequired !== false;
  const orderId = nullableText(raw.orderId ?? raw.gatewayOrderId);
  if (checkoutRequired && !orderId) throw new ShapeError();
  return {
    paymentId: text(raw.paymentId),
    orderId,
    amount: money(raw.amount),
    currency: currency(raw.currency),
    gatewayKey: nullableText(raw.gatewayKey),
    checkoutRequired,
  };
}

export const parseRegistration = (payload: unknown): ReattemptRegistration =>
  parseEnvelope(payload, 're-attempt registration', (data) => {
    const raw = record(data);
    const paymentRequired = bool(raw.paymentRequired);
    const payment = nullable(raw.payment, readPayment);
    if (paymentRequired && payment === null) throw new ShapeError();
    return {
      registrationId: text(raw.registrationId),
      attemptNumber: count(raw.attemptNumber),
      examId: text(raw.examId),
      examName: text(raw.examName),
      paymentRequired,
      status: readStatus(raw.status),
      payment,
    };
  });

export const parseOrder = (payload: unknown): ReattemptOrder =>
  parseEnvelope(payload, 're-attempt payment order', (data) => {
    const raw = record(data);
    // The order's fields sit next to `registrationId`, or inside a `payment` object.
    return {
      registrationId: text(raw.registrationId),
      payment: readPayment(isRecord(raw.payment) ? raw.payment : raw),
    };
  });

export const parseRegistrationStatus = (payload: unknown): ReattemptRegistrationStatusView =>
  parseEnvelope(payload, 're-attempt registration status', (data) => {
    const raw = record(data);
    return {
      registrationId: text(raw.registrationId),
      examId: text(raw.examId),
      examName: text(raw.examName),
      attemptNumber: count(raw.attemptNumber),
      registrationType: oneOf(raw.registrationType, ['INITIAL', 'REATTEMPT'] as const),
      status: readStatus(raw.status),
      paymentStatus: oneOf(raw.paymentStatus, PAYMENT_STATUSES),
      examAccess: bool(raw.examAccess),
      amount: nullable(raw.amount, money),
      registeredAt: nullableText(raw.registeredAt),
    };
  });

/**
 * Attempt history. Score, percentage, result and rank exist only for a published result: a
 * payload that sends them for an unpublished one is ignored for those fields.
 */
export const parseAttemptHistory = (payload: unknown): AttemptHistoryItem[] =>
  parseEnvelope(payload, 'attempt history', (data) =>
    list(data).map((item): AttemptHistoryItem => {
      const raw = record(item);
      const published = bool(raw.resultPublished);
      return {
        attemptNumber: count(raw.attemptNumber),
        registrationId: nullableText(raw.registrationId),
        examId: text(raw.examId),
        examName: text(raw.examName),
        attemptDate: nullableText(raw.attemptDate),
        attemptId: nullableText(raw.attemptId),
        status: oneOf(raw.status, HISTORY_STATUSES),
        score: published ? nullable(raw.score, percent) : null,
        percentage: published ? nullable(raw.percentage, percent) : null,
        result: published ? nullable(raw.result, readResult) : null,
        resultPublished: published,
        rank: published ? nullable(raw.rank, count) : null,
      };
    }),
  );

/* ------------------------------ Admin rules ------------------------------ */

export function readRule(value: unknown): ReattemptRule {
  const raw = record(value);
  return {
    ruleId: nullableText(raw.ruleId),
    version: nullable(raw.version, count),
    source: oneOf(raw.source, RULE_SOURCES),
    examId: nullableText(raw.examId),
    maxAttempts: count(raw.maxAttempts),
    coolingPeriodDays: count(raw.coolingPeriodDays),
    minimumGapDays: count(raw.minimumGapDays),
    eligibilityCycleMode: oneOf(raw.eligibilityCycleMode, CYCLE_MODES),
    reattemptFee: money(raw.reattemptFee),
    freeReattempt: bool(raw.freeReattempt),
    questionReusePolicy: oneOf(raw.questionReusePolicy, REUSE_POLICIES),
    reuseFallback: oneOf(raw.reuseFallback, REUSE_FALLBACKS),
    limitedReuseCount: count(raw.limitedReuseCount),
    autoEligibleAfterFail: bool(raw.autoEligibleAfterFail),
    effectiveFrom: nullableText(raw.effectiveFrom),
    updatedAt: nullableText(raw.updatedAt),
    updatedBy: nullableText(raw.updatedBy),
  };
}

/** The active rule: the rule itself, or wrapped as `{ active }` / `{ rule }`. */
function unwrapRule(data: unknown): unknown {
  if (!isRecord(data)) return data;
  return data.active ?? data.rule ?? data;
}

export const parseRule = (payload: unknown): ReattemptRule =>
  parseEnvelope(payload, 're-attempt rule', (data) => readRule(unwrapRule(data)));

/** Every version, newest first: a bare list, or `{ history }` / `{ versions }` / `{ items }`. */
export const parseRuleHistory = (payload: unknown): ReattemptRule[] =>
  parseEnvelope(payload, 're-attempt rule history', (data) => {
    const raw: UnknownRecord | null = isRecord(data) ? data : null;
    const items = raw ? (raw.history ?? raw.versions ?? raw.items) : data;
    return list(items)
      .map(readRule)
      .sort((a, b) => (b.version ?? 0) - (a.version ?? 0));
  });

export const parseRuleSave = (payload: unknown): RuleSaveResult =>
  parseEnvelope(payload, 're-attempt rule save', (data) => {
    const raw = record(data);
    return { rule: readRule(unwrapRule(raw)), changed: raw.changed !== false };
  });

/** The reason code of a 409 `REATTEMPT_NOT_ELIGIBLE` (`details[].issue`), when it is known. */
export function readConflictReason(
  details: ReadonlyArray<{ field: string; issue: string }>,
): ReattemptReason | null {
  for (const detail of details) {
    const known = REASON_CODES.find((code) => code === detail.issue);
    if (known) return known;
  }
  return null;
}
