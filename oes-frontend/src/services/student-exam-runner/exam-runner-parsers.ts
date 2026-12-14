import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import {
  type AttemptData,
  type AttemptStatusData,
  type FailedAnswer,
  type NavigateResult,
  type PaletteStatus,
  type PausedState,
  PROCTOR_BATCH_STATUSES,
  type ProctorBatchResult,
  type ProctorEventResult,
  PROCTORING_ACTIONS,
  type ProctoringStanding,
  type ReceiptResultStatus,
  type ResumeResult,
  type ReviewResult,
  RULE_ACTIONS,
  type RuleActionNotice,
  type RunnerAnswer,
  type RunnerAttemptStatus,
  type RunnerQuestion,
  type RunnerQuestionType,
  type RunnerSection,
  type RunnerTotals,
  type SaveAnswerResult,
  type SessionStatus,
  type SubmissionInfo,
  type SubmissionReceipt,
  type SubmissionSummary,
  type SubmissionType,
  type SubmitResult,
  type SyncedAnswer,
  type SyncResult,
} from '@/types/exam-runner';

/*
 * Strict readers for the exam runner responses. A missing id, status or count is a broken
 * response and becomes an ApiError. Nothing here ever reads a correct answer: the server does
 * not send one.
 */

const ATTEMPT_STATUSES: readonly RunnerAttemptStatus[] = [
  'IN_PROGRESS',
  'SUBMITTED',
  'AUTO_SUBMITTED',
  'FORCED_SUBMITTED',
];
const FINISHED_STATUSES = ['SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED'] as const;
const SUBMISSION_TYPES: readonly SubmissionType[] = ['MANUAL', 'TIMEOUT', 'PROCTOR_FORCED'];
const RESULT_STATUSES: readonly ReceiptResultStatus[] = ['PENDING_REVIEW', 'PUBLISHED', 'WITHHELD'];
const PALETTE_STATUSES: readonly PaletteStatus[] = [
  'NOT_VISITED',
  'NOT_ANSWERED',
  'ANSWERED',
  'MARKED_FOR_REVIEW',
  'ANSWERED_MARKED_FOR_REVIEW',
];
const QUESTION_TYPES: readonly RunnerQuestionType[] = ['SINGLE_CHOICE', 'TRUE_FALSE', 'NUMERIC'];

const optionalCount = (value: unknown) =>
  value === null || value === undefined ? null : count(value);

function readTotals(value: unknown): RunnerTotals {
  const raw = record(value);
  return {
    questions: count(raw.questions),
    answered: count(raw.answered),
    markedForReview: count(raw.markedForReview),
    notVisited: count(raw.notVisited),
  };
}

function readAnswer(value: unknown): RunnerAnswer | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  if (typeof raw.optionId === 'string' && raw.optionId !== '') return { optionId: raw.optionId };
  if (Array.isArray(raw.optionIds) && typeof raw.optionIds[0] === 'string') {
    return { optionId: raw.optionIds[0] };
  }
  if (typeof raw.text === 'string') return { text: raw.text };
  throw new ShapeError();
}

function readQuestion(value: unknown): RunnerQuestion {
  const raw = record(value);
  const accessible = raw.accessible === undefined ? true : bool(raw.accessible);
  const questionType = oneOf(raw.questionType, QUESTION_TYPES);
  const options = list(raw.options ?? []).map((item) => {
    const option = record(item);
    return {
      optionId: text(option.optionId),
      label: text(option.label),
      text: text(option.text),
    };
  });
  const questionText = nullableText(raw.questionText);
  if (accessible) {
    // An open question without text, or a choice question without choices, cannot be answered.
    if (questionText === null) throw new ShapeError();
    if (questionType !== 'NUMERIC' && options.length < 2) throw new ShapeError();
  }
  return {
    questionId: text(raw.questionId),
    sectionId: text(raw.sectionId),
    questionNumber: count(raw.questionNumber),
    questionText,
    questionType,
    options,
    answer: readAnswer(raw.answer),
    status: oneOf(raw.status, PALETTE_STATUSES),
    markedForReview: bool(raw.markedForReview),
    accessible,
    // Absent from a backend without answer versions: 0 means "nothing saved with a version".
    serverVersion: raw.serverVersion === undefined ? 0 : count(raw.serverVersion),
    clientVersion: raw.clientVersion === undefined ? 0 : count(raw.clientVersion),
  };
}

