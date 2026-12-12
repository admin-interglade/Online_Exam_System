import { type ExamEligibility } from '@/types/exam-eligibility';
import {
  type EligibleInvitation,
  type InvitationExam,
  type InvitationExamStatus,
  type NotEligibleInvitation,
} from '@/types/level-eligibility';

/** Pure logic of the student level page (no React, no network). Wording is ours, not the backend's. */

export interface NotEligibleView {
  readonly title: string;
  readonly message: string;
  /** Shown when the student can still do something about it. */
  readonly hint: string | null;
}

/** Friendly wording per reason. `levelName` is the level being unlocked, e.g. "Level 2". */
export function notEligibleView(
  invitation: NotEligibleInvitation,
  levelName: string,
): NotEligibleView {
  switch (invitation.reason) {
    case 'LEVEL_1_NOT_QUALIFIED':
      return {
        title: `You have not qualified for ${levelName}`,
        message: `Complete and pass the previous level to unlock ${levelName}.`,
        hint: 'Practice tests are a good way to prepare for the next attempt.',
      };
    case 'LEVEL_1_RESULT_PENDING':
      return {
        title: 'Your result is not published yet',
        message: `${levelName} opens for you once your previous level result is published and you have qualified.`,
        hint: 'Check back after the results are announced.',
      };
    case 'NO_LEVEL_1_RESULT':
      return {
        title: `${levelName} is not open to you yet`,
        message: `Complete the previous level first. Your result decides whether ${levelName} opens for you.`,
        hint: null,
      };
    case 'NO_EXAM_SCHEDULED':
      return {
        title: `No ${levelName} exam is scheduled yet`,
        message: `You are on track, but the organizers have not scheduled ${levelName} yet. You will be notified as soon as it is.`,
        hint: null,
      };
    case 'ELIGIBILITY_EXPIRED':
      return {
        title: 'Your eligibility has expired',
        message: `The window to take ${levelName} has ended for you. Please contact the organizer if you think this is a mistake.`,
        hint: null,
      };
    case 'ELIGIBILITY_REVOKED':
      return {
        title: 'Your eligibility was withdrawn',
        message: 'Please contact the organizer to find out why.',
        hint: null,
      };
    default:
      return {
        title: `${levelName} is not available to you right now`,
        message: invitation.message ?? 'Please check back later.',
        hint: null,
      };
  }
}

export const EXAM_STATUS_TEXT: Readonly<
  Record<InvitationExamStatus, { label: string; tone: 'info' | 'success' | 'neutral' | 'error' }>
> = {
  SCHEDULED: { label: 'Scheduled', tone: 'info' },
  OPEN: { label: 'Open now', tone: 'success' },
  CLOSED: { label: 'Closed', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'error' },
};

export function formatWhen(iso: string, locale?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

/** "15 Nov 2026, 9:00 am to 12:00 pm"; both dates when the window spans days. */
export function formatWindow(startAt: string, endAt: string, locale?: string): string {
  const start = new Date(startAt);
  const end = new Date(endAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '—';
  const sameDay = start.toDateString() === end.toDateString();
  if (!sameDay) return `${formatWhen(startAt, locale)} to ${formatWhen(endAt, locale)}`;
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(start);
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short' });
  return `${day}, ${time.format(start)} to ${time.format(end)}`;
}

/** "2 days 03:04:05" until the start, from the server's clock. Null once it has started. */
export function formatCountdown(ms: number): string | null {
  if (ms <= 0) return null;
  const total = Math.ceil(ms / 1000);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  const clock = `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return days > 0 ? `${String(days)} ${days === 1 ? 'day' : 'days'} ${clock}` : clock;
}

export function startsInMs(exam: InvitationExam, nowMs: number, offsetMs: number): number {
  const start = new Date(exam.startAt).getTime();
  return Number.isNaN(start) ? 0 : start - (nowMs + offsetMs);
}

export const feeText = (exam: InvitationExam): string | null =>
  exam.feeRequired ? `Exam fee: ${exam.feeAmount}` : null;

export interface StartState {
  readonly canStart: boolean;
  /** Why the button is disabled, in the student's words; null when it is enabled. */
  readonly reason: string | null;
}

/**
 * Whether to offer Start. The browser adds no rules: it needs the server's own `eligible` and
 * an online exam; otherwise it explains with the first refused check's message.
 */
export function startState(invitation: EligibleInvitation): StartState {
  const { exam, eligibility } = invitation;
  if (exam.mode === 'IN_PERSON') {
    return { canStart: false, reason: 'This exam is taken in person, not online.' };
  }
  if (exam.status === 'CANCELLED') return { canStart: false, reason: 'This exam was cancelled.' };
  if (exam.status === 'CLOSED') return { canStart: false, reason: 'This exam has closed.' };
  if (eligibility === null) {
    return exam.status === 'OPEN'
      ? { canStart: true, reason: null }
      : { canStart: false, reason: 'The exam has not opened yet.' };
  }
  if (!eligibility.eligible) return { canStart: false, reason: firstRefusal(eligibility) };
  return { canStart: true, reason: null };
}

function firstRefusal(eligibility: ExamEligibility): string {
  const failed = eligibility.checks.find((check) => !check.passed);
  return failed ? failed.message : 'You cannot start this exam right now.';
}

/** The fee state to show, if any: payment is the student's next step. */
export function paymentNotice(exam: InvitationExam): string | null {
  if (exam.registrationStatus === 'PENDING_PAYMENT' || (exam.feeRequired && !exam.feePaid)) {
    return 'Payment required: pay the exam fee to unlock the start button.';
  }
  return null;
}
