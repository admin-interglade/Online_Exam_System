import { describe, expect, it } from 'vitest';

import {
  canRetake,
  classifyOutcome,
  defaultIdentityConfig,
  displayStatus,
  evaluateGate,
  type IdentityConfig,
  IN_PROGRESS_TIMEOUT_MS,
  policyFor,
  resolveIdentityConfig,
  reviewStatusFor,
  statusMessage,
  type VerificationState,
} from '../../src/modules/exam-identity/exam-identity.rules.js';
import { evidenceBodySchema } from '../../src/modules/exam-identity/exam-identity.schemas.js';
import { EXAM_IDENTITY_VERIFICATION_SETTING } from '../../src/modules/system-settings/known-settings.js';

const NOW = new Date('2026-12-12T10:00:00.000Z');
const REQUIRED: IdentityConfig = defaultIdentityConfig(true);

function state(overrides: Partial<VerificationState> = {}): VerificationState {
  return {
    status: 'PENDING',
    reason: null,
    reviewStatus: 'NOT_REQUIRED',
    inProgressSince: null,
    selfieSubmissions: 0,
    idCardSubmitted: false,
    ...overrides,
  };
}

describe('identity configuration', () => {
  it('requires verification exactly when the exam is proctored, never blocking by default', () => {
    expect(defaultIdentityConfig(false).required).toBe(false);
    expect(REQUIRED).toMatchObject({
      required: true,
      idCard: 'NOT_REQUIRED',
      faceMatchThreshold: 0.8,
      onMismatch: 'ALLOW_WITH_REVIEW',
      onMissingProfilePhoto: 'ALLOW_WITH_REVIEW',
      onServiceUnavailable: 'ALLOW_WITH_REVIEW',
      maxSubmissions: 5,
    });
  });

  it('merges the organization override field by field', () => {
    const config = resolveIdentityConfig(false, {
      required: true,
      idCard: 'REQUIRED',
      onMismatch: 'BLOCK',
    });
    expect(config).toMatchObject({
      required: true,
      idCard: 'REQUIRED',
      onMismatch: 'BLOCK',
      faceMatchThreshold: 0.8,
    });
    expect(resolveIdentityConfig(true, { required: false }).required).toBe(false);
  });

  it('validates the setting strictly', () => {
    const schema = EXAM_IDENTITY_VERIFICATION_SETTING.schema;
    expect(schema.safeParse({}).success).toBe(true);
    expect(schema.safeParse({ faceMatchThreshold: 0.85, maxSubmissions: 3 }).success).toBe(true);
    expect(schema.safeParse({ faceMatchThreshold: 1.2 }).success).toBe(false);
    expect(schema.safeParse({ faceMatchThreshold: 0.1 }).success).toBe(false);
    expect(schema.safeParse({ onMismatch: 'IGNORE' }).success).toBe(false);
    expect(schema.safeParse({ unknown: true }).success).toBe(false);
  });
});

