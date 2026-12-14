import type { ErrorDetail } from '../../common/errors/app-error.js';

import {
  ELIGIBILITY_CYCLE_MODES,
  type EligibilityCycleMode,
  QUESTION_REUSE_POLICIES,
  type QuestionReusePolicy,
  REUSE_FALLBACKS,
  type ReuseFallback,
} from './reattempt.tables.js';

/**
 * Pure rules of the Level 1 re-attempt (docs/reattempt-api.md): the rule values and their
 * validation, calendar-day arithmetic in the organization time zone, attempt counting, the
 * ordered eligibility decision and the status words shown to the student. No database, no clock:
 * the caller passes the facts and the time.
 */

// --- rule values ---------------------------------------------------------------------------------

export interface RuleValues {
  readonly maxAttempts: number;
  readonly coolingPeriodDays: number;
  readonly minimumGapDays: number;
  readonly eligibilityCycleMode: EligibilityCycleMode;
  /** Major units (rupees), two decimals at most. */
  readonly reattemptFee: number;
  readonly freeReattempt: boolean;
  readonly questionReusePolicy: QuestionReusePolicy;
  readonly reuseFallback: ReuseFallback;
  readonly limitedReuseCount: number;
  readonly autoEligibleAfterFail: boolean;
}

/** Applied when an organization has configured no rule at all (decision 2). */
export const DEFAULT_RULE_VALUES: RuleValues = {
  maxAttempts: 3,
  coolingPeriodDays: 30,
  minimumGapDays: 0,
  eligibilityCycleMode: 'NEXT_CYCLE',
  reattemptFee: 0,
  freeReattempt: true,
  questionReusePolicy: 'EXCLUDE_PREVIOUSLY_SEEN',
  reuseFallback: 'STRICT_EXCLUSION',
  limitedReuseCount: 0,
  autoEligibleAfterFail: true,
};

export type RuleSource = 'DEFAULT' | 'EXAM' | 'LEVEL';

/** A rule in force: its values plus where they came from. */
export interface ResolvedRule extends RuleValues {
  /** Null for the built-in defaults. */
  readonly ruleId: string | null;
  /** 0 for the built-in defaults. */
  readonly version: number;
  readonly source: RuleSource;
  readonly examId: string | null;
  readonly effectiveFrom: Date | null;
  readonly updatedAt: Date | null;
  readonly updatedBy: string | null;
}

export const DEFAULT_RULE: ResolvedRule = {
  ...DEFAULT_RULE_VALUES,
  ruleId: null,
  version: 0,
  source: 'DEFAULT',
  examId: null,
  effectiveFrom: null,
  updatedAt: null,
  updatedBy: null,
};

const isInteger = (value: number) => Number.isInteger(value);