function readSection(value: unknown): RunnerSection {
  const raw = record(value);
  return {
    sectionId: text(raw.sectionId),
    name: text(raw.name),
    order: count(raw.order),
    questionCount: count(raw.questionCount),
    answeredCount: count(raw.answeredCount),
    markedForReviewCount: count(raw.markedForReviewCount),
    accessible: raw.accessible === undefined ? true : bool(raw.accessible),
  };
}

function readSubmission(value: unknown): SubmissionInfo | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return {
    submissionId: text(raw.submissionId),
    receiptNumber: text(raw.receiptNumber),
    submissionType: oneOf(raw.submissionType, SUBMISSION_TYPES),
    submittedAt: text(raw.submittedAt),
    answered: count(raw.answered),
    unanswered: count(raw.unanswered),
    markedForReview: count(raw.markedForReview),
  };
}

export function parseAttempt(payload: unknown): AttemptData {
  return parseEnvelope(payload, 'exam attempt', (data) => {
    const raw = record(data);
    const status = oneOf(raw.status, ATTEMPT_STATUSES);
    const questions = list(raw.questions ?? []).map(readQuestion);
    const sections = list(raw.sections ?? []).map(readSection);
    // A running attempt always has something to answer; a finished one sends nothing.
    if (status === 'IN_PROGRESS' && questions.length === 0) throw new ShapeError();
    const proctoring = raw.proctoring === undefined ? null : record(raw.proctoring);
    return {
      attemptId: text(raw.attemptId),
      examId: text(raw.examId),
      examName: text(raw.examName),
      level: nullableText(raw.level),
      studentName: nullableText(raw.studentName),
      status,
      startedAt: text(raw.startedAt),
      expiresAt: text(raw.expiresAt),
      serverTime: text(raw.serverTime),
      remainingTimeSeconds: count(raw.remainingTimeSeconds),
      navigationMode: oneOf(raw.navigationMode, ['FREE', 'SEQUENTIAL'] as const),
      currentSectionId: nullableText(raw.currentSectionId),
      fullscreenRequired: bool(raw.fullscreenRequired),
      warningThresholdsSeconds: list(raw.warningThresholdsSeconds ?? []).map(count),
      proctoringEnabled: proctoring === null ? false : bool(proctoring.enabled),
      proctoringPolicy:
        proctoring === null || proctoring.violationCount === undefined
          ? null
          : readStanding(proctoring),
      paused: readPaused(raw.paused),
      totals: readTotals(raw.totals),
      resumeCount: optionalCount(raw.resumeCount),
      maxResumes: optionalCount(raw.maxResumes),
      sections,
      questions,
      submission: readSubmission(raw.submission),
    };
  });
}

export function parseStatus(payload: unknown): AttemptStatusData {
  return parseEnvelope(payload, 'exam status', (data) => {
    const raw = record(data);
    return {
      attemptId: text(raw.attemptId),
      status: oneOf(raw.status, ATTEMPT_STATUSES),
      serverTime: text(raw.serverTime),
      remainingTimeSeconds: count(raw.remainingTimeSeconds),
      expiresAt: text(raw.expiresAt),
      submittedAt: nullableText(raw.submittedAt),
      autoSubmitted: raw.autoSubmitted === undefined ? false : bool(raw.autoSubmitted),
      paused: readPaused(raw.paused),
      totals: readTotals(raw.totals),
    };
  });
}

export function parseNavigate(payload: unknown): NavigateResult {
  return parseEnvelope(payload, 'exam navigation', (data) => {
    const raw = record(data);
    return {
      questionId: text(raw.questionId),
      status: oneOf(raw.status, PALETTE_STATUSES),
      currentSectionId: nullableText(raw.currentSectionId),
      sectionChanged: bool(raw.sectionChanged),
      serverTime: text(raw.serverTime),
      remainingTimeSeconds: count(raw.remainingTimeSeconds),
    };
  });
}

