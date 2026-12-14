/**
 * The student's "My Exams" page (oes-backend docs/my-exams-api.md). Every status and flag is
 * decided by the backend; the browser only displays them. `canStart` and `action` come from the
 * same checks `POST /student/exams/:examId/start` re-runs.
 */

export const MY_EXAMS_TABS = ['upcoming', 'past'] as const;
export type MyExamsTab = (typeof MY_EXAMS_TABS)[number];

export const UPCOMING_STATUSES = [
  'UPCOMING',
  'LIVE',
  'IN_PROGRESS',
  'REGISTRATION_INCOMPLETE',
  'NOT_ELIGIBLE',
  'EXPIRED',
] as const;
export type UpcomingStatus = (typeof UPCOMING_STATUSES)[number];

export const REGISTRATION_STATUSES = ['REGISTERED', 'PENDING_PAYMENT', 'NOT_REGISTERED'] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];

export const ELIGIBILITY_STATUSES = ['ELIGIBLE', 'PENDING', 'NOT_ELIGIBLE'] as const;
export type EligibilityStatus = (typeof ELIGIBILITY_STATUSES)[number];

export const START_ACTIONS = ['START', 'CONTINUE'] as const;
export type StartAction = (typeof START_ACTIONS)[number];

export const RESULT_STATUSES = ['PUBLISHED', 'PENDING', 'NOT_AVAILABLE', 'NOT_ATTEMPTED'] as const;
export type ResultStatus = (typeof RESULT_STATUSES)[number];

export const QUALIFICATION_STATUSES = ['QUALIFIED', 'NOT_QUALIFIED', 'PENDING'] as const;
export type QualificationStatus = (typeof QUALIFICATION_STATUSES)[number];

export interface UpcomingExam {
  examId: string;
  examName: string;
  level: string;
  levelName: string;
  /** `2026-11-15`, `10:00:00` and `11:00:00` in `timezone` (the student's slot when they have one). */
  examDate: string;
  startTime: string;
  endTime: string;
  timezone: string;
  /** The same window as instants: the countdown counts to these. */
  startAt: string;
  endAt: string;
  durationMinutes: number;
  slotLabel: string | null;
  status: UpcomingStatus;
  registrationStatus: RegistrationStatus;
  eligibilityStatus: EligibilityStatus;
  canStart: boolean;
  action: StartAction | null;
  attemptId: string | null;
  /** Why Start is not offered, in the server's words; null when it is. */
  message: string | null;
}

export interface PastExam {
  examId: string;
  /** Null when the student never sat the exam. */
  attemptId: string | null;
  attemptNumber: number | null;
  examName: string;
  level: string;
  levelName: string;
  examDate: string | null;
  submittedAt: string | null;
  /** Only for a published result; null otherwise (the server never sends them earlier). */
  score: number | null;
  totalMarks: number | null;
  percentage: number | null;
  resultStatus: ResultStatus;
  qualificationStatus: QualificationStatus | null;
  hasResult: boolean;
  hasScorecard: boolean;
}

export interface MyExamsPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface MyExamsList<T> {
  items: T[];
  pagination: MyExamsPagination;
}

export interface MyExams {
  serverTime: string;
  timezone: string;
  upcoming: MyExamsList<UpcomingExam> | null;
  past: MyExamsList<PastExam> | null;
  filters: {
    levels: { level: string; levelName: string }[];
    examCycles: string[];
  };
}

export interface MyExamsQuery {
  tab: MyExamsTab;
  page: number;
  limit: number;
  level: string | null;
  examCycle: string | null;
  q: string | null;
}

/** What `POST /start` answered (Continue). */
export interface ResumedAttempt {
  attemptId: string;
  examId: string;
  resumed: boolean;
}

export interface CalendarFile {
  blob: Blob;
  fileName: string;
}
