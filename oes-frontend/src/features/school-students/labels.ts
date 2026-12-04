import { normalizeApiError } from '@/services/api/api-error';
import {
  type ActivationStatus,
  type ConsentStatus,
  type DeliveryStatus,
  type GuardianRelationship,
  type SchoolStudentStatus,
  type StudentCategory,
} from '@/types/school-students';

export const STATUS_LABELS: Readonly<Record<SchoolStudentStatus, string>> = {
  ACTIVE: 'Active',
  PENDING_PAYMENT: 'Fee pending',
  DEACTIVATED: 'Deactivated',
  MERGED: 'Merged',
};

export const ACTIVATION_LABELS: Readonly<Record<ActivationStatus, string>> = {
  PENDING: 'Activation pending',
  EXPIRED: 'Link expired',
  COMPLETED: 'Activated',
};

export const CONSENT_LABELS: Readonly<Record<ConsentStatus, string>> = {
  PENDING: 'Consent pending',
  GIVEN: 'Consent given',
  NOT_REQUIRED: 'Not required',
};

export const DELIVERY_LABELS: Readonly<Record<DeliveryStatus, string>> = {
  PENDING: 'Sending',
  SENT: 'Sent',
  FAILED: 'Failed',
  NOT_SENT: 'Not sent',
};

export const RELATIONSHIP_LABELS: Readonly<Record<GuardianRelationship, string>> = {
  MOTHER: 'Mother',
  FATHER: 'Father',
  LEGAL_GUARDIAN: 'Legal guardian',
  OTHER: 'Other guardian',
};

export function categoryLabel(category: StudentCategory | null): string {
  if (!category) return '—';
  if (category.status === 'ASSIGNED' && category.name) return category.name;
  return category.reviewReason === 'MULTIPLE_MATCHING_CATEGORIES'
    ? 'Awaiting review (several categories match)'
    : 'Awaiting review (no category matches)';
}

export function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

/** A sentence for a failed action on a school's student, never backend wording. */
export function actionFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  switch (apiError.code) {
    case 'STUDENT_CONTACT_LOCKED':
      return 'The student has already activated the account, so the email and mobile can no longer be changed here.';
    case 'ACTIVATION_ALREADY_COMPLETED':
      return 'The student has already activated the account. No link is needed.';
    case 'ACTIVATION_RESEND_COOLDOWN':
      return apiError.retryAfterSeconds
        ? `A link was sent moments ago. Try again in ${String(apiError.retryAfterSeconds)} seconds.`
        : 'A link was sent moments ago. Try again in a minute.';
    case 'STUDENT_MERGED':
      return 'This account was merged into another one and can no longer be changed.';
    default:
      break;
  }
  switch (apiError.kind) {
    case 'validation':
      return 'Some information is invalid. Check it and try again.';
    case 'conflict':
      return 'An account with this email address or mobile number already exists.';
    case 'forbidden':
      return 'You do not have permission to do this.';
    case 'notFound':
      return 'This student is not registered at your school.';
    case 'rateLimited':
      return 'Too many attempts. Wait a moment and try again.';
    default:
      return apiError.userMessage;
  }
}
