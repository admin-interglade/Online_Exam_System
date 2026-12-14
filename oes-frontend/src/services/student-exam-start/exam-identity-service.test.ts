import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import { parseIdentityVerification } from './exam-identity-service';

const DATA = {
  examId: 'exam-1',
  required: true,
  policy: {
    idCard: 'OPTIONAL',
    onMismatch: 'ALLOW_WITH_REVIEW',
    onMissingProfilePhoto: 'BLOCK',
    onServiceUnavailable: 'ALLOW_WITH_REVIEW',
    maxSubmissions: 5,
  },
  profilePhotoAvailable: true,
  status: 'MISMATCH',
  reason: 'BELOW_THRESHOLD',
  message: 'Your selfie did not clearly match your registered photo.',
  faceMatchScore: 0.41,
  reviewStatus: 'PENDING',
  completedAt: '2026-12-10T09:00:00.000Z',
  selfie: {
    submissions: 1,
    maxSubmissions: 5,
    canSubmit: true,
    lastSubmittedAt: '2026-12-10T09:00:00.000Z',
  },
  idCard: {
    requirement: 'OPTIONAL',
    submitted: false,
    submittedAt: null,
    documentStatus: 'NOT_SUBMITTED',
    canSubmit: true,
  },
  gate: { canStart: true, blockers: [] },
  serverTime: '2026-12-10T09:00:00.000Z',
};

describe('parseIdentityVerification', () => {
  it('reads the documented response as the server sent it', () => {
    const parsed = parseIdentityVerification({ data: DATA });
    expect(parsed).toMatchObject({
      status: 'MISMATCH',
      reason: 'BELOW_THRESHOLD',
      faceMatchScore: 0.41,
      reviewStatus: 'PENDING',
      policy: { idCard: 'OPTIONAL', onMissingProfilePhoto: 'BLOCK' },
      gate: { canStart: true, blockers: [] },
    });
  });

  it('never lets the browser start when the server lists a blocker', () => {
    const parsed = parseIdentityVerification({
      data: {
        ...DATA,
        gate: { canStart: true, blockers: [{ code: 'ID_CARD_REQUIRED', message: 'Capture it.' }] },
      },
    });
    expect(parsed.gate.canStart).toBe(false);
  });

  it('rejects unknown statuses and impossible scores instead of guessing', () => {
    for (const broken of [
      { ...DATA, status: 'APPROVED' },
      { ...DATA, faceMatchScore: 1.4 },
      { ...DATA, faceMatchScore: '0.9' },
      { ...DATA, gate: { canStart: true } },
    ]) {
      expect(() => parseIdentityVerification({ data: broken })).toThrow(ApiError);
    }
  });

  it('accepts a missing score and reason', () => {
    const parsed = parseIdentityVerification({
      data: { ...DATA, status: 'PENDING', reason: null, faceMatchScore: null },
    });
    expect(parsed.faceMatchScore).toBeNull();
    expect(parsed.reason).toBeNull();
  });
});