export function parseSaveAnswer(payload: unknown): SaveAnswerResult {
  return parseEnvelope(payload, 'exam answer', (data) => {
    const raw = record(data);
    return {
      questionId: text(raw.questionId),
      status: oneOf(raw.status, PALETTE_STATUSES),
      markedForReview: bool(raw.markedForReview),
      savedAt: text(raw.savedAt),
      remainingTimeSeconds: optionalCount(raw.remainingTimeSeconds),
      answer: raw.answer === undefined ? null : readAnswer(raw.answer),
      serverVersion: optionalCount(raw.serverVersion),
      clientVersion: optionalCount(raw.clientVersion),
    };
  });
}

function readSynced(value: unknown): SyncedAnswer {
  const raw = record(value);
  return {
    questionId: text(raw.questionId),
    serverVersion: count(raw.serverVersion),
    clientVersion: optionalCount(raw.clientVersion),
    status: oneOf(raw.status, ['SYNCED', 'DUPLICATE'] as const),
    answerStatus:
      raw.answerStatus === null || raw.answerStatus === undefined
        ? null
        : oneOf(raw.answerStatus, PALETTE_STATUSES),
    savedAt: nullableText(raw.savedAt),
  };
}

function readFailed(value: unknown): FailedAnswer {
  const raw = record(value);
  return {
    questionId: text(raw.questionId),
    // A code from a newer backend is kept as is: the queue treats an unknown one as a refusal.
    code: text(raw.code),
    serverVersion: optionalCount(raw.serverVersion),
    clientVersion: optionalCount(raw.clientVersion),
    answer: readAnswer(raw.answer),
    hasServerAnswer: raw.answer !== undefined,
  };
}

export function parseSync(payload: unknown): SyncResult {
  return parseEnvelope(payload, 'exam answer sync', (data) => {
    const raw = record(data);
    return {
      synced: list(raw.synced ?? []).map(readSynced),
      failed: list(raw.failed ?? []).map(readFailed),
      remainingTimeSeconds: optionalCount(raw.remainingTimeSeconds),
      serverTime: nullableText(raw.serverTime),
    };
  });
}

export function parseResume(payload: unknown): ResumeResult {
  return parseEnvelope(payload, 'exam resume', (data) => {
    const raw = record(data);
    if (raw.resumeAllowed !== undefined && !bool(raw.resumeAllowed)) throw new ShapeError();
    return {
      attemptId: text(raw.attemptId),
      sessionId: text(raw.sessionId),
      sessionStatus: oneOf(raw.sessionStatus, [
        'STARTED',
        'CONTINUED',
        'RESUMED',
      ] as const satisfies readonly SessionStatus[]),
      resumeCount: count(raw.resumeCount),
      maxResumes: count(raw.maxResumes),
      resumesRemaining: optionalCount(raw.resumesRemaining),
      serverTime: text(raw.serverTime),
      expiresAt: text(raw.expiresAt),
      remainingTimeSeconds: count(raw.remainingTimeSeconds),
      lastSavedAt: nullableText(raw.lastSavedAt),
    };
  });
}

export function parseReview(payload: unknown): ReviewResult {
  return parseEnvelope(payload, 'exam review flag', (data) => {
    const raw = record(data);
    return {
      questionId: text(raw.questionId),
      markedForReview: bool(raw.markedForReview),
      status: oneOf(raw.status, PALETTE_STATUSES),
    };
  });
}

export function parseSubmit(payload: unknown): SubmitResult {
  return parseEnvelope(payload, 'exam submission', (data) => {
    const raw = record(data);
    const status = oneOf(raw.status, FINISHED_STATUSES);
    return {
      attemptId: text(raw.attemptId),
      submissionId: text(raw.submissionId),
      receiptNumber: text(raw.receiptNumber),
      submissionType: oneOf(raw.submissionType, SUBMISSION_TYPES),
      status,
      submittedAt: text(raw.submittedAt),
      autoSubmitted:
        raw.autoSubmitted === undefined ? status !== 'SUBMITTED' : bool(raw.autoSubmitted),
      answeredCount: count(raw.answeredCount),
      unansweredCount: count(raw.unansweredCount),
      markedForReviewCount: count(raw.markedForReviewCount),
    };
  });
}

