import { type ApiError, isApiError, normalizeApiError } from '@/services/api/api-error';
import {
  type AttemptData,
  type PaletteStatus,
  type RunnerAnswer,
  type RunnerAttemptStatus,
  type RunnerQuestion,
  type RunnerSection,
  type RunnerTotals,
  type SubmissionType,
} from '@/types/exam-runner';

/** Pure rules of the exam screen: the palette, counts, the server clock and error meanings. */

export const PALETTE_LABELS: Readonly<Record<PaletteStatus, string>> = {
  NOT_VISITED: 'Not visited',
  NOT_ANSWERED: 'Not answered',
  ANSWERED: 'Answered',
  MARKED_FOR_REVIEW: 'Marked for review',
  ANSWERED_MARKED_FOR_REVIEW: 'Answered and marked for review',
};

export const PALETTE_ORDER: readonly PaletteStatus[] = [
  'NOT_VISITED',
  'NOT_ANSWERED',
  'ANSWERED',
  'MARKED_FOR_REVIEW',
  'ANSWERED_MARKED_FOR_REVIEW',
];

export const isAnswered = (status: PaletteStatus) =>
  status === 'ANSWERED' || status === 'ANSWERED_MARKED_FOR_REVIEW';
export const isMarked = (status: PaletteStatus) =>
  status === 'MARKED_FOR_REVIEW' || status === 'ANSWERED_MARKED_FOR_REVIEW';

/** Totals and per-section counts, recomputed from the server-confirmed question statuses. */
export function deriveCounts(
  questions: readonly RunnerQuestion[],
  sections: readonly RunnerSection[],
): { totals: RunnerTotals; sections: RunnerSection[] } {
  const totals: RunnerTotals = {
    questions: questions.length,
    answered: 0,
    markedForReview: 0,
    notVisited: 0,
  };
  const perSection = new Map<string, { answered: number; marked: number }>();
  for (const question of questions) {
    const entry = perSection.get(question.sectionId) ?? { answered: 0, marked: 0 };
    if (isAnswered(question.status)) {
      totals.answered += 1;
      entry.answered += 1;
    }
    if (isMarked(question.status)) {
      totals.markedForReview += 1;
      entry.marked += 1;
    }
    if (question.status === 'NOT_VISITED') totals.notVisited += 1;
    perSection.set(question.sectionId, entry);
  }
  return {
    totals,
    sections: sections.map((section) => {
      const entry = perSection.get(section.sectionId);
      return entry
        ? { ...section, answeredCount: entry.answered, markedForReviewCount: entry.marked }
        : section;
    }),
  };
}

export function replaceQuestion(
  data: AttemptData,
  questionId: string,
  change: Partial<RunnerQuestion>,
): AttemptData {
  const questions = data.questions.map((question) =>
    question.questionId === questionId ? { ...question, ...change } : question,
  );
  const derived = deriveCounts(questions, data.sections);
  return { ...data, questions, totals: derived.totals, sections: derived.sections };
}

export function sameAnswer(a: RunnerAnswer | null, b: RunnerAnswer | null): boolean {
  if (a === null || b === null) return a === b;
  if ('optionId' in a && 'optionId' in b) return a.optionId === b.optionId;
  if ('text' in a && 'text' in b) return a.text === b.text;
  return false;
}

/** A numeric answer typed by the student, as the answer to save (empty clears it). */
export function numericAnswer(raw: string): RunnerAnswer | null {
  const trimmed = raw.trim();
  return trimmed === '' ? null : { text: trimmed };
}

export function questionSection(
  data: AttemptData,
  question: RunnerQuestion,
): RunnerSection | undefined {
  return data.sections.find((section) => section.sectionId === question.sectionId);
}

// --- the server clock -----------------------------------------------------------------------

/**
 * How far the server's clock is ahead of the browser's, from a server instant read in a request
 * sent at `sentAt` and answered at `receivedAt` (the server read its clock about in the middle).
 */
export function clockOffsetMs(serverTime: string, sentAt: number, receivedAt: number): number {
  const server = Date.parse(serverTime);
  if (Number.isNaN(server)) return 0;
  return server - (sentAt + receivedAt) / 2;
}

/** Whole seconds left until the server's deadline, never negative. */
export function remainingSeconds(deadlineMs: number, nowMs: number, offsetMs: number): number {
  return Math.max(0, Math.ceil((deadlineMs - (nowMs + offsetMs)) / 1000));
}