describe('classifyOutcome', () => {
  const threshold = 0.8;

  it('verifies a score at or above the threshold and flags one below it', () => {
    expect(
      classifyOutcome({
        hasProfilePhoto: true,
        result: { outcome: 'COMPARED', score: 0.8 },
        threshold,
      }),
    ).toEqual({ status: 'VERIFIED', reason: null, score: 0.8 });
    expect(
      classifyOutcome({
        hasProfilePhoto: true,
        result: { outcome: 'COMPARED', score: 0.79994 },
        threshold,
      }),
    ).toEqual({ status: 'MISMATCH', reason: 'BELOW_THRESHOLD', score: 0.7999 });
  });

  it('sends a missing profile photo and an unavailable service to manual review', () => {
    expect(
      classifyOutcome({
        hasProfilePhoto: false,
        result: { outcome: 'COMPARED', score: 0.99 },
        threshold,
      }),
    ).toEqual({ status: 'MANUAL_REVIEW', reason: 'NO_PROFILE_PHOTO', score: null });
    expect(classifyOutcome({ hasProfilePhoto: true, result: null, threshold })).toEqual({
      status: 'MANUAL_REVIEW',
      reason: 'SERVICE_UNAVAILABLE',
      score: null,
    });
  });

  it('never trusts a score outside 0..1', () => {
    for (const score of [Number.NaN, -0.1, 1.5, Number.POSITIVE_INFINITY]) {
      expect(
        classifyOutcome({
          hasProfilePhoto: true,
          result: { outcome: 'COMPARED', score },
          threshold,
        }).status,
      ).toBe('MANUAL_REVIEW');
    }
  });

  it('asks for a retake when no face was found', () => {
    expect(
      classifyOutcome({
        hasProfilePhoto: true,
        result: { outcome: 'NO_FACE_DETECTED' },
        threshold,
      }),
    ).toEqual({ status: 'FAILED', reason: 'NO_FACE_DETECTED', score: null });
  });

  it('queues only reviewable outcomes for a reviewer', () => {
    expect(reviewStatusFor('MISMATCH')).toBe('PENDING');
    expect(reviewStatusFor('MANUAL_REVIEW')).toBe('PENDING');
    expect(reviewStatusFor('VERIFIED')).toBe('NOT_REQUIRED');
    expect(reviewStatusFor('FAILED')).toBe('NOT_REQUIRED');
  });

  it('picks the policy that matches the reason', () => {
    const config = { ...REQUIRED, onMissingProfilePhoto: 'BLOCK' as const };
    expect(policyFor(config, 'MANUAL_REVIEW', 'NO_PROFILE_PHOTO')).toBe('BLOCK');
    expect(policyFor(config, 'MANUAL_REVIEW', 'SERVICE_UNAVAILABLE')).toBe('ALLOW_WITH_REVIEW');
    expect(policyFor(config, 'VERIFIED', null)).toBeNull();
  });
});

describe('evaluateGate', () => {
  it('lets anything start when nothing is required', () => {
    expect(evaluateGate(defaultIdentityConfig(false), null, NOW)).toEqual({
      canStart: true,
      blockers: [],
    });
  });

  it('blocks until a selfie is submitted, and while it is being checked', () => {
    expect(evaluateGate(REQUIRED, null, NOW).blockers[0]?.code).toBe('IDENTITY_NOT_VERIFIED');
    const comparing = state({ inProgressSince: new Date(NOW.getTime() - 1000) });
    expect(evaluateGate(REQUIRED, comparing, NOW).blockers[0]?.code).toBe('IDENTITY_IN_PROGRESS');
  });

  it('treats an abandoned comparison as not started', () => {
    const stale = state({ inProgressSince: new Date(NOW.getTime() - IN_PROGRESS_TIMEOUT_MS) });
    expect(displayStatus(stale, NOW)).toBe('PENDING');
    expect(evaluateGate(REQUIRED, stale, NOW).blockers[0]?.code).toBe('IDENTITY_NOT_VERIFIED');
  });

  it('starts when verified and asks for a retake when the selfie was unusable', () => {
    expect(evaluateGate(REQUIRED, state({ status: 'VERIFIED' }), NOW).canStart).toBe(true);
    expect(
      evaluateGate(REQUIRED, state({ status: 'FAILED', reason: 'NO_FACE_DETECTED' }), NOW)
        .blockers[0]?.code,
    ).toBe('IDENTITY_RETAKE_REQUIRED');
  });

  it('does not block a mismatch unless the policy says so', () => {
    const mismatch = state({
      status: 'MISMATCH',
      reason: 'BELOW_THRESHOLD',
      reviewStatus: 'PENDING',
    });
    expect(evaluateGate(REQUIRED, mismatch, NOW).canStart).toBe(true);
    const blocking = { ...REQUIRED, onMismatch: 'BLOCK' as const };
    expect(evaluateGate(blocking, mismatch, NOW).blockers[0]?.code).toBe(
      'IDENTITY_REVIEW_REQUIRED',
    );
  });

  it('applies the unavailable-service and missing-photo policies separately', () => {
    const unavailable = state({ status: 'MANUAL_REVIEW', reason: 'SERVICE_UNAVAILABLE' });
    const noPhoto = state({ status: 'MANUAL_REVIEW', reason: 'NO_PROFILE_PHOTO' });
    const config = { ...REQUIRED, onServiceUnavailable: 'BLOCK' as const };
    expect(evaluateGate(config, unavailable, NOW).canStart).toBe(false);
    expect(evaluateGate(config, noPhoto, NOW).canStart).toBe(true);
  });

  it('lets a reviewer decision win over the automatic outcome', () => {
    const blocking = { ...REQUIRED, onMismatch: 'BLOCK' as const };
    const cleared = state({ status: 'MISMATCH', reviewStatus: 'CLEARED' });
    expect(evaluateGate(blocking, cleared, NOW).canStart).toBe(true);
    const rejected = state({ status: 'VERIFIED', reviewStatus: 'REJECTED' });
    expect(evaluateGate(REQUIRED, rejected, NOW).blockers[0]?.code).toBe('IDENTITY_REJECTED');
  });

  it('requires an ID card image only when configured, independent of the selfie', () => {
    const config = { ...defaultIdentityConfig(false), idCard: 'REQUIRED' as const };
    expect(evaluateGate(config, null, NOW).blockers.map((b) => b.code)).toEqual([
      'ID_CARD_REQUIRED',
    ]);
    expect(evaluateGate(config, state({ idCardSubmitted: true }), NOW).canStart).toBe(true);
    const optional = { ...REQUIRED, idCard: 'OPTIONAL' as const };
    expect(evaluateGate(optional, state({ status: 'VERIFIED' }), NOW).canStart).toBe(true);
  });
});

