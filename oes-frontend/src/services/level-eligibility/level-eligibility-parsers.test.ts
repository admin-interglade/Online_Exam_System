import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseEligibilityPage,
  parseLevelInvitation,
  parseSyncResult,
} from './level-eligibility-parsers';

const EXAM = {
  examId: 'exam-l2',
  level: 'LEVEL_2',
  levelName: 'Level 2',
  name: 'Level 2 Advanced Examination',
  status: 'SCHEDULED',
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

const CHECKS = {
  registrationFee: { passed: true, code: null, message: 'Registration fee is paid.' },
  examFee: { passed: false, code: 'EXAM_FEE_UNPAID', message: 'The exam fee must be paid.' },
};

const ELIGIBLE = {
  eligible: true,
  status: 'ELIGIBLE',
  level: 'LEVEL_2',
  levelName: 'Level 2',
  eligibilityId: 'elig-1',
  qualifiedAt: '2026-10-30T12:00:00Z',
  expiresAt: null,
  exam: EXAM,
  eligibility: {
    eligible: false,
    examId: 'exam-l2',
    examName: 'Level 2 Advanced Examination',
    level: 'LEVEL_2',
    levelName: 'Level 2',
    mode: 'ONLINE',
    consentVersion: '1.0',
    serverTime: '2026-11-01T09:00:00Z',
    attempt: { number: 1, used: 0, max: 1, existing: null },
    checks: CHECKS,
  },
};

describe('parseLevelInvitation', () => {
  it('reads an eligible invitation with the exam, the schedule and every check', () => {
    const result = parseLevelInvitation({ data: ELIGIBLE });
    if (!result.eligible) throw new Error('expected eligible');
    expect(result.eligibilityId).toBe('elig-1');
    expect(result.exam.name).toBe('Level 2 Advanced Examination');
    expect(result.exam.status).toBe('SCHEDULED');
    expect(result.exam.durationMinutes).toBe(60);
    expect(result.eligibility?.checks.map((check) => check.key)).toEqual([
      'registrationFee',
      'examFee',
    ]);
    // A failed check wins over the server's own flag.
    expect(result.eligibility?.eligible).toBe(false);
  });

  it('reads a not-eligible answer with its reason', () => {
    const result = parseLevelInvitation({
      data: { eligible: false, reason: 'LEVEL_1_NOT_QUALIFIED' },
    });
    expect(result).toEqual({
      eligible: false,
      reason: 'LEVEL_1_NOT_QUALIFIED',
      message: null,
    });
  });

  it('keeps a reason from a newer backend as OTHER', () => {
    const result = parseLevelInvitation({ data: { eligible: false, reason: 'SOMETHING_NEW' } });
    expect(result).toMatchObject({ eligible: false, reason: 'OTHER' });
  });

  it('reads a slot and a fee', () => {
    const result = parseLevelInvitation({
      data: {
        ...ELIGIBLE,
        exam: {
          ...EXAM,
          feeAmount: '250.00',
          feeRequired: true,
          feePaid: false,
          needsSlot: true,
          slot: {
            slotId: 's1',
            startsAt: '2026-11-15T09:00:00Z',
            endsAt: '2026-11-15T10:00:00Z',
            label: 'Morning',
          },
        },
      },
    });
    if (!result.eligible) throw new Error('expected eligible');
    expect(result.exam.slot?.label).toBe('Morning');
    expect(result.exam.feeRequired).toBe(true);
    expect(result.exam.needsSlot).toBe(true);
  });

  it.each([
    ['no eligibility id', { ...ELIGIBLE, eligibilityId: undefined }],
    ['an unknown exam status', { ...ELIGIBLE, exam: { ...EXAM, status: 'SOON' } }],
    ['no exam window', { ...ELIGIBLE, exam: { ...EXAM, startAt: undefined } }],
    ['a broken fee', { ...ELIGIBLE, exam: { ...EXAM, feeAmount: 'free' } }],
    ['no eligible flag', { reason: 'LEVEL_1_NOT_QUALIFIED' }],
  ])('rejects %s', (_name, data) => {
    expect(() => parseLevelInvitation({ data })).toThrow(ApiError);
  });
});

const ITEM = {
  eligibilityId: 'e1',
  studentId: 'st1',
  name: 'Asha Rao',
  email: 'asha@example.org',
  school: { name: 'Green School' },
  status: 'ELIGIBLE',
  origin: 'QUALIFICATION',
  sourceExam: 'Level 1 Junior 2027',
  sourceAttemptId: 'att-1',
  qualifiedAt: '2026-10-30T12:00:00Z',
  expiresAt: '2026-11-15T12:00:00Z',
  usedAttempts: 0,
};
const PAGE = { page: 1, pageSize: 10, totalItems: 1, totalPages: 1 };

describe('parseEligibilityPage', () => {
  it('reads the usual list envelope', () => {
    const page = parseEligibilityPage({ data: [ITEM], meta: { pagination: PAGE } });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ name: 'Asha Rao', school: 'Green School' });
    expect(page.page.totalItems).toBe(1);
  });

  it('also reads items and page inside data', () => {
    const page = parseEligibilityPage({ data: { items: [ITEM], page: PAGE } });
    expect(page.items[0]?.eligibilityId).toBe('e1');
  });

  it('reads the backend shape: pagination inside data', () => {
    const page = parseEligibilityPage({
      data: { items: [{ ...ITEM, id: 'e7', eligibilityId: undefined }], pagination: PAGE },
    });
    expect(page.items[0]?.eligibilityId).toBe('e7');
    expect(page.page.totalItems).toBe(1);
  });

  it('accepts a school and a source exam as plain text, and `id` for the eligibility id', () => {
    const page = parseEligibilityPage({
      data: [{ ...ITEM, eligibilityId: undefined, id: 'e9', school: 'Plain School' }],
      meta: { pagination: PAGE },
    });
    expect(page.items[0]).toMatchObject({ eligibilityId: 'e9', school: 'Plain School' });
  });

  it('rejects an unknown status', () => {
    expect(() =>
      parseEligibilityPage({ data: [{ ...ITEM, status: 'MAYBE' }], meta: { pagination: PAGE } }),
    ).toThrow(ApiError);
  });
});

describe('parseSyncResult', () => {
  it('reads the created count', () => {
    expect(parseSyncResult({ data: { created: 3, alreadyEligible: 7 } })).toEqual({
      created: 3,
      alreadyEligible: 7,
    });
  });

  it('rejects a response without a count', () => {
    expect(() => parseSyncResult({ data: {} })).toThrow(ApiError);
  });
});
