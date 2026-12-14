/** Exam runner types, from oes-backend docs/exam-runner-api.md. */

export type RunnerAttemptStatus =
  'IN_PROGRESS' | 'SUBMITTED' | 'AUTO_SUBMITTED' | 'FORCED_SUBMITTED';

/** How an attempt ended (docs/exam-submission-api.md). */
export type SubmissionType = 'MANUAL' | 'TIMEOUT' | 'PROCTOR_FORCED';
export type NavigationMode = 'FREE' | 'SEQUENTIAL';
export type RunnerQuestionType = 'SINGLE_CHOICE' | 'TRUE_FALSE' | 'NUMERIC';

/** What the server derives from the persisted rows. The browser never invents one. */
export type PaletteStatus =
  'NOT_VISITED' | 'NOT_ANSWERED' | 'ANSWERED' | 'MARKED_FOR_REVIEW' | 'ANSWERED_MARKED_FOR_REVIEW';

/** A saved answer: one option (choice questions) or text (numeric questions). */
export type RunnerAnswer = { optionId: string } | { text: string };

export interface RunnerOption {
  optionId: string;
  label: string;
  text: string;
}

export interface RunnerQuestion {
  questionId: string;
  sectionId: string;
  questionNumber: number;
  /** Null for a question of a section that is not open (sequential exams). */
  questionText: string | null;
  questionType: RunnerQuestionType;
  options: RunnerOption[];
  answer: RunnerAnswer | null;
  status: PaletteStatus;
  markedForReview: boolean;
  accessible: boolean;
  /** The server's answer version and the highest client version it accepted (0 = unanswered). */
  serverVersion: number;
  clientVersion: number;
}

export interface RunnerSection {
  sectionId: string;
  name: string;
  order: number;
  questionCount: number;
  answeredCount: number;
  markedForReviewCount: number;
  accessible: boolean;
}

export interface RunnerTotals {
  questions: number;
  answered: number;
  markedForReview: number;
  notVisited: number;
}

export interface AttemptData {
  attemptId: string;
  examId: string;
  examName: string;
  level: string | null;
  studentName: string | null;
  status: RunnerAttemptStatus;
  startedAt: string;
  expiresAt: string;
  serverTime: string;
  remainingTimeSeconds: number;
  navigationMode: NavigationMode;
  currentSectionId: string | null;
  fullscreenRequired: boolean;
  warningThresholdsSeconds: number[];
  proctoringEnabled: boolean;
  /** The proctoring policy captured on the attempt and the server's count; null from an older backend. */
  proctoringPolicy: ProctoringStanding | null;
  /** Set while a proctoring rule holds the exam paused (the timer is frozen). */
  paused: PausedState | null;
  totals: RunnerTotals;
  /** Resume bookkeeping (docs/exam-recovery-api.md); null from a backend that does not send it. */
  resumeCount: number | null;
  maxResumes: number | null;
  sections: RunnerSection[];
  questions: RunnerQuestion[];
  /** The recorded submission of a finished attempt; null while it runs. */
  submission: SubmissionInfo | null;
}

/** The submission as `GET /questions` reports it for a finished attempt. */
export interface SubmissionInfo {
  submissionId: string;
  receiptNumber: string;
  submissionType: SubmissionType;
  submittedAt: string;
  answered: number;
  unanswered: number;
  markedForReview: number;
}

export interface AttemptStatusData {
  attemptId: string;
  status: RunnerAttemptStatus;
  serverTime: string;
  remainingTimeSeconds: number;
  expiresAt: string;
  submittedAt: string | null;
  autoSubmitted: boolean;
  paused: PausedState | null;
  totals: RunnerTotals;
}

/** A proctoring rule paused the exam until a reviewer lets it continue (docs/proctoring-rules-api.md). */
export interface PausedState {
  since: string;
  reason: string | null;
}

export const RULE_ACTIONS = [
  'WARN',
  'FINAL_WARNING',
  'FLAG_FOR_REVIEW',
  'PAUSE',
  'AUTO_SUBMIT',
] as const;
export type RuleAction = (typeof RULE_ACTIONS)[number];

/** What a proctoring rule did, as the student is told. */
export interface RuleActionNotice {
  action: RuleAction;
  message: string;
}

export interface NavigateResult {
  questionId: string;
  status: PaletteStatus;
  currentSectionId: string | null;
  sectionChanged: boolean;
  serverTime: string;
  remainingTimeSeconds: number;
}

export interface SaveAnswerResult {
  questionId: string;
  status: PaletteStatus;
  markedForReview: boolean;
  savedAt: string;
  remainingTimeSeconds: number | null;
  /** What the server stored, and its versions (null from a backend without versions). */
  answer: RunnerAnswer | null;
  serverVersion: number | null;
  clientVersion: number | null;
}

/** One queued answer sent to `POST /answers/sync`. */
export interface SyncAnswerInput {
  questionId: string;
  answer: RunnerAnswer | null;
  clientVersion: number;
  clientTimestamp: string;
}

export interface SyncedAnswer {
  questionId: string;
  serverVersion: number;
  clientVersion: number | null;
  status: 'SYNCED' | 'DUPLICATE';
  answerStatus: PaletteStatus | null;
  savedAt: string | null;
}

export interface FailedAnswer {
  questionId: string;
  code: string;
  serverVersion: number | null;
  clientVersion: number | null;
  /** The server's answer, on a stale write (null when it has none). */
  answer: RunnerAnswer | null;
  hasServerAnswer: boolean;
}

export interface SyncResult {
  synced: SyncedAnswer[];
  failed: FailedAnswer[];
  remainingTimeSeconds: number | null;
  serverTime: string | null;
}

