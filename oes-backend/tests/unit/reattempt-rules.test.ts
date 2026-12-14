import { describe, expect, it } from 'vitest';

import {
  addDays,
  attemptUsage,
  coolingPeriod,
  type CycleCandidate,
  dayInZone,
  daysBetween,
  DEFAULT_RULE_VALUES,
  type EligibilityFacts,
  eligibleCycles,
  evaluateEligibility,
  feeToDecimal,
  type FinalizedAttempt,
  formatDay,
  historyStatus,
  paymentRequired,
  REASON_CODES,
  registrationApiStatus,
  registrationOpen,
  registrationPaymentStatus,
  ruleChanged,
  type RuleValues,
  validateRule,
} from '../../src/modules/reattempt/reattempt.rules.js';
import {
  exclusionActive,
  fillShortfall,
  planFixedPaper,
  type SelectionContext,
  selectionRecord,
} from '../../src/modules/reattempt/reattempt.selection.js';

const TZ = 'Asia/Kolkata';
const NOW = new Date('2026-12-12T06:00:00Z');
const DAY_MS = 86_400_000;
const at = (iso: string) => new Date(iso);

const rule = (overrides: Partial<RuleValues> = {}): RuleValues => ({
  ...DEFAULT_RULE_VALUES,
  ...overrides,
});

const attempt = (overrides: Partial<FinalizedAttempt> = {}): FinalizedAttempt => ({
  attemptId: 'a1',
  examId: 'e1',
  examName: 'Level 1 Cycle 1',
  finishedAt: at('2026-10-01T06:00:00Z'),
  resultState: 'NOT_QUALIFIED',
  percentage: 42,
  ...overrides,
});

const cycle = (overrides: Partial<CycleCandidate> = {}): CycleCandidate => ({
  examId: 'c1',
  name: 'Level 1 Cycle 2',
  startsAt: at('2027-01-20T04:00:00Z'),
  registrationOpensAt: at('2026-12-01T00:00:00Z'),
  registrationClosesAt: at('2027-01-10T00:00:00Z'),
  currency: 'INR',
  ...overrides,
});

const facts = (overrides: Partial<EligibilityFacts> = {}): EligibilityFacts => ({
  now: NOW,
  timeZone: TZ,
  rule: rule(),
  finalized: [attempt()],
  unfinishedRegistrations: 0,
  hasActiveGrant: false,
  cycles: [cycle()],
  ...overrides,
});

describe('rule validation', () => {
  it('accepts the defaults and a paid rule', () => {
    expect(validateRule(rule())).toEqual([]);
    expect(validateRule(rule({ freeReattempt: false, reattemptFee: 250.5 }))).toEqual([]);
    expect(
      validateRule(rule({ reuseFallback: 'ALLOW_LIMITED_REUSE', limitedReuseCount: 3 })),
    ).toEqual([]);
  });

  it('rejects out-of-range numbers with the offending field', () => {
    const fields = (values: RuleValues) => validateRule(values).map((detail) => detail.field);
    expect(fields(rule({ maxAttempts: 0 }))).toEqual(['maxAttempts']);
    expect(fields(rule({ maxAttempts: 21 }))).toEqual(['maxAttempts']);
    expect(fields(rule({ maxAttempts: 2.5 }))).toEqual(['maxAttempts']);
    expect(fields(rule({ coolingPeriodDays: -1 }))).toEqual(['coolingPeriodDays']);
    expect(fields(rule({ coolingPeriodDays: 366 }))).toEqual(['coolingPeriodDays']);
    expect(fields(rule({ minimumGapDays: 400 }))).toEqual(['minimumGapDays']);
    expect(fields(rule({ freeReattempt: false, reattemptFee: -5 }))).toEqual(['reattemptFee']);
    expect(fields(rule({ freeReattempt: false, reattemptFee: 10.005 }))).toEqual(['reattemptFee']);
  });

  it('forces the fee to 0 when the re-attempt is free', () => {
    const details = validateRule(rule({ freeReattempt: true, reattemptFee: 100 }));
    expect(details).toHaveLength(1);
    expect(details[0]?.field).toBe('reattemptFee');
  });

  it('keeps the reuse fields consistent', () => {
    // Limited reuse needs a positive limit; strict has none; free reuse takes no fallback.
    expect(
      validateRule(rule({ reuseFallback: 'ALLOW_LIMITED_REUSE', limitedReuseCount: 0 })),
    ).toHaveLength(1);
    expect(
      validateRule(rule({ reuseFallback: 'STRICT_EXCLUSION', limitedReuseCount: 2 })),
    ).toHaveLength(1);
    expect(
      validateRule(
        rule({
          questionReusePolicy: 'ALLOW_REUSE',
          reuseFallback: 'ALLOW_LIMITED_REUSE',
          limitedReuseCount: 2,
        }),
      ).length,
    ).toBeGreaterThan(0);
    expect(validateRule(rule({ questionReusePolicy: 'ALLOW_REUSE' }))).toEqual([]);
    expect(validateRule(rule({ limitedReuseCount: -1 }))).toHaveLength(1);
  });
});

