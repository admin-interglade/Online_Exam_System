import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  RAW_CYCLE,
  RAW_ELIGIBLE,
  RAW_HISTORY,
  RAW_NOT_ELIGIBLE,
  RAW_PAID_FEE,
  RAW_PENDING,
  RAW_REGISTERED,
  RAW_REGISTRATION_STATUS,
  RAW_RULE,
} from './fixtures';
import {
  parseAttemptHistory,
  parseCycles,
  parseEligibility,
  parseOrder,
  parseRegistration,
  parseRegistrationStatus,
  parseRule,
  parseRuleHistory,
  parseRuleSave,
  readConflictReason,
} from './reattempt-parsers';

const wrap = (data: unknown) => ({ data });

describe('parseEligibility', () => {
  it('reads an eligible answer', () => {
    const view = parseEligibility(wrap(RAW_ELIGIBLE));
    expect(view).toMatchObject({
      eligible: true,
      reasonCode: null,
      remainingAttempts: 2,
      fee: { free: true, required: false, currency: 'INR' },
      nextEligibleExam: { examId: 'exam-2' },
      lastAttempt: { result: 'NOT_QUALIFIED', scorePercentage: 48.5 },
    });
  });

  it('reads a not-eligible answer with its reason and message', () => {
    const view = parseEligibility(wrap(RAW_NOT_ELIGIBLE));
    expect(view.reasonCode).toBe('COOLING_PERIOD_NOT_COMPLETED');
    expect(view.coolingPeriod?.eligibleFrom).toBe('2026-12-01');
    expect(view.message).toContain('1 December 2026');
  });

  it('turns a reason this version does not know into UNKNOWN', () => {
    expect(
      parseEligibility(wrap({ ...RAW_NOT_ELIGIBLE, reasonCode: 'SOMETHING_NEW' })).reasonCode,
    ).toBe('UNKNOWN');
  });

  it('reads a decimal-string fee', () => {
    const view = parseEligibility(wrap({ ...RAW_ELIGIBLE, fee: RAW_PAID_FEE }));
    expect(view.fee).toEqual({ amount: 500, currency: 'INR', required: true, free: false });
  });

  it('accepts missing optional blocks', () => {
    const view = parseEligibility(
      wrap({
        eligible: false,
        reasonCode: 'NO_PREVIOUS_ATTEMPT',
        message: 'Take Level 1 first.',
        previousAttempts: 0,
        maxAttempts: 3,
        remainingAttempts: 3,
      }),
    );
    expect(view.lastAttempt).toBeNull();
    expect(view.fee).toBeNull();
    expect(view.activeRegistration).toBeNull();
  });

  it('rejects a body without eligibility, counts or a data envelope', () => {
    expect(() => parseEligibility({ eligible: true })).toThrow(ApiError);
    expect(() => parseEligibility(wrap({ ...RAW_ELIGIBLE, eligible: 'yes' }))).toThrow(ApiError);
    expect(() => parseEligibility(wrap({ ...RAW_ELIGIBLE, remainingAttempts: -1 }))).toThrow(
      ApiError,
    );
    expect(() => parseEligibility(wrap({ ...RAW_ELIGIBLE, fee: { amount: 1 } }))).toThrow(ApiError);
    expect(() => parseEligibility(wrap(null))).toThrow(ApiError);
  });
});

describe('parseCycles', () => {
  it('reads a list, including an empty one', () => {
    expect(parseCycles(wrap([RAW_CYCLE]))[0]).toMatchObject({
      examId: 'exam-2',
      registrationOpen: true,
    });
    expect(parseCycles(wrap([]))).toEqual([]);
  });

  it('rejects a cycle without an exam id', () => {
    expect(() => parseCycles(wrap([{ ...RAW_CYCLE, examId: '' }]))).toThrow(ApiError);
    expect(() => parseCycles(wrap({}))).toThrow(ApiError);
  });
});

