import { describe, expect, it } from 'vitest';

import { RAW_ELIGIBLE, RAW_REGISTERED } from '@/services/reattempt/fixtures';
import { parseEligibility, parseRegistration } from '@/services/reattempt/reattempt-parsers';
import { formatDisplayDay, formatDisplayMoney } from '@/utils/display-day';

import {
  needsPayment,
  newIdempotencyKey,
  notEligibleKey,
  registrationTone,
  summaryFromRegistration,
  targetExamId,
} from './reattempt-model';

describe('display formatting', () => {
  it('shows a calendar day as that day, whatever the browser time zone', () => {
    expect(formatDisplayDay('2026-12-01')).toBe('1 December 2026');
  });

  it('formats an instant, passes through unreadable text and handles null', () => {
    expect(formatDisplayDay('2027-01-10T09:00:00Z')).toMatch(/10 January 2027/);
    expect(formatDisplayDay('soon')).toBe('soon');
    expect(formatDisplayDay(null)).toBe('');
  });

  it('formats money in the given currency', () => {
    expect(formatDisplayMoney(500, 'INR')).toContain('500.00');
  });
});

describe('re-attempt model', () => {
  it('maps a reason to its copy key, and no reason to UNKNOWN', () => {
    expect(notEligibleKey('MAX_ATTEMPTS_REACHED')).toBe('MAX_ATTEMPTS_REACHED');
    expect(notEligibleKey(null)).toBe('UNKNOWN');
  });

  it('knows which statuses need a payment', () => {
    expect(needsPayment('PENDING_PAYMENT')).toBe(true);
    expect(needsPayment('PAYMENT_FAILED')).toBe(true);
    expect(needsPayment('REGISTERED')).toBe(false);
    expect(registrationTone('REGISTERED')).toBe('success');
    expect(registrationTone('PAYMENT_FAILED')).toBe('warning');
  });

  it('targets the chosen exam, else the server next exam', () => {
    const eligibility = parseEligibility({ data: RAW_ELIGIBLE });
    expect(targetExamId(eligibility, 'exam-9')).toBe('exam-9');
    expect(targetExamId(eligibility, null)).toBe('exam-2');
  });

  it('summarises a register answer without claiming exam access', () => {
    const summary = summaryFromRegistration(parseRegistration({ data: RAW_REGISTERED }));
    expect(summary).toMatchObject({ status: 'REGISTERED', attemptNumber: 2, examAccess: false });
  });

  it('makes a new idempotency key of an accepted length each time', () => {
    const key = newIdempotencyKey();
    expect(key.length).toBeGreaterThanOrEqual(8);
    expect(key.length).toBeLessThanOrEqual(100);
    expect(newIdempotencyKey()).not.toBe(key);
  });
});