describe('rule versioning', () => {
  it('is a no-op when no configurable value differs', () => {
    expect(ruleChanged(rule(), rule())).toBe(false);
    expect(ruleChanged(rule({ reattemptFee: 10 }), rule({ reattemptFee: 10.0 }))).toBe(false);
  });

  it.each([
    { maxAttempts: 4 },
    { coolingPeriodDays: 10 },
    { minimumGapDays: 5 },
    { eligibilityCycleMode: 'ANY_UPCOMING_CYCLE' as const },
    { freeReattempt: false, reattemptFee: 100 },
    { questionReusePolicy: 'ALLOW_REUSE' as const },
    { reuseFallback: 'ALLOW_LIMITED_REUSE' as const, limitedReuseCount: 2 },
    { autoEligibleAfterFail: false },
  ])('is a change when %j differs', (change) => {
    expect(ruleChanged(rule(), rule(change))).toBe(true);
  });

  it('needs payment only for a paid, non-free rule', () => {
    expect(paymentRequired(rule())).toBe(false);
    expect(paymentRequired(rule({ freeReattempt: false, reattemptFee: 0 }))).toBe(false);
    expect(paymentRequired(rule({ freeReattempt: false, reattemptFee: 99 }))).toBe(true);
    expect(feeToDecimal(250)).toBe('250.00');
    expect(feeToDecimal(99.9)).toBe('99.90');
  });
});

describe('calendar days in the organization time zone', () => {
  it('moves the day across midnight by time zone', () => {
    // 20:00 UTC on 1 Nov is already 2 Nov in India (UTC+5:30), still 1 Nov in New York.
    const instant = at('2026-11-01T20:00:00Z');
    expect(dayInZone(instant, 'Asia/Kolkata')).toBe('2026-11-02');
    expect(dayInZone(instant, 'America/New_York')).toBe('2026-11-01');
    expect(dayInZone(instant, 'UTC')).toBe('2026-11-01');
  });

  it('adds days and counts days across month and year ends', () => {
    expect(addDays('2026-11-02', 30)).toBe('2026-12-02');
    expect(addDays('2026-12-30', 5)).toBe('2027-01-04');
    expect(addDays('2028-02-27', 2)).toBe('2028-02-29');
    expect(addDays('2026-12-12', 0)).toBe('2026-12-12');
    expect(daysBetween('2026-11-02', '2026-12-12')).toBe(40);
    expect(daysBetween('2026-12-12', '2026-11-02')).toBe(-40);
    expect(formatDay('2026-12-01')).toBe('1 December 2026');
    expect(formatDay('2027-03-09')).toBe('9 March 2027');
  });

  it('computes the cooling period from the attempt day in the organization zone', () => {
    // Finished 1 Nov 20:00 UTC = 2 Nov in India: 30 days later is 2 Dec, not 1 Dec.
    const finished = at('2026-11-01T20:00:00Z');
    const india = coolingPeriod(finished, 30, at('2026-12-01T10:00:00Z'), 'Asia/Kolkata');
    expect(india.eligibleFrom).toBe('2026-12-02');
    expect(india.completed).toBe(false);
    expect(india.completedDays).toBe(29);
    const newYork = coolingPeriod(finished, 30, at('2026-12-01T10:00:00Z'), 'America/New_York');
    expect(newYork.eligibleFrom).toBe('2026-12-01');
    expect(newYork.completed).toBe(true);
  });

  it('completes on the eligible day and never reports more than the required days', () => {
    const finished = at('2026-11-01T06:00:00Z');
    const onDay = coolingPeriod(finished, 30, at('2026-12-01T00:30:00Z'), 'UTC');
    expect(onDay).toMatchObject({ completed: true, completedDays: 30, eligibleFrom: '2026-12-01' });
    const later = coolingPeriod(finished, 30, at('2027-03-01T00:00:00Z'), 'UTC');
    expect(later.completedDays).toBe(30);
    expect(coolingPeriod(finished, 0, finished, 'UTC').completed).toBe(true);
  });

  it('has no cooling without a previous attempt', () => {
    expect(coolingPeriod(null, 30, NOW, TZ)).toEqual({
      requiredDays: 30,
      completedDays: 0,
      eligibleFrom: null,
      completed: true,
    });
  });
});

