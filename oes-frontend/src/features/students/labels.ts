import { type ProfileField, type StudentStatus } from '@/types/students';

export const STATUS_LABELS: Readonly<Record<StudentStatus, string>> = {
  ACTIVE: 'Active',
  PENDING_PAYMENT: 'Fee pending',
  DEACTIVATED: 'Deactivated',
  MERGED: 'Merged',
};

export const FIELD_LABELS: Readonly<Record<ProfileField, string>> = {
  dateOfBirth: 'Date of birth',
  grade: 'Grade',
  schoolId: 'School',
};

export const MOVED_LABELS: Readonly<Record<string, string>> = {
  payments: 'Payments',
  exam_registrations: 'Exam registrations',
  exam_attempts: 'Exam attempts',
  results: 'Results',
  proctoring_snapshots: 'Proctoring snapshots',
  proctoring_events: 'Proctoring events',
};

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

/** First 8 characters of the id, upper case: enough to tell students apart on screen. */
export function shortId(id: string): string {
  return id.slice(0, 8).toUpperCase();
}

export function formatMoney(amount: string, currency: string): string {
  const value = Number(amount);
  return Number.isFinite(value)
    ? new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(value)
    : `${amount} ${currency}`;
}