export function parseSubmissionSummary(payload: unknown): SubmissionSummary {
  return parseEnvelope(payload, 'submission summary', (data) => {
    const raw = record(data);
    return {
      attemptId: text(raw.attemptId),
      status: oneOf(raw.status, ATTEMPT_STATUSES),
      totalQuestions: count(raw.totalQuestions),
      answered: count(raw.answered),
      unanswered: count(raw.unanswered),
      markedForReview: count(raw.markedForReview),
      answeredAndMarked: count(raw.answeredAndMarked),
      remainingTimeSeconds: count(raw.remainingTimeSeconds),
      serverTime: nullableText(raw.serverTime),
      canSubmit: bool(raw.canSubmit),
    };
  });
}

export function parseSubmissionReceipt(payload: unknown): SubmissionReceipt {
  return parseEnvelope(payload, 'submission receipt', (data) => {
    const raw = record(data);
    return {
      receiptNumber: text(raw.receiptNumber),
      submissionId: text(raw.submissionId),
      attemptId: text(raw.attemptId),
      submissionType: oneOf(raw.submissionType, SUBMISSION_TYPES),
      submittedAt: text(raw.submittedAt),
      status: oneOf(raw.status, FINISHED_STATUSES),
      studentName: nullableText(raw.studentName),
      examName: text(raw.examName),
      level: nullableText(raw.level),
      levelName: nullableText(raw.levelName),
      examCycle: nullableText(raw.examCycle),
      totalQuestions: count(raw.totalQuestions),
      answered: count(raw.answered),
      unanswered: count(raw.unanswered),
      markedForReview: count(raw.markedForReview),
      // Never marks: only whether the result is published yet.
      resultStatus:
        raw.resultStatus === undefined
          ? 'PENDING_REVIEW'
          : oneOf(raw.resultStatus, RESULT_STATUSES),
      generatedAt: nullableText(raw.generatedAt),
    };
  });
}

/** 0 for `maxViolations` or `flagAfter`: the attempt's rules have no such limit. */
function readStanding(raw: Record<string, unknown>): ProctoringStanding {
  return {
    policyEnabled: bool(raw.policyEnabled),
    maxViolations: count(raw.maxViolations),
    flagAfter: count(raw.flagAfter),
    action: oneOf(raw.action, PROCTORING_ACTIONS),
    violationCount: count(raw.violationCount),
  };
}

/** Absent from an older backend: not paused. */
function readPaused(value: unknown): PausedState | null {
  if (value === undefined || value === null) return null;
  const raw = record(value);
  return { since: text(raw.since), reason: nullableText(raw.reason) };
}

function readActions(value: unknown): RuleActionNotice[] {
  if (value === undefined || value === null) return [];
  return list(value).map((item) => {
    const raw = record(item);
    return { action: oneOf(raw.action, RULE_ACTIONS), message: text(raw.message) };
  });
}

/**
 * The proctor-event response: whether it was stored (or already was), the attempt's status if it
 * ended, and the server's violation count with the policy (absent from an older backend).
 */
export function parseProctorBatch(payload: unknown): ProctorBatchResult {
  return parseEnvelope(payload, 'proctor event batch', (data) => {
    const raw = record(data);
    return {
      results: list(raw.results).map((item) => {
        const result = record(item);
        return {
          eventId: text(result.eventId),
          status: oneOf(result.status, PROCTOR_BATCH_STATUSES),
          violation: bool(result.violation),
        };
      }),
      attemptStatus: oneOf(raw.attemptStatus, ATTEMPT_STATUSES),
      late: bool(raw.late),
      standing: readStanding(raw),
      actions: readActions(raw.actions),
      paused: raw.paused === undefined ? false : bool(raw.paused),
    };
  });
}

export function parseProctorRecorded(payload: unknown): ProctorEventResult {
  return parseEnvelope(payload, 'proctor event', (data) => {
    const raw = record(data);
    return {
      recorded: bool(raw.recorded),
      attemptStatus:
        raw.attemptStatus === undefined || raw.attemptStatus === null
          ? null
          : oneOf(raw.attemptStatus, ATTEMPT_STATUSES),
      duplicate: raw.duplicate === undefined ? false : bool(raw.duplicate),
      standing:
        raw.violationCount === undefined
          ? null
          : { ...readStanding(raw), violation: bool(raw.violation) },
      actions: readActions(raw.actions),
      paused: raw.paused === undefined ? false : bool(raw.paused),
    };
  });
}
