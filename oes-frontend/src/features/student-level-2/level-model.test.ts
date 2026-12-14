import { describe, expect, it } from 'vitest';

import { type ExamEligibility } from '@/types/exam-eligibility';
import { type EligibleInvitation, type InvitationExam } from '@/types/level-eligibility';

import {
  formatCountdown,
  formatWindow,
  notEligibleView,
  paymentNotice,
  startsInMs,
  startState,
} from './level-model';

const EXAM: InvitationExam = {
  examId: 'e2',
  level: 'LEVEL_2',
  levelName: 'Level 2',
  name: 'Level 2 Advanced Examination',
  status: 'OPEN',
  startAt: '2026-11-15T09:00:00Z',
  endAt: '2026-11-15T12:00:00Z',
  durationMinutes: 60,
  mode: 'ONLINE',
  slot: null,
  feeAmount: '0.00',
  feeRequired: false,
  feePaid: true,
  registrationStatus: 'CONFIRMED',
  needsSlot: false,
};

const ELIGIBILITY: ExamEligibility = {
  eligible: true,
  examId: 'e2',
  examName: EXAM.name,
  level: 'LEVEL_2',
  levelName: 'Level 2',
  mode: 'ONLINE',
  consentVersion: '1.0',
  serverTime: '2026-11-15T09:30:00Z',
  attempt: { number: 1, used: 0, max: 1, existing: null },
  checks: [{ key: 'schedule', passed: true, code: null, message: 'In window.' }],
};

const invitation = (
  exam: Partial<InvitationExam> = {},
  eligibility: ExamEligibility | null = ELIGIBILITY,
): EligibleInvitation => ({
  eligible: true,
  status: 'ELIGIBLE',
  level: 'LEVEL_2',
  levelName: 'Level 2',
  eligibilityId: 'el1',
  qualifiedAt: null,
  expiresAt: null,
  exam: { ...EXAM, ...exam },
  eligibility,
});

describe('notEligibleView', () => {
  it.each([
    ['LEVEL_1_NOT_QUALIFIED', /pass the previous level/],
    ['LEVEL_1_RESULT_PENDING', /not published|published/],
    ['NO_LEVEL_1_RESULT', /Complete the previous level/],
    ['NO_EXAM_SCHEDULED', /not scheduled/],
    ['ELIGIBILITY_EXPIRED', /ended for you/],
    ['ELIGIBILITY_REVOKED', /organizer/],
  ] as const)('explains %s in friendly words', (reason, pattern) => {
    const view = notEligibleView({ eligible: false, reason, message: null }, 'Level 2');
    expect(`${view.title} ${view.message}`).toMatch(pattern);
    expect(view.message).not.toMatch(/LEVEL_|_NOT_|undefined/);
  });

  it('uses the server message for an unknown reason', () => {
    const view = notEligibleView(
      { eligible: false, reason: 'OTHER', message: 'Come back on Monday.' },
      'Level 2',
    );
    expect(view.message).toBe('Come back on Monday.');
  });
});

describe('startState', () => {
  it('allows Start when the server says every check passed', () => {
    expect(startState(invitation())).toEqual({ canStart: true, reason: null });
  });

  it('explains with the first refused check', () => {
    const state = startState(
      invitation(
        {},
        {
          ...ELIGIBILITY,
          eligible: false,
          checks: [
            { key: 'registrationFee', passed: true, code: null, message: 'Paid.' },
            {
              key: 'examFee',
              passed: false,
              code: 'EXAM_FEE_UNPAID',
              message: 'Pay the exam fee.',
            },
          ],
        },
      ),
    );
    expect(state).toEqual({ canStart: false, reason: 'Pay the exam fee.' });
  });

  it('never starts an in-person, closed or cancelled exam', () => {
    expect(startState(invitation({ mode: 'IN_PERSON' })).canStart).toBe(false);
    expect(startState(invitation({ status: 'CLOSED' })).canStart).toBe(false);
    expect(startState(invitation({ status: 'CANCELLED' })).canStart).toBe(false);
  });

  it('without the checks, waits for the window to open', () => {
    expect(startState(invitation({ status: 'SCHEDULED' }, null)).canStart).toBe(false);
    expect(startState(invitation({ status: 'OPEN' }, null)).canStart).toBe(true);
  });
});

describe('paymentNotice', () => {
  it('asks for payment when the registration waits for it or the fee is unpaid', () => {
    expect(paymentNotice({ ...EXAM, registrationStatus: 'PENDING_PAYMENT' })).toMatch(/Payment/);
    expect(paymentNotice({ ...EXAM, feeRequired: true, feePaid: false })).toMatch(/Payment/);
  });

  it('shows nothing when nothing is due', () => {
    expect(paymentNotice(EXAM)).toBeNull();
  });
});

describe('countdown', () => {
  it('formats days and a clock, and nothing once started', () => {
    expect(formatCountdown(2 * 86_400_000 + 3_723_000)).toBe('2 days 01:02:03');
    expect(formatCountdown(86_400_000)).toBe('1 day 00:00:00');
    expect(formatCountdown(65_000)).toBe('00:01:05');
    expect(formatCountdown(0)).toBeNull();
    expect(formatCountdown(-5)).toBeNull();
  });

  it('counts from the start time on the server clock', () => {
    const start = new Date(EXAM.startAt).getTime();
    expect(startsInMs(EXAM, start - 5000, 0)).toBe(5000);
    // A browser clock 10 s behind the server: the offset corrects it.
    expect(startsInMs(EXAM, start - 15_000, 10_000)).toBe(5000);
  });
});

describe('formatWindow', () => {
  it('shows one day once and both dates for a multi-day window', () => {
    expect(formatWindow('2026-11-15T09:00:00Z', '2026-11-15T10:00:00Z', 'en-IN')).toMatch(/ to /);
    expect(formatWindow('2026-11-15T09:00:00Z', '2026-11-17T10:00:00Z', 'en-IN')).toMatch(
      /15.*to.*17/,
    );
    expect(formatWindow('bad', 'bad')).toBe('—');
  });
});
