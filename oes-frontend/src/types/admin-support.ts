/*
 * Admin support lookup: a student's attempts and the timeline of one attempt
 * (oes-backend docs/admin-support-api.md). Everything shown here is what the server returned:
 * the screens never infer an event or a status.
 */

/** Event types the server sends today. Unknown values from a newer backend are still shown. */
export const TIMELINE_EVENT_TYPES = [
  'LOGIN_SUCCESS',
  'LOGIN_FAILED',
  'LOGOUT',
  'SESSION_REPLACED',
  'ELIGIBILITY_CHECKED',
  'EXAM_STARTED',
  'QUESTION_PAPER_LOADED',
  'ANSWER_SAVED',
  'ANSWER_SYNCED',
  'NETWORK_DISCONNECTED',
  'NETWORK_RECONNECTED',
  'EXAM_RESUMED',
  'SYSTEM_CHECK_FAILED',
  'FULLSCREEN_EXITED',
  'FULLSCREEN_ENTERED',
  'PROCTOR_EVENT',
  'PROCTOR_WARNING',
  'SNAPSHOT_PROCESSED',
  'SNAPSHOT_FAILED',
  'SUBMITTED_MANUAL',
  'SUBMITTED_TIMEOUT',
  'SUBMITTED_FORCED',
  'EVALUATION_QUEUED',
  'EVALUATION_COMPLETED',
  'EVALUATION_FAILED',
  'RESULT_PUBLISHED',
] as const;

export type KnownEventType = (typeof TIMELINE_EVENT_TYPES)[number];

/** Statuses the server sends today. The text is whatever the server sent. */
export const TIMELINE_STATUSES = ['SUCCESS', 'FAILED', 'WARNING', 'PENDING', 'RECOVERED'] as const;
export type KnownEventStatus = (typeof TIMELINE_STATUSES)[number];

export type MetadataValue = string | number | boolean | null;

export interface SupportStudent {
  studentId: string;
  displayName: string;
  schoolName: string | null;
  categoryName: string | null;
}

export interface SupportAttempt {
  attemptId: string;
  examId: string;
  examName: string | null;
  /** `LEVEL_1`, `LEVEL_2`, `LEVEL_3` today; kept as text so a new level still shows. */
  examLevel: string;
  attemptNumber: number | null;
  status: string;
  startedAt: string | null;
  submittedAt: string | null;
}

export interface StudentAttempts {
  student: SupportStudent;
  attempts: SupportAttempt[];
  truncated: boolean;
}

export interface AttemptSummary {
  attemptId: string;
  studentId: string;
  examId: string;
  examName: string | null;
  examLevel: string;
  status: string;
  startedAt: string | null;
  submittedAt: string | null;
}

export interface TimelineEvent {
  id: string;
  occurredAt: string;
  /** The server's event type; not limited to {@link KnownEventType}. */
  type: string;
  /** The server's status; not limited to {@link KnownEventStatus}. */
  status: string;
  title: string;
  description: string | null;
  correlationId: string | null;
  requestId: string | null;
  service: string | null;
  source: string | null;
  metadata: Readonly<Record<string, MetadataValue>>;
}

export interface TimelinePagination {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
}

/** Monitoring links the server chose to provide. The app never builds its own. */
export interface TimelineLinks {
  dashboardUrl: string | null;
  logsUrl: string | null;
  traceUrl: string | null;
  errorUrl: string | null;
}

export interface AttemptTimeline {
  attempt: AttemptSummary;
  items: TimelineEvent[];
  pagination: TimelinePagination;
  links: TimelineLinks;
}

/** The filters of one timeline request. `from` and `to` are ISO instants. */
export interface TimelineQuery {
  attemptId: string;
  page: number;
  limit: number;
  from: string | null;
  to: string | null;
  eventTypes: readonly string[];
}