describe('parseRegistration and parseOrder', () => {
  it('reads a free registration', () => {
    expect(parseRegistration(wrap(RAW_REGISTERED))).toMatchObject({
      status: 'REGISTERED',
      paymentRequired: false,
      payment: null,
    });
  });

  it('reads a paid registration with its payment', () => {
    const view = parseRegistration(wrap(RAW_PENDING));
    expect(view.payment).toMatchObject({ paymentId: 'PAY-9', orderId: 'order_9', amount: 500 });
  });

  it('rejects a payment-required registration without payment data', () => {
    expect(() => parseRegistration(wrap({ ...RAW_PENDING, payment: null }))).toThrow(ApiError);
    expect(() => parseRegistration(wrap({ ...RAW_PENDING, status: 'DONE' }))).toThrow(ApiError);
  });

  it('reads an order next to the registration id, or nested', () => {
    const flat = parseOrder(wrap({ registrationId: 'reg-1', ...RAW_PENDING.payment }));
    expect(flat.payment.orderId).toBe('order_9');
    const nested = parseOrder(wrap({ registrationId: 'reg-1', payment: RAW_PENDING.payment }));
    expect(nested.payment.paymentId).toBe('PAY-9');
    expect(() => parseOrder(wrap({ paymentId: 'PAY-9' }))).toThrow(ApiError);
  });
});

describe('parseRegistrationStatus', () => {
  it('reads the status view', () => {
    expect(parseRegistrationStatus(wrap(RAW_REGISTRATION_STATUS))).toMatchObject({
      status: 'REGISTERED',
      paymentStatus: 'NOT_REQUIRED',
      examAccess: true,
    });
  });

  it('rejects an unknown status', () => {
    expect(() =>
      parseRegistrationStatus(wrap({ ...RAW_REGISTRATION_STATUS, status: 'MAYBE' })),
    ).toThrow(ApiError);
  });
});

describe('parseAttemptHistory', () => {
  it('keeps the score of a published result', () => {
    const [first] = parseAttemptHistory(wrap(RAW_HISTORY));
    expect(first).toMatchObject({ percentage: 48.5, result: 'NOT_QUALIFIED', rank: 120 });
  });

  it('drops score, result and rank of an unpublished result', () => {
    const second = parseAttemptHistory(wrap(RAW_HISTORY))[1];
    expect(second).toMatchObject({
      resultPublished: false,
      percentage: null,
      score: null,
      result: null,
      rank: null,
    });
  });

  it('rejects a row without its publication flag', () => {
    expect(() =>
      parseAttemptHistory(wrap([{ ...RAW_HISTORY[0], resultPublished: undefined }])),
    ).toThrow(ApiError);
  });
});

describe('rules', () => {
  it('reads a rule, bare or wrapped, with a decimal-string fee', () => {
    expect(parseRule(wrap(RAW_RULE))).toMatchObject({
      version: 2,
      source: 'LEVEL',
      reattemptFee: 0,
    });
    expect(parseRule(wrap({ active: RAW_RULE })).maxAttempts).toBe(3);
  });

  it('rejects a rule with an unknown mode', () => {
    expect(() => parseRule(wrap({ ...RAW_RULE, eligibilityCycleMode: 'SOMETIMES' }))).toThrow(
      ApiError,
    );
  });

  it('reads the history newest first from a list or an object', () => {
    const older = { ...RAW_RULE, ruleId: 'rule-1', version: 1 };
    expect(parseRuleHistory(wrap([older, RAW_RULE])).map((rule) => rule.version)).toEqual([2, 1]);
    expect(parseRuleHistory(wrap({ history: [older, RAW_RULE] }))).toHaveLength(2);
  });

  it('reads the save answer and whether it changed anything', () => {
    expect(parseRuleSave(wrap({ ...RAW_RULE, changed: false })).changed).toBe(false);
    expect(parseRuleSave(wrap({ rule: RAW_RULE, changed: true }))).toMatchObject({
      changed: true,
      rule: { version: 2 },
    });
  });
});

describe('readConflictReason', () => {
  it('finds a known reason code in the details', () => {
    expect(readConflictReason([{ field: 'examId', issue: 'MAX_ATTEMPTS_REACHED' }])).toBe(
      'MAX_ATTEMPTS_REACHED',
    );
    expect(readConflictReason([{ field: 'x', issue: 'other' }])).toBeNull();
  });
});