export function parseDeadline(expiresAt: string): number {
  const value = Date.parse(expiresAt);
  return Number.isNaN(value) ? 0 : value;
}

/** HH:MM:SS (minutes and seconds under an hour read as 00:MM:SS). */
export function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return [h, m, s].map((part) => String(part).padStart(2, '0')).join(':');
}

/**
 * The smallest threshold that has been reached, or null. Thresholds come from the server; the
 * screen warns once per threshold (when the returned value changes).
 */
export function reachedThreshold(remaining: number, thresholds: readonly number[]): number | null {
  const reached = thresholds.filter((threshold) => remaining <= threshold);
  return reached.length === 0 ? null : Math.min(...reached);
}

export function thresholdMessage(seconds: number): string {
  if (seconds >= 120 && seconds % 60 === 0) return `${String(seconds / 60)} minutes remaining`;
  if (seconds === 60) return '1 minute remaining';
  return `${String(seconds)} seconds remaining`;
}

// --- errors ----------------------------------------------------------------------------------

export type RunnerErrorKind =
  /** The attempt is over (submitted, expired or not active): show the submitted state. */
  | 'finished'
  /** The server refused this action for this question or section. */
  | 'denied'
  /** The answer was not valid; retrying the same value cannot work. */
  | 'invalid'
  /** The attempt or question does not exist for this student. */
  | 'missing'
  /** The session is gone. */
  | 'signedOut'
  /** A newer answer for the question already exists on the server. */
  | 'stale'
  /** The exam is open in another window that took the session over. */
  | 'sessionReplaced'
  /** The server will not let this window resume the attempt (limit, policy, other window). */
  | 'resumeBlocked'
  /** Network, timeout, rate limit or server trouble: safe to try again. */
  | 'transient';

export interface RunnerError {
  kind: RunnerErrorKind;
  code: string | undefined;
  message: string;
  /** The organization's support contact, when the server sent one with a resume refusal. */
  supportContact?: string;
}

export const RESUME_BLOCK_MESSAGES: Readonly<Record<string, string>> = {
  MAX_RESUMES_EXCEEDED:
    'The maximum number of times this exam can be resumed has been reached. You cannot continue it in this window. The exam clock keeps running.',
  RESUME_NOT_ALLOWED: 'This exam cannot be resumed after it was left. You cannot continue it here.',
  SESSION_ACTIVE_ELSEWHERE:
    'This exam is open in another window and resuming from another window is not allowed. Close the other window or tab first, then try again.',
  ACTIVE_EXAM_SESSION:
    'This exam is already open on another device signed in to your account. Only one device can take the exam at a time, so you cannot continue it here. Continue on the other device, or ask your invigilator for help.',
};

const FINISHED_CODES = new Set([
  'EXAM_TIME_EXPIRED',
  'EXAM_ALREADY_SUBMITTED',
  'ATTEMPT_NOT_ACTIVE',
]);

/** Maps an API failure to what the screen does. Backend messages are never shown verbatim. */
export function mapRunnerError(error: unknown): RunnerError {
  const api: ApiError = isApiError(error) ? error : normalizeApiError(error);
  const code = api.code;
  if (code !== undefined && FINISHED_CODES.has(code)) {
    return {
      kind: 'finished',
      code,
      message:
        code === 'EXAM_TIME_EXPIRED'
          ? 'The exam time has ended. Your answers were submitted.'
          : 'This exam has already been submitted.',
    };
  }
  if (code === 'ATTEMPT_PAUSED') {
    // Kept and sent again: the answer is saved once a reviewer lets the exam continue.
    return {
      kind: 'transient',
      code,
      message:
        'Your exam is paused. Your answer is kept and will be saved when the exam continues.',
    };
  }
  if (code === 'STALE_ANSWER_VERSION') {
    return {
      kind: 'stale',
      code,
      message: 'A newer answer already exists on the server. It was loaded again.',
    };
  }
  if (code === 'SESSION_REPLACED') {
    return {
      kind: 'sessionReplaced',
      code,
      message: 'This exam is open in another window. Continue there, or use this window instead.',
    };
  }
  if (code !== undefined && code in RESUME_BLOCK_MESSAGES) {
    const contact = api.fieldErrors.find((entry) => entry.field === 'supportContact')?.issue;
    return {
      kind: 'resumeBlocked',
      code,
      message: RESUME_BLOCK_MESSAGES[code] ?? '',
      ...(contact ? { supportContact: contact } : {}),
    };
  }
  if (code === 'SECTION_ACCESS_DENIED' || api.kind === 'forbidden') {
    return {
      kind: 'denied',
      code,
      message: 'You cannot open that section right now.',
    };
  }
  if (code === 'INVALID_ANSWER') {
    return { kind: 'invalid', code, message: 'That answer is not valid for this question.' };
  }
  if (code === 'ATTEMPT_NOT_FOUND' || code === 'QUESTION_NOT_FOUND' || api.kind === 'notFound') {
    return { kind: 'missing', code, message: 'This exam attempt could not be found.' };
  }
  if (api.kind === 'unauthorized') {
    return {
      kind: 'signedOut',
      code,
      message:
        'You were signed out. If you signed in on another device, it took over your exam. Sign in again to continue; your exam time is not paused.',
    };
  }
  if (api.kind === 'validation') {
    return { kind: 'invalid', code, message: 'That request was not accepted.' };
  }
  return {
    kind: 'transient',
    code,
    message: 'We could not reach the server. Your answer is kept and will be sent again.',
  };
}

