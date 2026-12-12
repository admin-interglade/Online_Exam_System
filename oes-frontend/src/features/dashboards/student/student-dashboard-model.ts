import {
  type DashboardPayment,
  type DashboardUpcomingExam,
  type Money,
  type PaymentStatus,
  type QualificationStatus,
  type RegistrationStatus,
} from '@/types/student-dashboard';
import { type Tone } from '@/types/ui';

/** Display wording only. Every status comes from the backend; nothing is derived here. */
interface StatusLabel {
  label: string;
  tone: Tone;
  description: string;
}

export const REGISTRATION_LABELS: Readonly<Record<RegistrationStatus, StatusLabel>> = {
  PENDING_PAYMENT: {
    label: 'Pending payment',
    tone: 'warning',
    description: 'Your registration is complete once the registration fee is paid.',
  },
  ACTIVE: { label: 'Active', tone: 'success', description: 'Your registration is complete.' },
  SUSPENDED: {
    label: 'Suspended',
    tone: 'error',
    description: 'Your account is suspended. Please contact support.',
  },
  DISABLED: {
    label: 'Disabled',
    tone: 'error',
    description: 'Your account is disabled. Please contact support.',
  },
};

export const PAYMENT_LABELS: Readonly<Record<PaymentStatus, StatusLabel>> = {
  NOT_APPLICABLE: { label: 'Not required', tone: 'neutral', description: 'No payment is due.' },
  SPONSORED: {
    label: 'Sponsored',
    tone: 'success',
    description: 'Your registration fee is paid by your school.',
  },
  PENDING: { label: 'Pending', tone: 'warning', description: 'The registration fee is due.' },
  PROCESSING: {
    label: 'Processing',
    tone: 'info',
    description: 'We are confirming your payment. This can take a few minutes.',
  },
  PAID: { label: 'Paid', tone: 'success', description: 'Your registration fee has been received.' },
  FAILED: {
    label: 'Failed',
    tone: 'error',
    description: 'Your last payment did not go through. You can try again.',
  },
  REFUNDED: { label: 'Refunded', tone: 'neutral', description: 'Your payment was refunded.' },
};

export const QUALIFICATION_LABELS: Readonly<Record<QualificationStatus, StatusLabel>> = {
  QUALIFIED: { label: 'Qualified', tone: 'success', description: 'You qualified at this level.' },
  NOT_QUALIFIED: {
    label: 'Not qualified',
    tone: 'error',
    description: 'You did not qualify at this level this time.',
  },
  PENDING: {
    label: 'Pending',
    tone: 'warning',
    description: 'Your qualification will be decided when results are published.',
  },
};

/**
 * Pay Now appears only when the backend allows a payment now (`canPay`) for a fee that is still
 * due. A completed, processing or not-applicable payment never shows it.
 */
export function shouldShowPayNow(payment: DashboardPayment | null): boolean {
  return (
    payment !== null &&
    payment.canPay &&
    (payment.status === 'PENDING' || payment.status === 'FAILED')
  );
}

/** The one action the competition banner offers. */
export type CompetitionAction = 'START_EXAM' | 'ENROLL' | 'PAY_NOW' | null;

/**
 * Which action the competition banner offers, from the backend's statuses only:
 *
 * | exam registration | fee                        | action                        |
 * | ----------------- | -------------------------- | ----------------------------- |
 * | any, canStart     | any                        | Start Exam                    |
 * | none / cancelled  | any                        | Enroll                        |
 * | PENDING_PAYMENT   | due and payable (canPay)   | Pay Now (never Enroll again)  |
 * | PENDING_PAYMENT   | processing / not payable   | nothing (the note explains)   |
 * | CONFIRMED         | any                        | nothing until the window opens|
 *
 * Only while the window is upcoming or open. An older backend that does not send the exam
 * registration falls back to the fee status alone (enrolled = a fee is held or confirming).
 */
export function competitionAction(
  exam: DashboardUpcomingExam | null,
  payment: DashboardPayment | null,
  { canStart, windowActive }: { canStart: boolean; windowActive: boolean },
): CompetitionAction {
  if (!exam) return null;
  if (canStart) return 'START_EXAM';
  if (!windowActive) return null;

  const registration = exam.registrationStatus;
  if (registration === undefined) {
    const feeHeld =
      payment?.status === 'PAID' ||
      payment?.status === 'SPONSORED' ||
      payment?.status === 'PROCESSING';
    return feeHeld ? null : 'ENROLL';
  }
  if (registration === null || registration === 'CANCELLED') return 'ENROLL';
  if (registration === 'PENDING_PAYMENT') return shouldShowPayNow(payment) ? 'PAY_NOW' : null;
  return null;
}

/**
 * True when the student holds a confirmed place in the upcoming exam (`exam_registrations` is
 * CONFIRMED): the dashboard then switches to the enrolled layout. Never guessed from the fee
 * status, so an older backend that does not send the registration keeps the standard layout.
 */
export function isEnrolledInExam(exam: DashboardUpcomingExam | null): boolean {
  return exam?.registrationStatus === 'CONFIRMED';
}

/** "AS" for "Aarav Sharma", "K" for "Kavya". */
export function initials(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.charAt(0) ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? '') : '';
  return `${first}${last}`.toUpperCase();
}

/** "₹499.00" for { amountMinor: 49900, currency: 'INR' }. */
export function formatMoney(money: Money, locale?: string): string {
  try {
    const format = new Intl.NumberFormat(locale, { style: 'currency', currency: money.currency });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    return format.format(money.amountMinor / 10 ** digits);
  } catch {
    return `${(money.amountMinor / 100).toFixed(2)} ${money.currency}`;
  }
}

/** "Mon, 15 Dec 2026, 10:00 am" in the exam's published time zone when known. */
export function formatDateTime(iso: string, timeZone?: string | null, locale?: string): string {
  const options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };
  try {
    return new Intl.DateTimeFormat(locale, {
      ...options,
      ...(timeZone ? { timeZone } : {}),
    }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat(locale, options).format(new Date(iso));
  }
}

/** "2d 4h 05m", "3h 07m", "12:09" (minutes:seconds under an hour). */
export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  const pad = (value: number) => String(value).padStart(2, '0');
  if (days > 0) return `${String(days)}d ${String(hours)}h ${pad(minutes)}m`;
  if (hours > 0) return `${String(hours)}h ${pad(minutes)}m`;
  return `${String(minutes)}:${pad(seconds % 60)}`;
}

/**
 * A study-material link the dashboard may open: an https URL (opened in a new tab) or an
 * in-app path. Anything else (javascript:, data:, protocol-relative, http) is not opened.
 */
export function materialLink(url: string | null): { href: string; external: boolean } | null {
  if (!url) return null;
  if (url.startsWith('/') && !url.startsWith('//')) return { href: url, external: false };
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? { href: parsed.href, external: true } : null;
  } catch {
    return null;
  }
}

/** "2 October — 10 October" for an exam window, in the exam's published time zone when known. */
export function formatDateRange(
  startIso: string,
  endIso: string,
  timeZone?: string | null,
  locale?: string,
): string {
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' };
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat(locale, { ...options, ...(timeZone ? { timeZone } : {}) });
  } catch {
    format = new Intl.DateTimeFormat(locale, options);
  }
  const start = format.format(new Date(startIso));
  const end = format.format(new Date(endIso));
  return start === end ? start : `${start} — ${end}`;
}

/** The first word of a display name, for the greeting ("Kavya" for "Kavya Rao"). */
export function firstName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] ?? displayName;
}
