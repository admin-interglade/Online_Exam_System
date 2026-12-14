import { describe, expect, it } from 'vitest';

import {
  type AttemptFacts,
  attemptsCheck,
  categoryCheck,
  CHECK_KEYS,
  type Checks,
  computeExpiresAt,
  consentCheck,
  examFeeCheck,
  examFeeRequired,
  failedCodes,
  failedDetails,
  feeCheck,
  isEligible,
  isVerifiedPayment,
  levelCheck,
  levelKey,
  MESSAGES,
  modeOfLevel,
  prerequisiteState,
  reattemptFeeRequired,
  registrationCheck,
  scheduleCheck,
  summarizeAttempts,
} from '../../src/modules/exam-attempts/exam-attempts.rules.js';

const NOW = new Date('2026-10-30T09:00:00Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

const attempt = (overrides: Partial<AttemptFacts> = {}): AttemptFacts => ({
  id: 'a1',
  status: 'SUBMITTED',
  attemptNumber: 1,
  startedAt: at(-90),
  expiresAt: at(-45),
  submittedAt: at(-50),
  ...overrides,
});

describe('registration fee', () => {
  it('counts only verified successful payments', () => {
    expect(isVerifiedPayment('SUCCEEDED')).toBe(true);
    expect(isVerifiedPayment('PARTIALLY_REFUNDED')).toBe(true);
    for (const status of ['CREATED', 'PENDING', 'FAILED', 'CANCELLED', 'REFUNDED', 'ABANDONED']) {
      expect(isVerifiedPayment(status), status).toBe(false);
    }
  });

  it('uses the exact messages', () => {
    expect(feeCheck(true)).toEqual({
      passed: true,
      code: null,
      message: 'Registration fee is paid.',
    });
    expect(feeCheck(false)).toEqual({
      passed: false,
      code: 'FEE_UNPAID',
      message: 'Registration fee payment is required before starting this exam.',
    });
  });
});

describe('registration for the exam', () => {
  it('passes only when confirmed', () => {
    expect(registrationCheck('CONFIRMED').passed).toBe(true);
    expect(registrationCheck('PENDING_PAYMENT')).toMatchObject({
      passed: false,
      code: 'REGISTRATION_PENDING',
      message: 'Your exam registration is not confirmed yet.',
    });
    expect(registrationCheck('CANCELLED')).toMatchObject({
      code: 'REGISTRATION_CANCELLED',
      message: 'Your exam registration was cancelled.',
    });
    expect(registrationCheck(null)).toMatchObject({
      code: 'NOT_REGISTERED',
      message: 'You are not registered for this exam.',
    });
  });
});

describe('category', () => {
  const base = {
    studentCategoryId: 'c1',
    categoryStatus: 'ASSIGNED' as const,
    examCategoryId: 'c1',
  };
  it('needs an assigned category equal to the exam’s', () => {
    expect(categoryCheck(base).passed).toBe(true);
    const failed = categoryCheck({ ...base, examCategoryId: 'c2' });
    expect(failed).toMatchObject({
      passed: false,
      code: 'CATEGORY_MISMATCH',
      message: 'You are not eligible for this exam category.',
    });
    expect(categoryCheck({ ...base, studentCategoryId: null }).passed).toBe(false);
    expect(categoryCheck({ ...base, categoryStatus: 'PENDING_REVIEW' }).passed).toBe(false);
  });
});

describe('exam fee', () => {
  it('is due only for level 2+, when the exam asks for it, before the first attempt', () => {
    const due = {
      sequence: 2,
      flag: true,
      feeAmount: 500,
      completedAttempts: 0,
      running: false,
    };
    expect(examFeeRequired(due)).toBe(true);
    expect(examFeeRequired({ ...due, sequence: 1 })).toBe(false);
    expect(examFeeRequired({ ...due, flag: false })).toBe(false);
    expect(examFeeRequired({ ...due, feeAmount: 0 })).toBe(false);
    expect(examFeeRequired({ ...due, completedAttempts: 1 })).toBe(false);
    expect(examFeeRequired({ ...due, running: true })).toBe(false);
    expect(examFeeCheck({ required: false, paid: false })).toMatchObject({ passed: true });
    expect(examFeeCheck({ required: true, paid: true })).toMatchObject({ passed: true });
    expect(examFeeCheck({ required: true, paid: false })).toEqual({
      passed: false,
      code: 'EXAM_FEE_UNPAID',
      message: 'The exam fee must be paid before starting this exam.',
    });
  });
});

describe('level progression', () => {
  it('reports an expired or withdrawn eligibility', () => {
    expect(levelCheck({ sequence: 2, prerequisite: 'QUALIFIED', eligibility: 'EXPIRED' })).toEqual({
      passed: false,
      code: 'ELIGIBILITY_EXPIRED',
      message: 'Your eligibility for this exam has expired.',
    });
    expect(
      levelCheck({ sequence: 2, prerequisite: 'QUALIFIED', eligibility: 'NOT_ELIGIBLE' }).code,
    ).toBe('ELIGIBILITY_REVOKED');
  });

  it('maps a level code to LEVEL_n and the level to a mode', () => {
    expect(levelKey('Level 1')).toBe('LEVEL_1');
    expect(levelKey(' level-2 ')).toBe('LEVEL_2');
    expect(levelKey('L1-77')).toBe('L1_77');
    expect(modeOfLevel(1)).toBe('ONLINE');
    expect(modeOfLevel(2)).toBe('ONLINE');
    expect(modeOfLevel(3)).toBe('IN_PERSON');
    expect(modeOfLevel(4)).toBe('IN_PERSON');
  });

  it('has no prerequisite for level 1', () => {
    expect(levelCheck({ sequence: 1, prerequisite: 'NONE', eligibility: null })).toEqual({
      passed: true,
      code: null,
      message: 'Student is eligible for this exam level.',
    });
  });

  it('derives the prerequisite state from the latest finalized result', () => {
    expect(prerequisiteState([])).toBe('NONE');
    expect(prerequisiteState([{ outcome: 'PASS', status: 'PUBLISHED' }])).toBe('QUALIFIED');
    expect(prerequisiteState([{ outcome: 'FAIL', status: 'PUBLISHED' }])).toBe('NOT_QUALIFIED');
    expect(prerequisiteState([{ outcome: 'DISQUALIFIED', status: 'PUBLISHED' }])).toBe(
      'NOT_QUALIFIED',
    );
    // Newest first: the newest finalized result wins, even over an older pass.
    expect(
      prerequisiteState([
        { outcome: 'FAIL', status: 'PUBLISHED' },
        { outcome: 'PASS', status: 'PUBLISHED' },
      ]),
    ).toBe('NOT_QUALIFIED');
    // Not finalized yet: evaluation is not complete.
    expect(prerequisiteState([{ outcome: 'PASS', status: 'PROVISIONAL' }])).toBe('PENDING');
    expect(prerequisiteState([{ outcome: 'PASS', status: 'WITHHELD' }])).toBe('PENDING');
    // A provisional result does not hide an older finalized one.
    expect(
      prerequisiteState([
        { outcome: 'FAIL', status: 'PROVISIONAL' },
        { outcome: 'PASS', status: 'PUBLISHED' },
      ]),
    ).toBe('QUALIFIED');
  });

  it('asks for Level 1 before Level 2 with the exact message', () => {
    for (const prerequisite of ['NONE', 'NOT_QUALIFIED'] as const) {
      expect(levelCheck({ sequence: 2, prerequisite, eligibility: null })).toEqual({
        passed: false,
        code: 'LEVEL_NOT_QUALIFIED',
        message: 'You must qualify Level 1 before starting Level 2.',
      });
    }
    // A qualified result alone is not enough: the exam needs its eligibility record.
    expect(levelCheck({ sequence: 2, prerequisite: 'QUALIFIED', eligibility: null }).passed).toBe(
      false,
    );
    expect(levelCheck({ sequence: 2, prerequisite: 'NONE', eligibility: 'ELIGIBLE' }).passed).toBe(
      true,
    );
    expect(levelCheck({ sequence: 2, prerequisite: 'NONE', eligibility: 'USED' }).passed).toBe(true);
    expect(levelCheck({ sequence: 2, prerequisite: 'PENDING', eligibility: null })).toMatchObject({
      code: 'LEVEL_RESULT_PENDING',
      message: 'Your Level 1 result has not been finalised yet.',
    });
  });

  it('asks for Level 2 before Level 3 and never starts Level 3 online', () => {
    expect(levelCheck({ sequence: 3, prerequisite: 'NONE', eligibility: null })).toEqual({
      passed: false,
      code: 'LEVEL_NOT_QUALIFIED',
      message: 'You must qualify Level 2 before appearing for Level 3.',
    });
    expect(levelCheck({ sequence: 3, prerequisite: 'PENDING', eligibility: null }).code).toBe(
      'LEVEL_RESULT_PENDING',
    );
    expect(levelCheck({ sequence: 3, prerequisite: 'QUALIFIED', eligibility: 'ELIGIBLE' })).toEqual({
      passed: false,
      code: 'IN_PERSON_EXAM',
      message: 'Level 3 is an in-person exam and cannot be started online.',
    });
  });
});

describe('schedule and slot', () => {
  const open = {
    examStatus: 'PUBLISHED',
    startsAt: at(-10),
    endsAt: at(50),
    now: NOW,
    examHasSlots: false,
    registrationSlot: null,
  };

  it('passes inside the window', () => {
    expect(scheduleCheck(open)).toEqual({
      passed: true,
      code: null,
      message: 'Exam is currently within the scheduled window.',
    });
  });

  it('refuses before and after the window with the ticket wording', () => {
    expect(scheduleCheck({ ...open, startsAt: at(5), endsAt: at(60) })).toEqual({
      passed: false,
      code: 'BEFORE_WINDOW',
      message: 'This exam has not started yet. Please start the exam during the scheduled time.',
    });
    expect(scheduleCheck({ ...open, startsAt: at(-60), endsAt: at(-1) })).toEqual({
      passed: false,
      code: 'AFTER_WINDOW',
      message: 'The exam window has closed.',
    });
    // The end instant itself is already closed; the start instant is open.
    expect(scheduleCheck({ ...open, startsAt: at(-60), endsAt: NOW }).code).toBe('AFTER_WINDOW');
    expect(scheduleCheck({ ...open, startsAt: NOW, endsAt: at(60) }).passed).toBe(true);
  });

  it('needs a published exam', () => {
    expect(scheduleCheck({ ...open, examStatus: 'CANCELLED' })).toMatchObject({
      code: 'EXAM_CANCELLED',
      message: 'This exam has been cancelled.',
    });
    for (const examStatus of ['DRAFT', 'CLOSED', 'ARCHIVED', 'SCHEDULED']) {
      expect(scheduleCheck({ ...open, examStatus })).toMatchObject({
        code: 'EXAM_NOT_OPEN',
        message: 'This exam is not open for attempts.',
      });
    }
    expect(scheduleCheck({ ...open, startsAt: null }).code).toBe('EXAM_NOT_OPEN');
    expect(scheduleCheck({ ...open, endsAt: null }).code).toBe('EXAM_NOT_OPEN');
  });

  it('needs the student’s own slot when the exam has slots', () => {
    const withSlots = { ...open, examHasSlots: true };
    const own = { startsAt: at(-5), endsAt: at(25), status: 'OPEN' as const };
    expect(scheduleCheck({ ...withSlots, registrationSlot: own })).toMatchObject({
      passed: true,
      message: 'Exam is currently within your scheduled slot.',
    });
    const wrong = {
      passed: false,
      code: 'WRONG_SLOT',
      message: 'You are not scheduled for the current exam slot.',
    };
    expect(scheduleCheck({ ...withSlots, registrationSlot: null })).toEqual(wrong);
    expect(
      scheduleCheck({
        ...withSlots,
        registrationSlot: { ...own, startsAt: at(5), endsAt: at(30) },
      }),
    ).toEqual(wrong);
    expect(
      scheduleCheck({
        ...withSlots,
        registrationSlot: { ...own, startsAt: at(-30), endsAt: at(-1) },
      }),
    ).toEqual(wrong);
    expect(
      scheduleCheck({ ...withSlots, registrationSlot: { ...own, status: 'CANCELLED' } }),
    ).toEqual(wrong);
  });

  it('caps the attempt deadline by the exam window and the slot', () => {
    const base = { now: NOW, durationMinutes: 45, examEndsAt: at(120), slotEndsAt: null };
    expect(computeExpiresAt(base)).toEqual(at(45));
    expect(computeExpiresAt({ ...base, examEndsAt: at(20) })).toEqual(at(20));
    expect(computeExpiresAt({ ...base, slotEndsAt: at(30) })).toEqual(at(30));
    expect(computeExpiresAt({ ...base, slotEndsAt: at(90), examEndsAt: at(60) })).toEqual(at(45));
    expect(
      computeExpiresAt({ ...base, durationMinutes: 600, examEndsAt: at(100), slotEndsAt: at(80) }),
    ).toEqual(at(80));
  });
});

describe('consent', () => {
  it('needs the stored record', () => {
    expect(consentCheck(true)).toEqual({
      passed: true,
      code: null,
      message: 'Exam consent has been recorded.',
    });
    expect(consentCheck(false)).toEqual({
      passed: false,
      code: 'CONSENT_MISSING',
      message: 'Please review and accept the exam consent before starting.',
    });
  });
});

describe('previous attempts', () => {
  it('counts completed attempts, closes expired ones and ignores abandoned ones', () => {
    expect(summarizeAttempts([], NOW)).toMatchObject({
      running: null,
      completed: 0,
      nextNumber: 1,
    });

    const mixed = summarizeAttempts(
      [
        attempt({ id: 'a1', status: 'SUBMITTED', attemptNumber: 1 }),
        attempt({ id: 'a2', status: 'ABANDONED', attemptNumber: 2, submittedAt: null }),
        attempt({ id: 'a3', status: 'DISQUALIFIED', attemptNumber: 3, submittedAt: null }),
        attempt({ id: 'a4', status: 'AUTO_SUBMITTED', attemptNumber: 4 }),
      ],
      NOW,
    );
    expect(mixed.completed).toBe(3);
    expect(mixed.running).toBeNull();
    // A new attempt never reuses a number, abandoned ones included.
    expect(mixed.nextNumber).toBe(5);

    const expired = summarizeAttempts(
      [attempt({ id: 'x', status: 'IN_PROGRESS', submittedAt: null, expiresAt: at(-1) })],
      NOW,
    );
    expect(expired).toMatchObject({ completed: 1, running: null });
    expect(expired.expiredIds).toEqual(['x']);
    expect(expired.lastCompletedAt).toEqual(at(-1));

    const live = summarizeAttempts(
      [attempt({ id: 'y', status: 'IN_PROGRESS', submittedAt: null, expiresAt: at(10) })],
      NOW,
    );
    expect(live.running?.id).toBe('y');
    expect(live.completed).toBe(0);
    expect(live.expiredIds).toEqual([]);
  });

  it('remembers when the latest completed attempt ended', () => {
    const summary = summarizeAttempts(
      [
        attempt({ id: 'a1', submittedAt: at(-300) }),
        attempt({ id: 'a2', attemptNumber: 2, submittedAt: at(-100) }),
      ],
      NOW,
    );
    expect(summary.lastCompletedAt).toEqual(at(-100));
  });

  const check = (
    attempts: AttemptFacts[],
    options: { maxAttempts?: number; feeRequired?: boolean; reattemptFeePaid?: boolean } = {},
  ) =>
    attemptsCheck({
      summary: summarizeAttempts(attempts, NOW),
      maxAttempts: options.maxAttempts ?? 1,
      feeRequired: options.feeRequired ?? false,
      reattemptFeePaid: options.reattemptFeePaid ?? false,
    });

  it('passes with no attempt and resumes a running one', () => {
    expect(check([])).toEqual({
      passed: true,
      code: null,
      message: 'No completed attempt exists.',
    });
    expect(
      check([attempt({ status: 'IN_PROGRESS', submittedAt: null, expiresAt: at(10) })]),
    ).toMatchObject({
      passed: true,
      message: 'You have an attempt in progress. You can resume it.',
    });
  });

  it('blocks another attempt after a completed one unless re-attempts are allowed', () => {
    expect(check([attempt()])).toEqual({
      passed: false,
      code: 'ATTEMPT_COMPLETED',
      message: 'You have already completed this exam and are not eligible for another attempt.',
    });
    expect(check([attempt()], { maxAttempts: 2 })).toEqual({
      passed: true,
      code: null,
      message: 'A re-attempt is available for this exam.',
    });
    // The limit counts completed attempts.
    expect(
      check([attempt(), attempt({ id: 'a2', attemptNumber: 2 })], { maxAttempts: 2 }).code,
    ).toBe('ATTEMPT_COMPLETED');
  });

  it('asks for the re-attempt fee only when the exam charges one', () => {
    expect(reattemptFeeRequired(0)).toBe(false);
    expect(reattemptFeeRequired(500)).toBe(true);
    expect(check([attempt()], { maxAttempts: 2, feeRequired: true })).toEqual({
      passed: false,
      code: 'REATTEMPT_FEE_UNPAID',
      message: 'The re-attempt fee must be paid before starting another attempt.',
    });
    expect(
      check([attempt()], { maxAttempts: 2, feeRequired: true, reattemptFeePaid: true }).passed,
    ).toBe(true);
    // Completed and out of attempts: the fee does not matter.
    expect(
      check([attempt()], { maxAttempts: 1, feeRequired: true, reattemptFeePaid: true }).code,
    ).toBe('ATTEMPT_COMPLETED');
  });
});

describe('the whole picture', () => {
  const passing: Checks = Object.fromEntries(
    CHECK_KEYS.map((key) => [key, { passed: true, code: null, message: `${key} ok` }]),
  ) as unknown as Checks;

  it('is eligible only when every check passed', () => {
    expect(isEligible(passing)).toBe(true);
    for (const key of CHECK_KEYS) {
      const failing = {
        ...passing,
        [key]: { passed: false, code: 'FEE_UNPAID', message: 'no' },
      } as unknown as Checks;
      expect(isEligible(failing), key).toBe(false);
    }
  });

  it('lists every failed check in order, named like the API', () => {
    const checks = {
      ...passing,
      levelProgression: {
        passed: false,
        code: 'LEVEL_NOT_QUALIFIED',
        message: 'You must qualify Level 1 before starting Level 2.',
      },
      schedule: { passed: false, code: 'WRONG_SLOT', message: MESSAGES.wrongSlot },
      registrationFee: { passed: false, code: 'FEE_UNPAID', message: MESSAGES.feeFailed },
    } as unknown as Checks;
    expect(failedDetails(checks)).toEqual([
      {
        field: 'REGISTRATION_FEE',
        issue: 'Registration fee payment is required before starting this exam.',
      },
      { field: 'LEVEL_PROGRESSION', issue: 'You must qualify Level 1 before starting Level 2.' },
      { field: 'SCHEDULE', issue: 'You are not scheduled for the current exam slot.' },
    ]);
    expect(failedCodes(checks)).toEqual(['FEE_UNPAID', 'LEVEL_NOT_QUALIFIED', 'WRONG_SLOT']);
    expect(failedDetails(passing)).toEqual([]);
  });
});
