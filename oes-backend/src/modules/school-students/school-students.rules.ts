import type { InvitationStoredStatus } from '../auth/index.js';

import type { ConsentStatus } from './school-students.tables.js';

/**
 * Rules for students registered by their school (ADR 0013). Pure, unit-tested in
 * tests/unit/school-students-rules.test.ts and documented in docs/school-students-api.md. Values
 * marked "to confirm" are provisional.
 */

/**
 * Students younger than this on the registration date need a guardian's consent before they use
 * the platform. To confirm (the legal age of majority; consent rules may differ by state).
 */
export const CONSENT_AGE_THRESHOLD = 18;

/** Version of the consent statement the student and guardian accept (shown and stored). */
export const CONSENT_VERSION = '2026-12-v1';

export const CONSENT_STATEMENT =
  'I am the parent or legal guardian of this student. I consent to the student using the Online ' +
  'Examination System, taking practice tests and exams, and to the processing of the student’s ' +
  'personal data for these purposes, as described in the privacy policy.';

export const GUARDIAN_RELATIONSHIPS = ['MOTHER', 'FATHER', 'LEGAL_GUARDIAN', 'OTHER'] as const;
export type GuardianRelationship = (typeof GUARDIAN_RELATIONSHIPS)[number];

/** Consent needed for a student of `age` (years, on the registration date). */
export function initialConsentStatus(
  age: number,
): Extract<ConsentStatus, 'PENDING' | 'NOT_REQUIRED'> {
  return age < CONSENT_AGE_THRESHOLD ? 'PENDING' : 'NOT_REQUIRED';
}

/**
 * Activation as School Admins see it. A school-registered account starts with an emailed and
 * texted link to set its password; self-registered students chose a password when they signed
 * up, so their activation is complete from the start (`null` invitation).
 */
export type ActivationStatus = 'PENDING' | 'EXPIRED' | 'COMPLETED';

export function activationStatus(
  invitation: { status: InvitationStoredStatus; expiresAt: Date } | null,
  now: Date,
): ActivationStatus {
  if (!invitation || invitation.status === 'ACCEPTED') return 'COMPLETED';
  return invitation.expiresAt <= now ? 'EXPIRED' : 'PENDING';
}

/** Account states shown to School Admins (the backend status model, ADR 0010). */
export const SCHOOL_STUDENT_STATUSES = [
  'ACTIVE',
  'PENDING_PAYMENT',
  'DEACTIVATED',
  'MERGED',
] as const;
export type SchoolStudentStatus = (typeof SCHOOL_STUDENT_STATUSES)[number];

export function schoolStudentStatus(
  userStatus: string,
  mergedInto: string | null,
): SchoolStudentStatus {
  if (mergedInto) return 'MERGED';
  if (userStatus === 'ACTIVE') return 'ACTIVE';
  if (userStatus === 'PENDING_PAYMENT') return 'PENDING_PAYMENT';
  return 'DEACTIVATED';
}

/** Minimum gap between two activation sends for one student. */
export const ACTIVATION_RESEND_COOLDOWN_SECONDS = 60;