describe('attempt counting', () => {
  it('counts finished attempts plus registrations whose exam is not attempted yet', () => {
    expect(attemptUsage(1, 0, 3)).toEqual({ used: 1, remaining: 2, reached: false });
    expect(attemptUsage(1, 1, 3)).toEqual({ used: 2, remaining: 1, reached: false });
    expect(attemptUsage(2, 1, 3)).toEqual({ used: 3, remaining: 0, reached: true });
    expect(attemptUsage(4, 0, 3)).toEqual({ used: 4, remaining: 0, reached: true });
  });
});

describe('cycles', () => {
  const options = {
    now: NOW,
    timeZone: TZ,
    lastFinishedAt: at('2026-12-01T06:00:00Z'),
    eligibleFrom: '2026-12-31',
    minimumGapDays: 0,
  };

  it('keeps only the first cycle in NEXT_CYCLE mode, all of them in ANY_UPCOMING_CYCLE', () => {
    const cycles = [
      cycle({ examId: 'late', startsAt: at('2027-03-01T04:00:00Z') }),
      cycle({ examId: 'early', startsAt: at('2027-01-15T04:00:00Z') }),
    ];
    expect(eligibleCycles(cycles, { ...options, mode: 'NEXT_CYCLE' }).map((c) => c.examId)).toEqual(
      ['early'],
    );
    expect(
      eligibleCycles(cycles, { ...options, mode: 'ANY_UPCOMING_CYCLE' }).map((c) => c.examId),
    ).toEqual(['early', 'late']);
  });

  it('skips cycles that start before the cooling period ends or inside the minimum gap', () => {
    const cycles = [
      cycle({ examId: 'too-soon', startsAt: at('2026-12-20T04:00:00Z') }),
      cycle({ examId: 'in-gap', startsAt: at('2027-01-05T04:00:00Z') }),
      cycle({ examId: 'ok', startsAt: at('2027-02-05T04:00:00Z') }),
    ];
    const result = eligibleCycles(cycles, {
      ...options,
      minimumGapDays: 60,
      mode: 'ANY_UPCOMING_CYCLE',
    });
    expect(result.map((c) => c.examId)).toEqual(['ok']);
    const noGap = eligibleCycles(cycles, { ...options, mode: 'ANY_UPCOMING_CYCLE' });
    expect(noGap.map((c) => c.examId)).toEqual(['in-gap', 'ok']);
  });

  it('drops cycles that already started or whose registration has closed', () => {
    const cycles = [
      cycle({ examId: 'started', startsAt: new Date(NOW.getTime() - DAY_MS) }),
      cycle({ examId: 'closed', registrationClosesAt: new Date(NOW.getTime() - 1) }),
      cycle({ examId: 'open' }),
    ];
    const result = eligibleCycles(cycles, {
      ...options,
      eligibleFrom: null,
      lastFinishedAt: null,
      mode: 'ANY_UPCOMING_CYCLE',
    });
    expect(result.map((c) => c.examId)).toEqual(['open']);
  });

  it('reports whether registration is open now', () => {
    expect(registrationOpen(cycle(), NOW)).toBe(true);
    expect(registrationOpen(cycle({ registrationOpensAt: at('2026-12-20T00:00:00Z') }), NOW)).toBe(
      false,
    );
    expect(registrationOpen(cycle({ registrationClosesAt: at('2026-12-01T00:00:00Z') }), NOW)).toBe(
      false,
    );
    expect(
      registrationOpen(cycle({ registrationOpensAt: null, registrationClosesAt: null }), NOW),
    ).toBe(true);
  });
});

