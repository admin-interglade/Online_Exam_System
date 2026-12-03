/**
 * Public lifecycle of an exam (OES-31), decided only by the server from configured dates.
 * Only PUBLISHED and CLOSED exams with a complete schedule are public; drafts never are.
 */
export const PUBLIC_EXAM_STATUSES = [
  'upcoming',
  'registration-open',
  'registration-closed',
  'completed',
] as const;
export type PublicExamStatus = (typeof PUBLIC_EXAM_STATUSES)[number];

/** Internal statuses that may appear on the public calendar. */
export const PUBLIC_SOURCE_STATUSES = ['PUBLISHED', 'CLOSED'] as const;

export interface ScheduleDates {
  readonly status: string;
  readonly registration_opens_at: Date | null;
  readonly registration_closes_at: Date | null;
  readonly starts_at: Date | null;
  readonly ends_at: Date | null;
}

/**
 * - completed: the exam window has ended.
 * - registration-closed: past the deadline, or an admin CLOSED registration early.
 * - upcoming: registration has not opened yet.
 * - registration-open: otherwise.
 * `null` when the exam is not public or its schedule is incomplete.
 */
export function publicExamStatus(exam: ScheduleDates, now: Date): PublicExamStatus | null {
  if (!(PUBLIC_SOURCE_STATUSES as readonly string[]).includes(exam.status)) return null;
  const { registration_opens_at: opens, registration_closes_at: closes } = exam;
  const { starts_at: starts, ends_at: ends } = exam;
  if (!closes || !starts || !ends) return null;
  const at = now.getTime();
  if (at >= ends.getTime()) return 'completed';
  if (exam.status === 'CLOSED' || at >= closes.getTime()) return 'registration-closed';
  if (opens && at < opens.getTime()) return 'upcoming';
  return 'registration-open';
}
