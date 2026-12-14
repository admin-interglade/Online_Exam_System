import { type AttemptHistoryStatus } from '@/types/reattempt';

/** Student-facing copy of the exam history page (scanned for a supportive tone by its test). */
export const EXAM_HISTORY_CONTENT = {
  pageTitle: 'Exam history',
  navLabel: 'Exam history',
  intro: 'Every Level 1 attempt in one place. Results appear here once they are published.',
  caption: 'Your Level 1 attempts',
  loading: 'Loading your exam history',
  loadError: {
    title: "We couldn't load your exam history",
    message: 'Check your connection and try again.',
  },
  empty: {
    title: 'No attempts yet',
    message: 'Your attempts will appear here after you register and take an exam.',
  },
  columns: {
    attempt: 'Attempt',
    exam: 'Exam',
    date: 'Date',
    score: 'Score',
    result: 'Result',
    rank: 'Rank',
    status: 'Status',
  },
  resultPending: 'Result pending',
  notAvailable: 'Not available',
  results: {
    QUALIFIED: 'Qualified',
    NOT_QUALIFIED: 'Not qualified yet',
    DISQUALIFIED: 'Disqualified',
    PENDING: 'Result pending',
  },
  statuses: {
    REGISTERED: 'Registered',
    PENDING_PAYMENT: 'Payment pending',
    IN_PROGRESS: 'In progress',
    COMPLETED: 'Completed',
    CANCELLED: 'Cancelled',
  } satisfies Record<AttemptHistoryStatus, string>,
  nextAttempt: 'Ready for another attempt?',
  attemptLabel: (number: number) => `Attempt ${String(number)}`,
} as const;