describe('eligibility, in order', () => {
  const reason = (overrides: Partial<EligibilityFacts>) =>
    evaluateEligibility(facts(overrides)).reasonCode;

  it('lists the reason codes of the contract', () => {
    expect(REASON_CODES).toEqual([
      'NO_PREVIOUS_ATTEMPT',
      'RESULT_NOT_PUBLISHED',
      'ALREADY_QUALIFIED',
      'ADMIN_APPROVAL_REQUIRED',
      'MAX_ATTEMPTS_REACHED',
      'ACTIVE_REGISTRATION_EXISTS',
      'COOLING_PERIOD_NOT_COMPLETED',
      'NO_ELIGIBLE_CYCLE',
    ]);
  });

  it('is eligible after a published fail, past the cooling period, with an upcoming cycle', () => {
    const result = evaluateEligibility(facts());
    expect(result.reasonCode).toBeNull();
    expect(result.message).toBeNull();
    expect(result).toMatchObject({
      previousAttempts: 1,
      maxAttempts: 3,
      remainingAttempts: 2,
      lastAttemptNumber: 1,
    });
    expect(result.cycles.map((c) => c.examId)).toEqual(['c1']);
    expect(result.cooling).toMatchObject({ eligibleFrom: '2026-10-31', completed: true });
  });

  it('1. NO_PREVIOUS_ATTEMPT without a finished attempt', () => {
    expect(reason({ finalized: [] })).toBe('NO_PREVIOUS_ATTEMPT');
  });

  it('2. RESULT_NOT_PUBLISHED when the latest result is not published', () => {
    expect(reason({ finalized: [attempt({ resultState: 'NOT_PUBLISHED' })] })).toBe(
      'RESULT_NOT_PUBLISHED',
    );
    // Earlier attempts do not matter: the latest one decides.
    expect(
      reason({
        finalized: [
          attempt({ finishedAt: at('2026-08-01T06:00:00Z') }),
          attempt({ attemptId: 'a2', resultState: 'NOT_PUBLISHED' }),
        ],
      }),
    ).toBe('RESULT_NOT_PUBLISHED');
  });

  it('3. ALREADY_QUALIFIED when any published result qualified', () => {
    expect(reason({ finalized: [attempt({ resultState: 'QUALIFIED' })] })).toBe(
      'ALREADY_QUALIFIED',
    );
    expect(
      reason({
        finalized: [
          attempt({ resultState: 'QUALIFIED', finishedAt: at('2026-08-01T06:00:00Z') }),
          attempt({ attemptId: 'a2' }),
        ],
      }),
    ).toBe('ALREADY_QUALIFIED');
  });

  it('4. ADMIN_APPROVAL_REQUIRED unless an active grant exists', () => {
    const manual = rule({ autoEligibleAfterFail: false });
    expect(reason({ rule: manual })).toBe('ADMIN_APPROVAL_REQUIRED');
    expect(reason({ rule: manual, hasActiveGrant: true })).toBeNull();
  });

  it('5. MAX_ATTEMPTS_REACHED when finished attempts and pending registrations use them all', () => {
    expect(reason({ rule: rule({ maxAttempts: 1 }) })).toBe('MAX_ATTEMPTS_REACHED');
    expect(
      reason({
        rule: rule({ maxAttempts: 2 }),
        unfinishedRegistrations: 1,
      }),
    ).toBe('MAX_ATTEMPTS_REACHED');
    // A disqualified attempt is an attempt.
    expect(
      reason({
        rule: rule({ maxAttempts: 1 }),
        finalized: [attempt({ resultState: 'DISQUALIFIED' })],
      }),
    ).toBe('MAX_ATTEMPTS_REACHED');
  });

  it('6. ACTIVE_REGISTRATION_EXISTS while a registration waits for its exam', () => {
    expect(reason({ unfinishedRegistrations: 1 })).toBe('ACTIVE_REGISTRATION_EXISTS');
  });

  it('7. COOLING_PERIOD_NOT_COMPLETED with the date in the message', () => {
    const result = evaluateEligibility(
      facts({ finalized: [attempt({ finishedAt: at('2026-12-01T06:00:00Z') })] }),
    );
    expect(result.reasonCode).toBe('COOLING_PERIOD_NOT_COMPLETED');
    expect(result.cooling.eligibleFrom).toBe('2026-12-31');
    expect(result.message).toBe('You can register for the next exam after 31 December 2026.');
    expect(result.cooling.completedDays).toBe(11);
  });

  it('8. NO_ELIGIBLE_CYCLE without an upcoming exam in range', () => {
    expect(reason({ cycles: [] })).toBe('NO_ELIGIBLE_CYCLE');
    expect(reason({ cycles: [cycle({ registrationClosesAt: at('2026-12-01T00:00:00Z') })] })).toBe(
      'NO_ELIGIBLE_CYCLE',
    );
  });

  it('lets the first failure win when several apply', () => {
    // No attempt beats everything; unpublished beats qualified; max beats active + cooling.
    expect(reason({ finalized: [], unfinishedRegistrations: 1, cycles: [] })).toBe(
      'NO_PREVIOUS_ATTEMPT',
    );
    expect(
      reason({
        finalized: [
          attempt({ resultState: 'QUALIFIED', finishedAt: at('2026-08-01T06:00:00Z') }),
          attempt({ attemptId: 'a2', resultState: 'NOT_PUBLISHED' }),
        ],
      }),
    ).toBe('RESULT_NOT_PUBLISHED');
    expect(
      reason({
        rule: rule({ maxAttempts: 2 }),
        unfinishedRegistrations: 1,
        finalized: [attempt({ finishedAt: at('2026-12-10T06:00:00Z') })],
        cycles: [],
      }),
    ).toBe('MAX_ATTEMPTS_REACHED');
    expect(
      reason({
        unfinishedRegistrations: 1,
        finalized: [attempt({ finishedAt: at('2026-12-10T06:00:00Z') })],
        cycles: [],
      }),
    ).toBe('ACTIVE_REGISTRATION_EXISTS');
  });

  it('every failing reason carries a message', () => {
    for (const overrides of [
      { finalized: [] },
      { finalized: [attempt({ resultState: 'NOT_PUBLISHED' as const })] },
      { cycles: [] },
    ]) {
      expect(evaluateEligibility(facts(overrides)).message).toEqual(expect.any(String));
    }
  });
});