export type SessionStatus = 'STARTED' | 'CONTINUED' | 'RESUMED';

export interface ResumeResult {
  attemptId: string;
  sessionId: string;
  sessionStatus: SessionStatus;
  resumeCount: number;
  maxResumes: number;
  resumesRemaining: number | null;
  serverTime: string;
  expiresAt: string;
  remainingTimeSeconds: number;
  lastSavedAt: string | null;
}

export interface ReviewResult {
  questionId: string;
  markedForReview: boolean;
  status: PaletteStatus;
}

export interface SubmitResult {
  attemptId: string;
  submissionId: string;
  receiptNumber: string;
  submissionType: SubmissionType;
  status: Exclude<RunnerAttemptStatus, 'IN_PROGRESS'>;
  submittedAt: string;
  autoSubmitted: boolean;
  answeredCount: number;
  unansweredCount: number;
  markedForReviewCount: number;
}

/** What the server counted from the saved answers, for the confirmation dialog. */
export interface SubmissionSummary {
  attemptId: string;
  status: RunnerAttemptStatus;
  totalQuestions: number;
  answered: number;
  unanswered: number;
  markedForReview: number;
  answeredAndMarked: number;
  remainingTimeSeconds: number;
  serverTime: string | null;
  canSubmit: boolean;
}

export type ReceiptResultStatus = 'PENDING_REVIEW' | 'PUBLISHED' | 'WITHHELD';

/** The submission receipt. Never carries marks or an outcome. */
export interface SubmissionReceipt {
  receiptNumber: string;
  submissionId: string;
  attemptId: string;
  submissionType: SubmissionType;
  submittedAt: string;
  status: Exclude<RunnerAttemptStatus, 'IN_PROGRESS'>;
  studentName: string | null;
  examName: string;
  level: string | null;
  levelName: string | null;
  examCycle: string | null;
  totalQuestions: number;
  answered: number;
  unanswered: number;
  markedForReview: number;
  resultStatus: ReceiptResultStatus;
  generatedAt: string | null;
}

export const PROCTORING_ACTIONS = ['WARN', 'FLAG_FOR_REVIEW', 'FORCE_SUBMIT'] as const;
export type ProctoringAction = (typeof PROCTORING_ACTIONS)[number];

/** The attempt's proctoring policy and the server's violation count (never counted by the page). */
export interface ProctoringStanding {
  /** Whether the policy is switched on (off: events are only recorded). */
  policyEnabled: boolean;
  maxViolations: number;
  flagAfter: number;
  action: ProctoringAction;
  violationCount: number;
}

/** What posting a proctor event returned; a forced submission shows up as `attemptStatus`. */
export interface ProctorEventResult {
  recorded: boolean;
  attemptStatus: RunnerAttemptStatus | null;
  /** The server already had this event id (a retry): nothing new was stored. */
  duplicate: boolean;
  /** Whether the event counts as a violation, with the policy and count; null from an older backend. */
  standing: (ProctoringStanding & { violation: boolean }) | null;
  actions: RuleActionNotice[];
  paused: boolean;
}

export const PROCTOR_EVENT_TYPES = [
  'FULLSCREEN_EXIT',
  'TAB_SWITCH',
  'WINDOW_BLUR',
  'COPY_PASTE',
  'CAMERA_DENIED',
  'CAMERA_LOST',
  'NETWORK_LOST',
  'NETWORK_DISCONNECTED',
  'NETWORK_RECONNECTED',
  'OTHER',
  'RIGHT_CLICK',
  'KEYBOARD_SHORTCUT',
  'WINDOW_RESIZE',
  'PAGE_RELOAD',
  'MULTIPLE_DISPLAYS',
  'AUDIO_ACTIVITY',
] as const;
export type ProctorEventType = (typeof PROCTOR_EVENT_TYPES)[number];

export const KEYBOARD_SHORTCUTS = [
  'COPY',
  'CUT',
  'PASTE',
  'PRINT',
  'SAVE',
  'VIEW_SOURCE',
  'DEVTOOLS',
  'PRINT_SCREEN',
] as const;
export type KeyboardShortcut = (typeof KEYBOARD_SHORTCUTS)[number];

export interface ProctorEventInput {
  eventType: ProctorEventType;
  /** Chosen once per event and reused on every retry, so the server stores it once. */
  eventId?: string;
  occurredAt: string;
  metadata?: Record<string, string | number | boolean>;
  /** The question on screen when it happened. */
  questionId?: string;
  /** The runner's section id (`section-2`). */
  sectionId?: string;
  /** The id of the webcam snapshot taken for this event. */
  snapshotRef?: string;
}

/**
 * Browser and device details sent with a batch of events (docs/proctoring-events-api.md). Only
 * what the page can read; the server takes the user agent and the IP from the request.
 */
export interface DeviceInfo {
  platform?: string;
  language?: string;
  timeZone?: string;
  screen?: string;
  viewport?: string;
  pixelRatio?: number;
  cores?: number;
  memoryGb?: number;
  touch?: boolean;
  connection?: string;
}

export const PROCTOR_BATCH_STATUSES = ['STORED', 'DUPLICATE', 'DROPPED', 'REJECTED'] as const;
export type ProctorBatchStatus = (typeof PROCTOR_BATCH_STATUSES)[number];

/** What the server did with a batch of events: one result per event, then the standing. */
export interface ProctorBatchResult {
  results: { eventId: string; status: ProctorBatchStatus; violation: boolean }[];
  attemptStatus: RunnerAttemptStatus;
  /** The attempt had already ended: the events were stored for review only. */
  late: boolean;
  standing: ProctoringStanding;
  /** What the proctoring rules did because of this batch (none from an older backend). */
  actions: RuleActionNotice[];
  paused: boolean;
}
