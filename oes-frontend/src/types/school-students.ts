/**
 * School student registration and management for School Admins, and the student's own guardian
 * consent. Contract: oes-backend `school-students` module (ADR 0013),
 * `/api/v1/school-admin/students/*` and `/api/v1/student/guardian-consent`.
 *
 * The school is always the signed-in admin's, decided by the backend. NEVER send a school id.
 */
import { type Gender } from './registration';

export const SCHOOL_STUDENT_STATUSES = [
  'ACTIVE',
  'PENDING_PAYMENT',
  'DEACTIVATED',
  'MERGED',
] as const;
export type SchoolStudentStatus = (typeof SCHOOL_STUDENT_STATUSES)[number];

export const ACTIVATION_STATUSES = ['PENDING', 'EXPIRED', 'COMPLETED'] as const;
export type ActivationStatus = (typeof ACTIVATION_STATUSES)[number];

export const CONSENT_STATUSES = ['PENDING', 'GIVEN', 'NOT_REQUIRED'] as const;
export type ConsentStatus = (typeof CONSENT_STATUSES)[number];

export const DELIVERY_STATUSES = ['PENDING', 'SENT', 'FAILED', 'NOT_SENT'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const GUARDIAN_RELATIONSHIPS = ['MOTHER', 'FATHER', 'LEGAL_GUARDIAN', 'OTHER'] as const;
export type GuardianRelationship = (typeof GUARDIAN_RELATIONSHIPS)[number];

export const SCHOOL_STUDENT_ACTIONS = [
  'EDIT',
  'DEACTIVATE',
  'REACTIVATE',
  'RESEND_ACTIVATION',
] as const;
export type SchoolStudentAction = (typeof SCHOOL_STUDENT_ACTIONS)[number];

export const CATEGORY_REVIEW_REASONS = [
  'NO_MATCHING_CATEGORY',
  'MULTIPLE_MATCHING_CATEGORIES',
] as const;
export type CategoryReviewReason = (typeof CATEGORY_REVIEW_REASONS)[number];

export interface StudentCategory {
  status: 'ASSIGNED' | 'PENDING_REVIEW';
  id: string | null;
  name: string | null;
  reviewReason: CategoryReviewReason | null;
}

export interface SchoolStudentSummary {
  id: string;
  name: string;
  email: string;
  mobile: string;
  grade: number;
  category: StudentCategory;
  status: SchoolStudentStatus;
  activation: ActivationStatus;
  /** `null` for students who registered themselves. */
  consent: ConsentStatus | null;
  registeredBySchool: boolean;
  registeredAt: string;
}

export interface ActivationDetails {
  status: ActivationStatus;
  expiresAt: string | null;
  lastSentAt: string | null;
  sendCount: number;
  email: DeliveryStatus | null;
  sms: DeliveryStatus | null;
  canResend: boolean;
  resendAvailableAt: string | null;
}

export interface ConsentDetails {
  status: ConsentStatus | null;
  givenAt: string | null;
  guardianName: string | null;
  guardianRelationship: GuardianRelationship | null;
}

export interface SchoolStudentDetail extends SchoolStudentSummary {
  dateOfBirth: string;
  ageAtRegistration: number;
  gender: Gender;
  parentGuardianName: string;
  guardianEmail: string | null;
  guardianMobile: string | null;
  address: string;
  emailVerified: boolean;
  mobileVerified: boolean;
  school: { id: string; name: string; code: string | null };
  activationDetails: ActivationDetails;
  consentDetails: ConsentDetails;
  deactivation: { at: string; reason: string | null; by: string | null } | null;
  /** Email and mobile can be corrected only until the student activates the account. */
  contactEditable: boolean;
  updatedAt: string;
  allowedActions: SchoolStudentAction[];
}

export interface SchoolStudentPage {
  items: SchoolStudentSummary[];
  page: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

export type SchoolStudentSortField = 'name' | 'grade' | 'registeredAt';

export interface SchoolStudentFilters {
  /** Name, email or mobile number (part of). */
  q: string;
  grade: number | null;
  /** A category id, or `PENDING_REVIEW`. */
  category: string | null;
  status: SchoolStudentStatus | null;
  activation: ActivationStatus | null;
  consent: ConsentStatus | null;
}

export interface SchoolStudentListQuery extends SchoolStudentFilters {
  page: number;
  pageSize: number;
  sort: { field: SchoolStudentSortField; direction: 'asc' | 'desc' };
}

export interface SchoolStudentOptions {
  school: { id: string; name: string; code: string | null; city: string | null };
  grades: Array<{ value: number; label: string }>;
  genders: Array<{ value: Gender; label: string }>;
  ageRange: { min: number; max: number };
  /** ISO date ages are counted on: the organization's age cut-off date, or today when unset. */
  ageAsOf: string;
  categories: Array<{ id: string; name: string }>;
  statuses: SchoolStudentStatus[];
  consent: { requiredBelowAge: number; capturedAt: 'FIRST_LOGIN' };
  activation: { channels: Array<'EMAIL' | 'SMS'>; linkValidHours: number };
}

export interface CategoryPreview {
  age: number | null;
  ageIssue: string | null;
  category: StudentCategory | null;
  consentRequired: boolean | null;
}

/** Trimmed request; the school is never part of it. */
export interface RegisterSchoolStudentRequest {
  name: string;
  dateOfBirth: string;
  grade: number;
  gender: Gender;
  parentGuardianName: string;
  email: string;
  mobile: string;
  address: string;
  guardianEmail: string | null;
  guardianMobile: string | null;
  /** Generated once per form; a retried submit returns the same student. */
  requestId: string;
}

export interface RegistrationOutcome {
  student: SchoolStudentDetail;
  replayed: boolean;
}

export interface UpdateSchoolStudentRequest {
  name?: string;
  dateOfBirth?: string;
  grade?: number;
  gender?: Gender;
  parentGuardianName?: string;
  address?: string;
  guardianEmail?: string | null;
  guardianMobile?: string | null;
  email?: string;
  mobile?: string;
  reason: string;
}

export interface UpdateOutcome {
  student: SchoolStudentDetail;
  updatedFields: string[];
  categoryChanged: boolean;
  activationResent: boolean;
}

// --- the student's own guardian consent -----------------------------------------------------

export interface OwnConsent {
  status: ConsentStatus | 'NOT_APPLICABLE';
  statement: string;
  version: string;
  relationships: GuardianRelationship[];
  givenAt: string | null;
  guardianName: string | null;
  guardianRelationship: GuardianRelationship | null;
}

export interface GiveConsentRequest {
  guardianName: string;
  guardianRelationship: GuardianRelationship;
  accepted: true;
  version: string;
}