describe('registration and history words', () => {
  it('derives the API status from the stored state', () => {
    const status = (
      rowStatus: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED',
      payment: string | null,
      done = false,
    ) => registrationApiStatus({ rowStatus, latestPaymentStatus: payment, examCompleted: done });
    expect(status('PENDING_PAYMENT', null)).toBe('PENDING_PAYMENT');
    expect(status('PENDING_PAYMENT', 'PENDING')).toBe('PENDING_PAYMENT');
    expect(status('PENDING_PAYMENT', 'FAILED')).toBe('PAYMENT_FAILED');
    expect(status('PENDING_PAYMENT', 'CANCELLED')).toBe('PAYMENT_FAILED');
    expect(status('CONFIRMED', 'SUCCEEDED')).toBe('REGISTERED');
    expect(status('CONFIRMED', null)).toBe('REGISTERED');
    expect(status('CONFIRMED', 'SUCCEEDED', true)).toBe('EXAM_COMPLETED');
    expect(status('CANCELLED', 'SUCCEEDED')).toBe('CANCELLED');
  });

  it('derives the payment status', () => {
    expect(registrationPaymentStatus({ rowStatus: 'CONFIRMED', latestPaymentStatus: null })).toBe(
      'NOT_REQUIRED',
    );
    expect(
      registrationPaymentStatus({ rowStatus: 'CONFIRMED', latestPaymentStatus: 'SUCCEEDED' }),
    ).toBe('PAID');
    expect(
      registrationPaymentStatus({ rowStatus: 'PENDING_PAYMENT', latestPaymentStatus: 'CREATED' }),
    ).toBe('PENDING');
    expect(
      registrationPaymentStatus({ rowStatus: 'PENDING_PAYMENT', latestPaymentStatus: 'FAILED' }),
    ).toBe('FAILED');
    expect(
      registrationPaymentStatus({ rowStatus: 'PENDING_PAYMENT', latestPaymentStatus: null }),
    ).toBe('PENDING');
  });

  it('derives the history status', () => {
    expect(historyStatus({ rowStatus: 'CANCELLED', attemptStatus: null })).toBe('CANCELLED');
    expect(historyStatus({ rowStatus: 'CONFIRMED', attemptStatus: 'IN_PROGRESS' })).toBe(
      'IN_PROGRESS',
    );
    expect(historyStatus({ rowStatus: 'CONFIRMED', attemptStatus: 'SUBMITTED' })).toBe('COMPLETED');
    expect(historyStatus({ rowStatus: 'CONFIRMED', attemptStatus: 'DISQUALIFIED' })).toBe(
      'COMPLETED',
    );
    expect(historyStatus({ rowStatus: 'CONFIRMED', attemptStatus: null })).toBe('REGISTERED');
    expect(historyStatus({ rowStatus: 'PENDING_PAYMENT', attemptStatus: null })).toBe(
      'PENDING_PAYMENT',
    );
    expect(historyStatus({ rowStatus: 'CONFIRMED', attemptStatus: 'ABANDONED' })).toBe(
      'REGISTERED',
    );
  });
});

