import { normalizeApiError } from '@/services/api/api-error';
import { ENGAGEMENT_NOTIFICATION_NOT_FOUND_CODE } from '@/services/engagement/engagement-service';
import { type CommunicationPreferences } from '@/types/engagement';
import { formatZonedDateTime } from '@/utils/date-time';

export const PAGE_SIZE = 10;

export const PREFERENCE_TEXT: Readonly<
  Record<keyof CommunicationPreferences, { label: string; description: string }>
> = {
  email: {
    label: 'Email',
    description: 'Reminders and tips about your studies and your next attempt, by email.',
  },
  sms: {
    label: 'SMS',
    description: 'The same reminders and tips as text messages.',
  },
  inApp: {
    label: 'In the app',
    description: 'Reminders and tips in your engagement messages and notifications.',
  },
};

export const PREFERENCE_KEYS = ['email', 'sms', 'inApp'] as const;

export const ALWAYS_SENT_TEXT =
  'Messages about your exams, payments and the security of your account are always sent, whatever you choose here.';

export const samePreferences = (a: CommunicationPreferences, b: CommunicationPreferences) =>
  PREFERENCE_KEYS.every((key) => a[key] === b[key]);

/** A time for the student: in a known time zone, otherwise the browser's own. */
export function formatReceived(iso: string, timeZone?: string | null): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  if (timeZone) {
    try {
      return formatZonedDateTime(iso, timeZone, 'en-IN');
    } catch {
      // An unknown zone name falls through to the browser's zone.
    }
  }
  return date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

/** Our own wording for a failed open; never backend text. */
export function openFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  return apiError.code === ENGAGEMENT_NOTIFICATION_NOT_FOUND_CODE || apiError.kind === 'notFound'
    ? 'This message is no longer available.'
    : 'We could not open this message. Please try again.';
}

export function saveFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  return apiError.kind === 'forbidden'
    ? 'You do not have permission to change these preferences.'
    : apiError.kind === 'validation'
      ? 'The server did not accept these choices. Reload the page and try again.'
      : apiError.userMessage;
}
