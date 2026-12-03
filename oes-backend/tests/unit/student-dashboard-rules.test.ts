import { describe, expect, it } from 'vitest';

import {
  canPayNow,
  type EligibilityInput,
  evaluateExamEligibility,
  examWindow,
  paymentDisplayStatus,
  practiceUsage,
  qualificationFromOutcome,
} from '../../src/modules/student-dashboard/dashboard.rules.js';

const start = new Date('2026-12-15T04:30:00Z');
const end = new Date('2026-12-15T06:30:00Z');

describe('examWindow', () => {
  it('counts down to the start before the window opens', () => {
    const window = examWindow(new Date('2026-12-15T04:00:00Z'), start, end);
    expect(window).toEqual({ status: 'NOT_OPEN', startsInSeconds: 1800, endsInSeconds: null });
  });
  it('is open at the start instant and counts down to the end', () => {
    expect(examWindow(start, start, end)).toEqual({
      status: 'OPEN',
      startsInSeconds: null,
      endsInSeconds: 7200,
    });
  });
  it('is closed at the end instant and after', () => {
    expect(examWindow(end, start, end).status).toBe('CLOSED');
    expect(examWindow(new Date('2027-01-01T00:00:00Z'), start, end).status).toBe('CLOSED');
  });
});

const eligible: EligibilityInput = {
  examStatus: 'PUBLISHED',
  accountStatus: 'ACTIVE',
  registrationStatus: 'CONFIRMED',
  window: 'OPEN',
  maxAttempts: 1,
  finishedAttempts: 0,
  hasInProgressAttempt: false,
};

describe('evaluateExamEligibility', () => {
  it('allows an active, registered student inside the window', () => {
    expect(evaluateExamEligibility(eligible)).toEqual({ canStart: true, blockedReason: null });
  });
  it.each([
    [{ examStatus: 'CLOSED' }, 'EXAM_NOT_PUBLISHED'],
    [{ accountStatus: 'PENDING_PAYMENT' }, 'ACCOUNT_INACTIVE'],
    [{ accountStatus: 'SUSPENDED' }, 'ACCOUNT_INACTIVE'],
    [{ registrationStatus: null }, 'NOT_REGISTERED'],
    [{ registrationStatus: 'CANCELLED' as const }, 'NOT_REGISTERED'],
    [{ registrationStatus: 'PENDING_PAYMENT' as const }, 'PAYMENT_PENDING'],
    [{ window: 'NOT_OPEN' as const }, 'WINDOW_NOT_OPEN'],
    [{ window: 'CLOSED' as const }, 'WINDOW_CLOSED'],
    [{ finishedAttempts: 1 }, 'ATTEMPTS_EXHAUSTED'],
  ])('blocks %j with %s', (override, reason) => {
    expect(evaluateExamEligibility({ ...eligible, ...override })).toEqual({
      canStart: false,
      blockedReason: reason,
    });
  });
  it('lets a student resume an in-progress attempt even at the attempt limit', () => {
    expect(
      evaluateExamEligibility({ ...eligible, finishedAttempts: 1, hasInProgressAttempt: true })
        .canStart,
    ).toBe(true);
  });
});

describe('practiceUsage', () => {
  it('reports 3 of 10 used and 7 remaining', () => {
    expect(practiceUsage(3, 10)).toEqual({ usedToday: 3, dailyLimit: 10, remainingToday: 7 });
  });
  it('never reports a negative allowance and handles no attempts', () => {
    expect(practiceUsage(12, 10).remainingToday).toBe(0);
    expect(practiceUsage(0, 10)).toEqual({ usedToday: 0, dailyLimit: 10, remainingToday: 10 });
  });
});

describe('qualification and payment', () => {
  it('maps result outcomes to qualification', () => {
    expect(qualificationFromOutcome('PASS')).toBe('QUALIFIED');
    expect(qualificationFromOutcome('FAIL')).toBe('NOT_QUALIFIED');
    expect(qualificationFromOutcome('DISQUALIFIED')).toBe('NOT_QUALIFIED');
    expect(qualificationFromOutcome(null)).toBe('PENDING');
  });
  it.each([
    ['SUCCEEDED', 'ACTIVE', 'PAID'],
    ['PARTIALLY_REFUNDED', 'ACTIVE', 'PAID'],
    ['REFUNDED', 'ACTIVE', 'REFUNDED'],
    ['FAILED', 'PENDING_PAYMENT', 'FAILED'],
    ['PENDING', 'PENDING_PAYMENT', 'PROCESSING'],
    ['CREATED', 'PENDING_PAYMENT', 'PENDING'],
    [null, 'PENDING_PAYMENT', 'PENDING'],
    [null, 'ACTIVE', 'NOT_APPLICABLE'],
  ])('payment %s on a %s account is %s', (payment, account, expected) => {
    expect(paymentDisplayStatus(payment, account)).toBe(expected);
  });
  it('offers Pay Now only while the account waits and the fee is payable', () => {
    expect(canPayNow('PENDING_PAYMENT', 'PENDING')).toBe(true);
    expect(canPayNow('PENDING_PAYMENT', 'FAILED')).toBe(true);
    expect(canPayNow('PENDING_PAYMENT', 'PROCESSING')).toBe(false);
    expect(canPayNow('ACTIVE', 'PAID')).toBe(false);
    expect(canPayNow('ACTIVE', 'NOT_APPLICABLE')).toBe(false);
    expect(canPayNow('ACTIVE', 'PENDING')).toBe(false);
  });
});