/** Why a section cannot be opened, in words (the server decides; this explains). */
export function restrictedSectionMessage(targetOrder: number, currentOrder: number): string {
  return targetOrder < currentOrder
    ? 'This section is closed. In this exam you cannot return to a section after moving on.'
    : 'Sections open one after another. Finish the current section first.';
}

/** What a stale-write refusal carries: the server's current answer and versions, when sent. */
export interface StaleInfo {
  serverVersion: number | null;
  clientVersion: number | null;
  answer: RunnerAnswer | null;
  hasAnswer: boolean;
}

export function staleInfo(error: unknown): StaleInfo {
  const api: ApiError = isApiError(error) ? error : normalizeApiError(error);
  // The backend sends them as error details ({ field, issue } text); an error body field is
  // read too, so either shape of the contract works.
  const body: Record<string, unknown> = { ...api.errorBody };
  for (const detail of api.fieldErrors) {
    if (detail.field === 'answer') {
      try {
        body.answer = JSON.parse(detail.issue) as unknown;
      } catch {
        // A broken answer detail counts as "no answer sent": the screen reads the attempt again.
      }
    } else if (detail.field === 'serverVersion' || detail.field === 'clientVersion') {
      body[detail.field] = Number(detail.issue);
    }
  }
  const number = (value: unknown) =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
  const raw = body.answer;
  let answer: RunnerAnswer | null = null;
  if (typeof raw === 'object' && raw !== null) {
    const record = raw as Record<string, unknown>;
    if (typeof record.optionId === 'string') answer = { optionId: record.optionId };
    else if (typeof record.text === 'string') answer = { text: record.text };
  }
  return {
    serverVersion: number(body.serverVersion),
    clientVersion: number(body.clientVersion),
    answer,
    hasAnswer: 'answer' in body,
  };
}

/** The wait before retry number `failures` (1 = first retry): 1 s, 2 s, 4 s … up to 30 s. */
export function backoffDelayMs(failures: number, random: () => number = Math.random): number {
  const base = Math.min(30_000, 1_000 * 2 ** Math.max(0, failures - 1));
  // ±20 % jitter so many browsers coming back at once do not hit the server together.
  return Math.round(base * (0.8 + random() * 0.4));
}

/** True for a failure to reach the server at all (offline, DNS, timeout), not a server answer. */
export function isNetworkFailure(error: unknown): boolean {
  const api: ApiError = isApiError(error) ? error : normalizeApiError(error);
  return api.kind === 'network' || api.kind === 'timeout';
}

// --- how an attempt ended ---------------------------------------------------------------------

/** The submission type that goes with a final status (the status is what every call reports). */
export function submissionTypeOfStatus(status: Exclude<RunnerAttemptStatus, 'IN_PROGRESS'>) {
  const types = {
    SUBMITTED: 'MANUAL',
    AUTO_SUBMITTED: 'TIMEOUT',
    FORCED_SUBMITTED: 'PROCTOR_FORCED',
  } as const;
  return types[status];
}

/**
 * What the confirmation page says for each way an attempt can end. A forced submission never
 * mentions counts or details of the violations.
 */
export const SUBMISSION_MESSAGES: Readonly<Record<SubmissionType, string>> = {
  MANUAL: 'Your submission has been recorded successfully.',
  TIMEOUT: 'Your exam was automatically submitted because the exam time expired.',
  PROCTOR_FORCED:
    'Your exam was submitted automatically because the configured proctoring violation threshold was reached.',
};