/** Validation of an administrator's rule (400 `details[]`). Empty when valid. */
export function validateRule(values: RuleValues): ErrorDetail[] {
  const details: ErrorDetail[] = [];
  const add = (field: string, issue: string) => details.push({ field, issue });
  if (!isInteger(values.maxAttempts) || values.maxAttempts < 1 || values.maxAttempts > 20) {
    add('maxAttempts', 'Maximum attempts must be a whole number from 1 to 20.');
  }
  if (
    !isInteger(values.coolingPeriodDays) ||
    values.coolingPeriodDays < 0 ||
    values.coolingPeriodDays > 365
  ) {
    add('coolingPeriodDays', 'The cooling period must be a whole number of days from 0 to 365.');
  }
  if (
    !isInteger(values.minimumGapDays) ||
    values.minimumGapDays < 0 ||
    values.minimumGapDays > 365
  ) {
    add('minimumGapDays', 'The minimum gap must be a whole number of days from 0 to 365.');
  }
  if (!ELIGIBILITY_CYCLE_MODES.includes(values.eligibilityCycleMode)) {
    add('eligibilityCycleMode', 'Use NEXT_CYCLE or ANY_UPCOMING_CYCLE.');
  }
  if (!Number.isFinite(values.reattemptFee) || values.reattemptFee < 0) {
    add('reattemptFee', 'The re-attempt fee cannot be negative.');
  } else if (Math.abs(values.reattemptFee * 100 - Math.round(values.reattemptFee * 100)) > 1e-6) {
    add('reattemptFee', 'The re-attempt fee can have at most two decimal places.');
  }
  if (values.freeReattempt && values.reattemptFee !== 0) {
    add(
      'reattemptFee',
      'A free re-attempt has no fee. Set the fee to 0 or turn off free re-attempt.',
    );
  }
  if (!QUESTION_REUSE_POLICIES.includes(values.questionReusePolicy)) {
    add('questionReusePolicy', 'Use EXCLUDE_PREVIOUSLY_SEEN or ALLOW_REUSE.');
  }
  if (!REUSE_FALLBACKS.includes(values.reuseFallback)) {
    add('reuseFallback', 'Use STRICT_EXCLUSION or ALLOW_LIMITED_REUSE.');
  }
  if (!isInteger(values.limitedReuseCount) || values.limitedReuseCount < 0) {
    add('limitedReuseCount', 'The reuse limit must be a whole number, 0 or more.');
  } else if (values.reuseFallback === 'ALLOW_LIMITED_REUSE' && values.limitedReuseCount < 1) {
    add('limitedReuseCount', 'Limited reuse needs a limit of at least 1 question.');
  } else if (values.reuseFallback === 'STRICT_EXCLUSION' && values.limitedReuseCount !== 0) {
    add('limitedReuseCount', 'Strict exclusion does not reuse questions: set the limit to 0.');
  }
  if (
    values.questionReusePolicy === 'ALLOW_REUSE' &&
    (values.reuseFallback !== 'STRICT_EXCLUSION' || values.limitedReuseCount !== 0)
  ) {
    add(
      'questionReusePolicy',
      'When questions may be reused freely, leave the fallback at STRICT_EXCLUSION with a limit of 0.',
    );
  }
  return details;
}

/** Whether `next` differs from `current` in any configurable value (versioning is a no-op if not). */
export function ruleChanged(current: RuleValues, next: RuleValues): boolean {
  return (
    current.maxAttempts !== next.maxAttempts ||
    current.coolingPeriodDays !== next.coolingPeriodDays ||
    current.minimumGapDays !== next.minimumGapDays ||
    current.eligibilityCycleMode !== next.eligibilityCycleMode ||
    Math.round(current.reattemptFee * 100) !== Math.round(next.reattemptFee * 100) ||
    current.freeReattempt !== next.freeReattempt ||
    current.questionReusePolicy !== next.questionReusePolicy ||
    current.reuseFallback !== next.reuseFallback ||
    current.limitedReuseCount !== next.limitedReuseCount ||
    current.autoEligibleAfterFail !== next.autoEligibleAfterFail
  );
}

/** The student is asked to pay: a fee above zero on a rule that is not free. */
export function paymentRequired(rule: Pick<RuleValues, 'freeReattempt' | 'reattemptFee'>): boolean {
  return !rule.freeReattempt && rule.reattemptFee > 0;
}

/** The two-decimal string for a `numeric(12,2)` column. */
export function feeToDecimal(fee: number): string {
  return (Math.round(fee * 100) / 100).toFixed(2);
}

// --- calendar days in the organization time zone -------------------------------------------------