describe('selection planning', () => {
  const seen = (entries: Record<string, string>) =>
    new Map(Object.entries(entries).map(([id, when]) => [id, at(when)]));
  const context = (overrides: Partial<SelectionContext> = {}): SelectionContext => ({
    policy: 'EXCLUDE_PREVIOUSLY_SEEN',
    fallback: 'STRICT_EXCLUSION',
    limitedReuseCount: 0,
    ruleId: 'rule-1',
    ruleVersion: 2,
    seen: seen({ q1: '2026-10-01T00:00:00Z' }),
    ...overrides,
  });

  it('excludes only with the policy and some history', () => {
    expect(exclusionActive(context())).toBe(true);
    expect(exclusionActive(context({ policy: 'ALLOW_REUSE' }))).toBe(false);
    expect(exclusionActive(context({ seen: new Map() }))).toBe(false);
    expect(exclusionActive(undefined)).toBe(false);
  });

  describe('a section short of new questions', () => {
    const candidates = [
      { questionId: 'newest', lastSeenAt: at('2026-12-01T00:00:00Z') },
      { questionId: 'oldest', lastSeenAt: at('2026-08-01T00:00:00Z') },
      { questionId: 'middle', lastSeenAt: at('2026-10-01T00:00:00Z') },
    ];

    it('is filled with nothing when there is no shortfall', () => {
      expect(
        fillShortfall({
          shortfall: 0,
          candidates,
          fallback: 'STRICT_EXCLUSION',
          limit: 0,
          alreadyReused: 0,
        }),
      ).toEqual({ kind: 'FILLED', reused: [] });
    });

    it('strict exclusion never reuses: INSUFFICIENT', () => {
      expect(
        fillShortfall({
          shortfall: 1,
          candidates,
          fallback: 'STRICT_EXCLUSION',
          limit: 0,
          alreadyReused: 0,
        }),
      ).toEqual({ kind: 'INSUFFICIENT' });
    });

    it('limited reuse takes the least recently seen first', () => {
      expect(
        fillShortfall({
          shortfall: 2,
          candidates,
          fallback: 'ALLOW_LIMITED_REUSE',
          limit: 5,
          alreadyReused: 0,
        }),
      ).toEqual({ kind: 'FILLED', reused: ['oldest', 'middle'] });
    });

    it('limited reuse respects the per-attempt limit across sections', () => {
      const base = { candidates, fallback: 'ALLOW_LIMITED_REUSE' as const, limit: 3 };
      expect(fillShortfall({ ...base, shortfall: 2, alreadyReused: 1 })).toEqual({
        kind: 'FILLED',
        reused: ['oldest', 'middle'],
      });
      expect(fillShortfall({ ...base, shortfall: 2, alreadyReused: 2 })).toEqual({
        kind: 'INSUFFICIENT',
      });
      expect(fillShortfall({ ...base, shortfall: 1, alreadyReused: 3 })).toEqual({
        kind: 'INSUFFICIENT',
      });
    });

    it('is not ready when even every seen question cannot fill it', () => {
      expect(
        fillShortfall({
          shortfall: 4,
          candidates,
          fallback: 'ALLOW_LIMITED_REUSE',
          limit: 10,
          alreadyReused: 0,
        }),
      ).toEqual({ kind: 'NOT_READY' });
      expect(
        fillShortfall({
          shortfall: 4,
          candidates,
          fallback: 'STRICT_EXCLUSION',
          limit: 0,
          alreadyReused: 0,
        }),
      ).toEqual({ kind: 'NOT_READY' });
    });

    it('breaks ties between equally old questions by id', () => {
      const same = at('2026-09-01T00:00:00Z');
      const tied = [
        { questionId: 'b', lastSeenAt: same },
        { questionId: 'a', lastSeenAt: same },
      ];
      expect(
        fillShortfall({
          shortfall: 1,
          candidates: tied,
          fallback: 'ALLOW_LIMITED_REUSE',
          limit: 1,
          alreadyReused: 0,
        }),
      ).toEqual({ kind: 'FILLED', reused: ['a'] });
    });
  });

  describe('a paper that is the same for everybody', () => {
    const ctx = (overrides: Partial<SelectionContext> = {}) =>
      context({
        seen: seen({ q1: '2026-10-01T00:00:00Z', q2: '2026-09-01T00:00:00Z' }),
        ...overrides,
      });

    it('is fresh when the student saw none of it', () => {
      expect(planFixedPaper(['q8', 'q9'], ctx())).toEqual({ kind: 'FRESH' });
    });

    it('is refused under strict exclusion when the student saw some of it', () => {
      expect(planFixedPaper(['q1', 'q9'], ctx())).toEqual({ kind: 'INSUFFICIENT' });
    });

    it('lists what repeats under limited reuse, within the limit', () => {
      const limited = ctx({ fallback: 'ALLOW_LIMITED_REUSE', limitedReuseCount: 2 });
      expect(planFixedPaper(['q1', 'q2', 'q9'], limited)).toEqual({
        kind: 'REUSED',
        reused: ['q2', 'q1'],
      });
      expect(planFixedPaper(['q1', 'q9'], limited)).toEqual({ kind: 'REUSED', reused: ['q1'] });
    });

    it('is refused when more than the limit repeats', () => {
      const limited = ctx({ fallback: 'ALLOW_LIMITED_REUSE', limitedReuseCount: 1 });
      expect(planFixedPaper(['q1', 'q2'], limited)).toEqual({ kind: 'INSUFFICIENT' });
    });

    it('counts a repeated id once', () => {
      const limited = ctx({ fallback: 'ALLOW_LIMITED_REUSE', limitedReuseCount: 1 });
      expect(planFixedPaper(['q1', 'q1'], limited)).toEqual({ kind: 'REUSED', reused: ['q1'] });
    });
  });

  it('builds the record stored on the attempt', () => {
    const ctx = context({ seen: seen({ a: '2026-10-01T00:00:00Z', b: '2026-10-02T00:00:00Z' }) });
    expect(selectionRecord(ctx, ['a'])).toEqual({
      policy: 'EXCLUDE_PREVIOUSLY_SEEN',
      fallback: 'STRICT_EXCLUSION',
      ruleId: 'rule-1',
      ruleVersion: 2,
      excludedQuestionCount: 2,
      reusedQuestionIds: ['a'],
      insufficient: false,
    });
  });
});
