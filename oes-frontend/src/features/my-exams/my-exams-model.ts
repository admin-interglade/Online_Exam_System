import { type ApiError } from '@/services/api/api-error';
import {
  type EligibilityStatus,
  type PastExam,
  type QualificationStatus,
  type RegistrationStatus,
  type ResultStatus,
  type UpcomingExam,
  type UpcomingStatus,
} from '@/types/my-exams';
import { type Tone } from '@/types/ui';

/**
 * Display rules of the My Exams page. Every decision about eligibility, start and result
 * visibility is the backend's; the browser only formats it, and closes Start on screen once the
 * window has passed (the server would refuse it anyway).
 */

export const COPY = {
  pageTitle: 'My Exams',
  intro: 'Your scheduled exams, the ones you have taken, and their results.',
  navLabel: 'My Exams',
  tabs: { upcoming: 'Upcoming Exams', past: 'Past Exams' },
  emptyUpcoming: {
    title: 'No upcoming exams',
    message: "You currently don't have any scheduled exams.",
    hint: 'Check your eligibility or exam schedule for future opportunities.',
  },
  emptyPast: { title: 'No past exams', message: 'Your completed exams will appear here.' },
  emptyFiltered: {
    title: 'No exams match these filters',
    message: 'Try another level, exam cycle or name.',
  },
  resultPending: {
    title: 'Result Pending',
    message: 'Your exam has been completed. The result will be available after it is published.',
  },
  loadError: {
    title: 'Your exams could not be loaded',
    message: 'Please check your connection and try again.',
  },
} as const;

// --- statuses ----------------------------------------------------------------------------------

const UPCOMING_STATUS_VIEW: Record<UpcomingStatus, { label: string; tone: Tone }> = {
  UPCOMING: { label: 'Upcoming', tone: 'info' },
  LIVE: { label: 'Live now', tone: 'success' },
  IN_PROGRESS: { label: 'In progress', tone: 'warning' },
  REGISTRATION_INCOMPLETE: { label: 'Registration incomplete', tone: 'warning' },
  NOT_ELIGIBLE: { label: 'Not eligible', tone: 'error' },
  EXPIRED: { label: 'Exam window closed', tone: 'neutral' },
};

export function upcomingStatusView(status: UpcomingStatus) {
  return UPCOMING_STATUS_VIEW[status];
}

export const REGISTRATION_LABELS: Record<RegistrationStatus, string> = {
  REGISTERED: 'Registered',
  PENDING_PAYMENT: 'Payment pending',
  NOT_REGISTERED: 'Not registered',
};

export const ELIGIBILITY_LABELS: Record<EligibilityStatus, string> = {
  ELIGIBLE: 'Eligible',
  PENDING: 'Eligibility pending',
  NOT_ELIGIBLE: 'Not eligible',
};

const RESULT_VIEW: Record<ResultStatus, { label: string; tone: Tone }> = {
  PUBLISHED: { label: 'Published', tone: 'success' },
  PENDING: { label: 'Result Pending', tone: 'neutral' },
  NOT_AVAILABLE: { label: 'No result', tone: 'neutral' },
  NOT_ATTEMPTED: { label: 'Not attempted', tone: 'neutral' },
};

export function resultStatusView(status: ResultStatus) {
  return RESULT_VIEW[status];
}

const QUALIFICATION_VIEW: Record<QualificationStatus, { label: string; tone: Tone }> = {
  QUALIFIED: { label: 'Qualified', tone: 'success' },
  NOT_QUALIFIED: { label: 'Not qualified', tone: 'neutral' },
  PENDING: { label: 'Qualification pending', tone: 'neutral' },
};

export function qualificationView(status: QualificationStatus) {
  return QUALIFICATION_VIEW[status];
}

// --- dates and numbers -------------------------------------------------------------------------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2026-11-15` → `15 Nov 2026`: the organization's calendar day, never shifted by the device. */
export function formatExamDate(value: string | null): string {
  if (!value) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  if (!match || !month) return value;
  return `${String(Number(match[3]))} ${month} ${match[1] ?? ''}`;
}

/** `10:00:00` → `10:00 AM`; `13:05:00` → `1:05 PM`. */
export function formatExamTime(value: string): string {
  const match = /^(\d{2}):(\d{2})/.exec(value);
  if (!match) return value;
  const hours = Number(match[1]);
  const suffix = hours >= 12 ? 'PM' : 'AM';
  const twelve = hours % 12 === 0 ? 12 : hours % 12;
  return `${String(twelve)}:${match[2] ?? '00'} ${suffix}`;
}