/** The calendar day (`YYYY-MM-DD`) of an instant in `timeZone`. */
export function dayInZone(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

function parts(day: string): [number, number, number] {
  const [year = 0, month = 0, date = 0] = day.split('-').map(Number);
  return [year, month, date];
}

/** `YYYY-MM-DD` plus whole days (calendar arithmetic, no time zone involved). */
export function addDays(day: string, days: number): string {
  const [year, month, date] = parts(day);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const [fromYear, fromMonth, fromDate] = parts(from);
  const [toYear, toMonth, toDate] = parts(to);
  return Math.round(
    (Date.UTC(toYear, toMonth - 1, toDate) - Date.UTC(fromYear, fromMonth - 1, fromDate)) /
      86_400_000,
  );
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** `2026-12-01` -> `1 December 2026`. */
export function formatDay(day: string): string {
  const [year, month, date] = parts(day);
  return `${String(date)} ${MONTHS[month - 1] ?? ''} ${String(year)}`;
}

// --- attempts and eligibility --------------------------------------------------------------------

/** What a finished attempt's result says, as far as eligibility is concerned. */
export type AttemptResultState =
  /** Not published (provisional, withheld, pending ranking, or no result row yet). */
  'NOT_PUBLISHED' | 'QUALIFIED' | 'NOT_QUALIFIED' | 'DISQUALIFIED';

export interface FinalizedAttempt {
  readonly attemptId: string;
  readonly examId: string;
  readonly examName: string;
  /** When the attempt ended (`submitted_at`). */
  readonly finishedAt: Date;
  readonly resultState: AttemptResultState;
  readonly percentage: number | null;
}

export interface CycleCandidate {
  readonly examId: string;
  readonly name: string;
  readonly startsAt: Date;
  readonly registrationOpensAt: Date | null;
  readonly registrationClosesAt: Date | null;
  readonly currency: string;
}

export interface EligibilityFacts {
  readonly now: Date;
  readonly timeZone: string;
  /** The level's rule (or the defaults). */
  readonly rule: RuleValues;
  /** Finalized Level 1 attempts, oldest first. */
  readonly finalized: readonly FinalizedAttempt[];
  /** Registrations (not cancelled) whose exam has no finalized attempt of the student yet. */
  readonly unfinishedRegistrations: number;
  readonly hasActiveGrant: boolean;
  /** Upcoming published exams of the student's category not yet registered for, soonest first. */
  readonly cycles: readonly CycleCandidate[];
}

export const REASON_CODES = [
  'NO_PREVIOUS_ATTEMPT',
  'RESULT_NOT_PUBLISHED',
  'ALREADY_QUALIFIED',
  'ADMIN_APPROVAL_REQUIRED',
  'MAX_ATTEMPTS_REACHED',
  'ACTIVE_REGISTRATION_EXISTS',
  'COOLING_PERIOD_NOT_COMPLETED',
  'NO_ELIGIBLE_CYCLE',
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

export interface AttemptUsage {
  readonly used: number;
  readonly remaining: number;
  readonly reached: boolean;
}

/**
 * Attempts used: the finalized Level 1 attempts (disqualified ones count) plus the registrations
 * that are still waiting for their exam to be attempted.
 */
export function attemptUsage(
  finalizedAttempts: number,
  unfinishedRegistrations: number,
  maxAttempts: number,
): AttemptUsage {
  const used = finalizedAttempts + unfinishedRegistrations;
  return { used, remaining: Math.max(0, maxAttempts - used), reached: used >= maxAttempts };
}

export interface CoolingPeriod {
  readonly requiredDays: number;
  readonly completedDays: number;
  /** `YYYY-MM-DD` in the organization time zone; null without a previous attempt. */
  readonly eligibleFrom: string | null;
  readonly completed: boolean;
}

/**
 * The cooling period after the last finalized attempt: the attempt's calendar day (organization
 * time zone) plus `requiredDays`. Registration is allowed from `eligibleFrom` on.
 */
export function coolingPeriod(
  lastFinishedAt: Date | null,
  requiredDays: number,
  now: Date,
  timeZone: string,
): CoolingPeriod {
  if (!lastFinishedAt) {
    return { requiredDays, completedDays: 0, eligibleFrom: null, completed: true };
  }
  const lastDay = dayInZone(lastFinishedAt, timeZone);
  const today = dayInZone(now, timeZone);
  const eligibleFrom = addDays(lastDay, requiredDays);
  return {
    requiredDays,
    completedDays: Math.min(requiredDays, Math.max(0, daysBetween(lastDay, today))),
    eligibleFrom,
    completed: today >= eligibleFrom,
  };
}

/** Whether a cycle's registration is open now (a missing bound is open on that side). */
export function registrationOpen(cycle: CycleCandidate, now: Date): boolean {
  return (
    (cycle.registrationOpensAt === null || cycle.registrationOpensAt <= now) &&
    (cycle.registrationClosesAt === null || cycle.registrationClosesAt > now)
  );
}

/**
 * The cycles a student could register for: not closed, starting after the cooling period and at
 * least `minimumGapDays` after the last attempt. `NEXT_CYCLE` keeps only the first of them.
 */
export function eligibleCycles(
  cycles: readonly CycleCandidate[],
  options: {
    readonly now: Date;
    readonly timeZone: string;
    readonly lastFinishedAt: Date | null;
    readonly eligibleFrom: string | null;
    readonly minimumGapDays: number;
    readonly mode: EligibilityCycleMode;
  },
): CycleCandidate[] {
  const lastDay = options.lastFinishedAt
    ? dayInZone(options.lastFinishedAt, options.timeZone)
    : null;
  const earliest = [lastDay ? addDays(lastDay, options.minimumGapDays) : null, options.eligibleFrom]
    .filter((day): day is string => day !== null)
    .sort()
    .at(-1);
  const upcoming = cycles
    .filter(
      (cycle) =>
        cycle.startsAt > options.now &&
        (cycle.registrationClosesAt === null || cycle.registrationClosesAt > options.now) &&
        (earliest === undefined || dayInZone(cycle.startsAt, options.timeZone) >= earliest),
    )
    .sort(
      (a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.examId.localeCompare(b.examId),
    );
  return options.mode === 'NEXT_CYCLE' ? upcoming.slice(0, 1) : upcoming;
}

export interface EligibilityEvaluation {
  readonly reasonCode: ReasonCode | null;
  readonly message: string | null;
  readonly previousAttempts: number;
  readonly maxAttempts: number;
  readonly remainingAttempts: number;
  readonly cooling: CoolingPeriod;
  readonly lastAttempt: FinalizedAttempt | null;
  /** Ordinal of the last finalized attempt (1-based). */
  readonly lastAttemptNumber: number | null;
  readonly cycles: readonly CycleCandidate[];
}

export const REASON_MESSAGES: Readonly<
  Record<Exclude<ReasonCode, 'COOLING_PERIOD_NOT_COMPLETED'>, string>
> = {
  NO_PREVIOUS_ATTEMPT: 'Complete your first Level 1 attempt to unlock a re-attempt.',
  RESULT_NOT_PUBLISHED:
    'Your latest result has not been published yet. We will let you know as soon as it is.',
  ALREADY_QUALIFIED: 'Congratulations, you have already qualified for Level 1.',
  ADMIN_APPROVAL_REQUIRED:
    'Your re-attempt needs approval from the organizers. Please contact them to continue.',
  MAX_ATTEMPTS_REACHED: 'You have used all the attempts allowed for Level 1.',
  ACTIVE_REGISTRATION_EXISTS: 'You are already registered for your next attempt. Good luck!',
  NO_ELIGIBLE_CYCLE:
    'There is no upcoming exam open for your re-attempt yet. Please check back soon.',
};

/** The ordered decision of decision 3: the first failure wins. */
export function evaluateEligibility(facts: EligibilityFacts): EligibilityEvaluation {
  const { finalized, rule, now, timeZone } = facts;
  const last = finalized.at(-1) ?? null;
  const usage = attemptUsage(finalized.length, facts.unfinishedRegistrations, rule.maxAttempts);
  const cooling = coolingPeriod(last?.finishedAt ?? null, rule.coolingPeriodDays, now, timeZone);
  const cycles = eligibleCycles(facts.cycles, {
    now,
    timeZone,
    lastFinishedAt: last?.finishedAt ?? null,
    eligibleFrom: cooling.eligibleFrom,
    minimumGapDays: rule.minimumGapDays,
    mode: rule.eligibilityCycleMode,
  });
  const result = (
    reasonCode: ReasonCode | null,
    message: string | null,
  ): EligibilityEvaluation => ({
    reasonCode,
    message,
    previousAttempts: finalized.length,
    maxAttempts: rule.maxAttempts,
    remainingAttempts: usage.remaining,
    cooling,
    lastAttempt: last,
    lastAttemptNumber: last ? finalized.length : null,
    cycles,
  });
  const fail = (code: Exclude<ReasonCode, 'COOLING_PERIOD_NOT_COMPLETED'>) =>
    result(code, REASON_MESSAGES[code]);

  if (!last) return fail('NO_PREVIOUS_ATTEMPT');
  if (last.resultState === 'NOT_PUBLISHED') return fail('RESULT_NOT_PUBLISHED');
  if (finalized.some((attempt) => attempt.resultState === 'QUALIFIED')) {
    return fail('ALREADY_QUALIFIED');
  }
  if (!rule.autoEligibleAfterFail && !facts.hasActiveGrant) return fail('ADMIN_APPROVAL_REQUIRED');
  if (usage.reached) return fail('MAX_ATTEMPTS_REACHED');
  if (facts.unfinishedRegistrations > 0) return fail('ACTIVE_REGISTRATION_EXISTS');
  if (!cooling.completed && cooling.eligibleFrom) {
    return result(
      'COOLING_PERIOD_NOT_COMPLETED',
      `You can register for the next exam after ${formatDay(cooling.eligibleFrom)}.`,
    );
  }
  if (cycles.length === 0) return fail('NO_ELIGIBLE_CYCLE');
  return result(null, null);
}

// --- registration and history words --------------------------------------------------------------

export type RegistrationRowStatus = 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED';
export type RegistrationApiStatus =
  'PENDING_PAYMENT' | 'REGISTERED' | 'CANCELLED' | 'PAYMENT_FAILED' | 'EXAM_COMPLETED';
export type RegistrationPaymentStatus = 'NOT_REQUIRED' | 'PENDING' | 'PAID' | 'FAILED';

/** Payment row statuses that mean the money was received. */
const PAID_ROWS: readonly string[] = ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'];
/** Payment row statuses of an attempt that did not complete. */
const FAILED_ROWS: readonly string[] = ['FAILED', 'CANCELLED'];

/** The payment state of a registration, from the stored state only. */
export function registrationPaymentStatus(input: {
  readonly rowStatus: RegistrationRowStatus;
  readonly latestPaymentStatus: string | null;
}): RegistrationPaymentStatus {
  const payment = input.latestPaymentStatus;
  if (payment && PAID_ROWS.includes(payment)) return 'PAID';
  if (input.rowStatus === 'CONFIRMED') return 'NOT_REQUIRED';
  if (payment && FAILED_ROWS.includes(payment)) return 'FAILED';
  return 'PENDING';
}

/** The API status of a registration (decision 1). */
export function registrationApiStatus(input: {
  readonly rowStatus: RegistrationRowStatus;
  readonly latestPaymentStatus: string | null;
  readonly examCompleted: boolean;
}): RegistrationApiStatus {
  if (input.rowStatus === 'CANCELLED') return 'CANCELLED';
  if (input.rowStatus === 'CONFIRMED') return input.examCompleted ? 'EXAM_COMPLETED' : 'REGISTERED';
  const payment = input.latestPaymentStatus;
  return payment && FAILED_ROWS.includes(payment) ? 'PAYMENT_FAILED' : 'PENDING_PAYMENT';
}

export type HistoryStatus =
  'REGISTERED' | 'PENDING_PAYMENT' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

/** The status of one row of the attempt history. */
export function historyStatus(input: {
  readonly rowStatus: RegistrationRowStatus;
  readonly attemptStatus: string | null;
}): HistoryStatus {
  if (input.rowStatus === 'CANCELLED') return 'CANCELLED';
  if (input.attemptStatus === 'IN_PROGRESS') return 'IN_PROGRESS';
  if (input.attemptStatus && input.attemptStatus !== 'ABANDONED') return 'COMPLETED';
  return input.rowStatus === 'CONFIRMED' ? 'REGISTERED' : 'PENDING_PAYMENT';
}