describe('canRetake and messages', () => {
  it('allows retakes until verified, decided or out of attempts', () => {
    expect(canRetake(REQUIRED, null, NOW)).toBe(true);
    expect(canRetake(REQUIRED, state({ status: 'MISMATCH', selfieSubmissions: 4 }), NOW)).toBe(
      true,
    );
    expect(canRetake(REQUIRED, state({ status: 'MISMATCH', selfieSubmissions: 5 }), NOW)).toBe(
      false,
    );
    expect(canRetake(REQUIRED, state({ status: 'VERIFIED' }), NOW)).toBe(false);
    expect(canRetake(REQUIRED, state({ reviewStatus: 'REJECTED' }), NOW)).toBe(false);
    expect(canRetake(REQUIRED, state({ inProgressSince: NOW }), NOW)).toBe(false);
  });

  it('only says "verified" for a recorded verification', () => {
    expect(statusMessage(REQUIRED, null, NOW)).not.toMatch(/verified/i);
    expect(statusMessage(REQUIRED, state({ status: 'MISMATCH' }), NOW)).toMatch(/review/);
    expect(statusMessage(REQUIRED, state({ status: 'VERIFIED' }), NOW)).toBe(
      'Your identity is verified.',
    );
    const blocking = { ...REQUIRED, onMismatch: 'BLOCK' as const };
    expect(statusMessage(blocking, state({ status: 'MISMATCH' }), NOW)).toMatch(
      /once a reviewer confirms/,
    );
  });
});

describe('evidence body', () => {
  it('needs a submission id, a supported type and base64 data, and nothing else', () => {
    const valid = { submissionId: 'SELFIE-0001', contentType: 'image/jpeg', data: 'AAAA' };
    expect(evidenceBodySchema.safeParse(valid).success).toBe(true);
    expect(evidenceBodySchema.safeParse({ ...valid, submissionId: 'short' }).success).toBe(false);
    expect(evidenceBodySchema.safeParse({ ...valid, contentType: 'image/gif' }).success).toBe(
      false,
    );
    expect(evidenceBodySchema.safeParse({ ...valid, studentId: 'x' }).success).toBe(false);
    expect(evidenceBodySchema.safeParse({ ...valid, faceMatchScore: 1 }).success).toBe(false);
  });
});
