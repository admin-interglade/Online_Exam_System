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

/** "20 min 00 sec": a time taken or a permitted duration on a scorecard. */
export function formatMinSec(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes)} min ${String(seconds).padStart(2, '0')} sec`;
}

/** "73.33%": up to two decimals, no trailing zeros (the backend rounds to two). */
export function formatPercent(value: number): string {
  return `${String(Number(value.toFixed(2)))}%`;
}

/** Marks as the backend reports them: whole numbers stay whole, decimals keep up to two. */
export function formatMarks(value: number): string {
  return String(Number(value.toFixed(2)));
}

/** "29 Oct 2026, 2:45 pm": when a test was submitted, in the reader's locale. */
export function formatSubmitted(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    date,
  );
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
      return info.audience === 'VISITOR'
        ? 'Choose your exam category to see the practice test.'
        : 'Your student category has not been assigned yet, so practice is not available. Please contact your school or the organization.';
    case 'ACCOUNT_NOT_ACTIVE':
      return 'Your registration is not complete yet. Complete the registration fee payment to unlock practice tests.';
    case 'DAILY_LIMIT_REACHED':
      return limitReachedMessage(info);
    case 'NOT_ENOUGH_QUESTIONS':
      return 'There are not enough practice questions for this category yet. Please try again later.';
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
export function startFailureText(error: ApiError, timeZone: string, visitor = false): FailureText {
  if (error.code === DAILY_LIMIT_CODE || error.status === 429) {
    const resetAt = detailOf(error, 'resetAt');
    const reset = resetAt ? ` Your allowance resets on ${formatResetTime(resetAt, timeZone)}.` : '';
    return {
      title: 'Daily practice limit reached',
      message: visitor
        ? `Practice tests without an account are limited each day for everyone on your network.${reset} Sign in with a student account for your own allowance.`
        : `You have used all the practice tests available today.${reset}`,
    };
  }
  switch (error.kind) {
    case 'unauthorized':
      return { title: 'Signed out', message: 'Your session has ended. Sign in again to start.' };
    case 'forbidden':
      return {
        title: 'Not available',
        message:
          'This account cannot start a practice test right now. If your registration is not complete, finish the registration payment first. Only student accounts can take practice tests.',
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

/** Shown instead of a score or answers while the attempt is not submitted (409). */
export function notSubmittedText(what: 'result' | 'review'): FailureText {
  return {
    title: `The ${what} is not available yet`,
    message:
      what === 'result'
        ? 'Your result will be available after the practice test is submitted.'
        : 'You can review your answers after the practice test is submitted.',
  };
}

export function loadFailureText(error: ApiError, what: string, visitor = false): FailureText {
  if (visitor && (error.kind === 'unauthorized' || error.kind === 'notFound')) {
    // A visitor's secret lives only in the browser tab that started the test.
    return {
      title: `This ${what} cannot be opened here`,
      message: `Practice tests taken without an account can only be reopened in the browser tab where they were started. Start a new practice test.`,
    };
  }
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

/**
 * How a reviewed question is described. The backend's `SKIPPED` outcome means the question was
 * not answered. Each state has an icon in the screens and always this text, never colour alone.
 */
export const REVIEW_STATE_TEXT = {
  CORRECT: { label: 'Answered correctly', short: 'Correct', tone: 'success' },
  INCORRECT: { label: 'Answered incorrectly', short: 'Incorrect', tone: 'error' },
  SKIPPED: { label: 'Unanswered', short: 'Unanswered', tone: 'neutral' },
} as const;

export const OUTCOME_TEXT = {
  CORRECT: { label: 'Correct', tone: 'success' },
  INCORRECT: { label: 'Incorrect', tone: 'error' },
  SKIPPED: { label: 'Skipped', tone: 'neutral' },
} as const;

/** The question on screen in the review, from `?q=` (1-based); anything else opens question 1. */
export function questionIndexFrom(value: string | null, total: number): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > total) return 0;
  return number - 1;
}
