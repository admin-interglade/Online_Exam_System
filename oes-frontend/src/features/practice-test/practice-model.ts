import { type ApiError } from '@/services/api/api-error';
import { type PracticeBlockedReason, type PracticeInfo } from '@/types/practice-test';

/*
 * Wording and small rules for the practice screens. Numbers (limits, counts, durations) always
 * come from the API response; nothing here knows what the configured values are.
 */

const plural = (value: number, one: string, many: string) =>
  `${String(value)} ${value === 1 ? one : many}`;

/** "07:30": the clock shown while a test runs. */
export function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** "7 minutes 30 seconds": durations in running text. */
export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  if (minutes === 0) return plural(seconds, 'second', 'seconds');
  if (seconds === 0) return plural(minutes, 'minute', 'minutes');
  return `${plural(minutes, 'minute', 'minutes')} ${plural(seconds, 'second', 'seconds')}`;
}

/** The reset time in the organization's own time zone ("30 Oct 2026, 12:00 am"). */
export function formatResetTime(resetAt: string, timeZone: string): string {
  const date = new Date(resetAt);
  if (Number.isNaN(date.getTime())) return resetAt;
  const options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };
  try {
    return new Intl.DateTimeFormat(undefined, { ...options, timeZone }).format(date);
  } catch {
    return new Intl.DateTimeFormat(undefined, options).format(date);
  }
}

/** Why Start is unavailable, in words; null when it is available. */
export function blockedMessage(info: PracticeInfo): string | null {
  const reason: PracticeBlockedReason | null =
    info.startBlockedReason ?? (info.canStart ? null : 'NOT_ENOUGH_QUESTIONS');
  switch (reason) {
    case null:
      return null;
    case 'SIGN_IN_REQUIRED':
      return 'Sign in with your student account to start a practice test.';
    case 'NO_CATEGORY':
      return 'Your student category has not been assigned yet, so practice is not available. Please contact your school or the organization.';
    case 'DAILY_LIMIT_REACHED':
      return limitReachedMessage(info);
    case 'NOT_ENOUGH_QUESTIONS':
      return 'There are not enough practice questions for your category yet. Please try again later.';
    case 'STUDENT_ACCOUNT_REQUIRED':
      return 'Practice tests are for student accounts. Sign in with a student account to start one.';
    case 'OTHER':
      return 'A practice test cannot be started right now. Please try again later.';
  }
}

export function limitReachedMessage(
  info: Pick<PracticeInfo, 'dailyLimit' | 'resetAt' | 'timeZone'>,
) {
  const used = info.dailyLimit === null ? 'all the' : `all ${String(info.dailyLimit)}`;
  const reset = info.resetAt
    ? ` Your allowance resets on ${formatResetTime(info.resetAt, info.timeZone)}.`
    : '';
  return `You have used ${used} practice tests available today.${reset}`;
}

/** A value the backend reported for a named field (the 429 body carries the reset time). */
export function detailOf(error: ApiError, field: string): string | null {
  return error.fieldErrors.find((item) => item.field === field)?.issue ?? null;
}

export interface FailureText {
  title: string;
  message: string;
}

export const DAILY_LIMIT_CODE = 'DAILY_PRACTICE_LIMIT_REACHED';

/** What a failed Start (create attempt) means for the student. */
export function startFailureText(error: ApiError, timeZone: string): FailureText {
  if (error.code === DAILY_LIMIT_CODE || error.status === 429) {
    const resetAt = detailOf(error, 'resetAt');
    return {
      title: 'Daily practice limit reached',
      message: `You have used all the practice tests available today.${
        resetAt ? ` Your allowance resets on ${formatResetTime(resetAt, timeZone)}.` : ''
      }`,
    };
  }
  switch (error.kind) {
    case 'unauthorized':
      return { title: 'Signed out', message: 'Your session has ended. Sign in again to start.' };
    case 'forbidden':
      return {
        title: 'Not available',
        message: 'Only student accounts can take practice tests.',
      };
    case 'notFound':
      return {
        title: 'Category not found',
        message: 'We could not find a practice test for your category.',
      };
    case 'validation':
      return {
        title: 'Not enough questions',
        message:
          'There are not enough practice questions for your category yet. Please try again later.',
      };
    default:
      return { title: 'The practice test could not be started', message: error.userMessage };
  }
}

export function loadFailureText(error: ApiError, what: string): FailureText {
  switch (error.kind) {
    case 'unauthorized':
      return { title: 'Signed out', message: 'Your session has ended. Sign in again to continue.' };
    case 'forbidden':
      return { title: 'Not available', message: `You do not have access to this ${what}.` };
    case 'notFound':
      return {
        title: `${capitalize(what)} not found`,
        message: `This ${what} does not exist or is not yours.`,
      };
    case 'conflict':
      return {
        title: `The ${what} is not ready`,
        message: `This ${what} is not available yet. Finish the test first.`,
      };
    default:
      return { title: `The ${what} could not be loaded`, message: error.userMessage };
  }
}

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** NUMERIC answers: 12, -7, 0.25 or 1/2. The backend re-checks them. */
const NUMERIC_ANSWER = /^-?\d+(?:\.\d+)?$|^-?\d+\/\d+$/;
export const MAX_ANSWER_LENGTH = 50;

export function numericAnswerError(value: string): string | undefined {
  const text = value.trim();
  if (text === '') return 'Type your answer, or choose Skip.';
  if (text.length > MAX_ANSWER_LENGTH)
    return `Use at most ${String(MAX_ANSWER_LENGTH)} characters.`;
  if (!NUMERIC_ANSWER.test(text)) {
    return 'Enter a number such as 12, -7, 0.25 or a fraction such as 1/2.';
  }
  return undefined;
}

export const OUTCOME_TEXT = {
  CORRECT: { label: 'Correct', tone: 'success' },
  INCORRECT: { label: 'Incorrect', tone: 'error' },
  SKIPPED: { label: 'Skipped', tone: 'neutral' },
} as const;