/** `Asia/Kolkata` → `Asia/Kolkata (IST)` where the browser knows a short name. */
export function formatTimezone(timeZone: string, at: string): string {
  try {
    const short = new Intl.DateTimeFormat('en-IN', { timeZone, timeZoneName: 'short' })
      .formatToParts(new Date(at))
      .find((part) => part.type === 'timeZoneName')?.value;
    return short && short !== timeZone ? `${timeZone} (${short})` : timeZone;
  } catch {
    return timeZone;
  }
}

const pad = (value: number) => String(value).padStart(2, '0');

/** `02d 04h 32m 15s` (whole seconds, never negative). */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const seconds = total % 60;
  return `${pad(days)}d ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
}

const trimNumber = (value: number) => String(Math.round(value * 100) / 100);

/** `82/100`, or null when there is no published score. */
export function scoreText(exam: PastExam): string | null {
  if (exam.score === null) return null;
  return exam.totalMarks === null
    ? trimNumber(exam.score)
    : `${trimNumber(exam.score)}/${trimNumber(exam.totalMarks)}`;
}

export function percentageText(exam: PastExam): string | null {
  return exam.percentage === null ? null : `${trimNumber(exam.percentage)}%`;
}

// --- the exam window on screen -----------------------------------------------------------------

export type WindowPhase = 'BEFORE' | 'OPEN' | 'CLOSED';

/** Where the server-aligned clock stands against the exam's window. */
export function windowPhase(startAt: string, endAt: string, serverNowMs: number): WindowPhase {
  const start = Date.parse(startAt);
  const end = Date.parse(endAt);
  if (!Number.isNaN(end) && serverNowMs >= end) return 'CLOSED';
  if (!Number.isNaN(start) && serverNowMs < start) return 'BEFORE';
  return 'OPEN';
}

/** Server time minus device time, from a response's `serverTime` and when it arrived. */
export function serverOffsetMs(serverTime: string, receivedAtMs: number): number {
  const server = Date.parse(serverTime);
  return Number.isNaN(server) ? 0 : server - receivedAtMs;
}

export interface StartButtonView {
  readonly label: 'Start Exam' | 'Continue Exam';
  readonly enabled: boolean;
  /** What a click does: open the start page, or resume the running attempt. */
  readonly kind: 'START' | 'CONTINUE';
}

/**
 * The Start / Continue button. Enabled only when the backend offered the action AND the window
 * is open on the server-aligned clock: before the start it waits (the page refreshes when the
 * window opens), after the end it closes. The server re-checks everything on click.
 */
export function startButtonView(exam: UpcomingExam, phase: WindowPhase): StartButtonView {
  const continuing = exam.action === 'CONTINUE' || exam.status === 'IN_PROGRESS';
  return {
    label: continuing ? 'Continue Exam' : 'Start Exam',
    kind: continuing ? 'CONTINUE' : 'START',
    enabled: exam.canStart && exam.action !== null && phase === 'OPEN',
  };
}

// --- errors -----------------------------------------------------------------------------------

/** What to tell the student when Continue was refused; the server's check reasons when it sent them. */
export function resumeErrorText(error: ApiError): string {
  if (error.code === 'EXAM_NOT_ELIGIBLE') {
    const reasons = error.fieldErrors.map((item) => item.issue.trim()).filter(Boolean);
    return reasons.length > 0
      ? reasons.join(' ')
      : 'You cannot continue this exam right now. Your exam details have been refreshed.';
  }
  if (error.code === 'SESSION_ACTIVE_ELSEWHERE') {
    return 'This exam is open on another device or browser. Close it there, then try again.';
  }
  switch (error.kind) {
    case 'unauthorized':
      return 'Your session has ended. Sign in again to continue the exam.';
    case 'forbidden':
      return 'You do not have permission to take this exam.';
    case 'notFound':
      return 'This exam is no longer available to you.';
    case 'conflict':
      return 'This exam cannot be continued right now. Your exam details have been refreshed.';
    case 'network':
    case 'timeout':
      return 'The exam could not be opened. Check your connection and try again.';
    default:
      return 'The exam could not be opened. Please try again.';
  }
}

export function calendarErrorText(error: ApiError): string {
  if (error.kind === 'conflict') return 'This exam is no longer upcoming, so it cannot be added.';
  if (error.kind === 'notFound') return 'This exam is not available to you.';
  if (error.kind === 'network' || error.kind === 'timeout') {
    return 'The calendar file could not be downloaded. Check your connection and try again.';
  }
  return 'The calendar file could not be downloaded. Please try again.';
}
