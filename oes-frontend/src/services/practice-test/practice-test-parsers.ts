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
  type AnswerResult,
  type BeginResult,
  type PracticeAttempt,
  type PracticeAttemptStart,
  type PracticeAttemptStatus,
  type PracticeBlockedReason,
  type PracticeInfo,
  type PracticeQuestion,
  type PracticeQuestionType,
  type PracticeResult,
  type PracticeReview,
  type ReviewItem,
  type ReviewOutcome,
  type SavedAnswer,
} from '@/types/practice-test';

/*
 * Strict readers for the practice-test responses. A missing count, status or id is a broken
 * response and becomes an ApiError, so a page shows its error state instead of guessing.
 */

const STATUSES: readonly PracticeAttemptStatus[] = [
  'CREATED',
  'IN_PROGRESS',
  'COMPLETED',
  'EXPIRED',
];
const QUESTION_TYPES: readonly PracticeQuestionType[] = ['SINGLE_CHOICE', 'TRUE_FALSE', 'NUMERIC'];
const BLOCKED_REASONS: readonly PracticeBlockedReason[] = [
  'SIGN_IN_REQUIRED',
  'NO_CATEGORY',
  'DAILY_LIMIT_REACHED',
  'NOT_ENOUGH_QUESTIONS',
  'STUDENT_ACCOUNT_REQUIRED',
];
const OUTCOMES: readonly ReviewOutcome[] = ['CORRECT', 'INCORRECT', 'SKIPPED'];

const optionalCount = (value: unknown) =>
  value === null || value === undefined ? null : count(value);

function optionalBool(value: unknown): boolean | null {
  return value === null || value === undefined ? null : bool(value);
}

function percentage(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new ShapeError();
  }
  return value;
}

/** A reason from a newer backend is kept as 'OTHER' (generic message) rather than failing. */
function blockedReason(value: unknown): PracticeBlockedReason | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new ShapeError();
  return BLOCKED_REASONS.find((reason) => reason === value) ?? 'OTHER';
}

export function parsePracticeInfo(payload: unknown): PracticeInfo {
  return parseEnvelope(payload, 'practice information', (data) => {
    const raw = record(data);
    return {
      testType: oneOf(raw.testType, ['PRACTICE'] as const),
      categoryId: nullableText(raw.categoryId),
      categoryName: nullableText(raw.categoryName),
      audience: oneOf(raw.audience, ['STUDENT', 'VISITOR'] as const),
      totalQuestions: count(raw.totalQuestions),
      durationSeconds: count(raw.durationSeconds),
      timePerQuestionSeconds: count(raw.timePerQuestionSeconds),
      proctoringEnabled: bool(raw.proctoringEnabled),
      canStart: bool(raw.canStart),
      startBlockedReason: blockedReason(raw.startBlockedReason),
      defaultDailyLimit: optionalCount(raw.defaultDailyLimit),
      dailyLimit: optionalCount(raw.dailyLimit),
      attemptsUsedToday: optionalCount(raw.attemptsUsedToday),
      remainingAttempts: optionalCount(raw.remainingAttempts),
      limitReached: optionalBool(raw.limitReached),
      resetAt: nullableText(raw.resetAt),
      timeZone: text(raw.timeZone),
      activeAttemptId: nullableText(raw.activeAttemptId),
    };
  });
}

export function parseAttemptStart(payload: unknown): PracticeAttemptStart {
  return parseEnvelope(payload, 'practice attempt', (data) => {
    const raw = record(data);
    return {
      attemptId: text(raw.attemptId),
      status: oneOf(raw.status, STATUSES),
      categoryId: nullableText(raw.categoryId),
      totalQuestions: count(raw.totalQuestions),
      durationSeconds: count(raw.durationSeconds),
      timePerQuestionSeconds: count(raw.timePerQuestionSeconds),
      proctoringEnabled: bool(raw.proctoringEnabled),
      dailyLimit: optionalCount(raw.dailyLimit),
      attemptsUsedToday: optionalCount(raw.attemptsUsedToday),
      remainingAttempts: optionalCount(raw.remainingAttempts),
      resumed: bool(raw.resumed),
    };
  });
}

function parseQuestion(value: unknown): PracticeQuestion {
  const raw = record(value);
  const type = oneOf(raw.type, QUESTION_TYPES);
  const options = list(raw.options).map((item) => {
    const option = record(item);
    return { optionId: text(option.optionId), text: text(option.text) };
  });
  // A choice question without choices cannot be answered: treat it as a broken response.
  if (type !== 'NUMERIC' && options.length < 2) throw new ShapeError();
  return {
    questionId: text(raw.questionId),
    order: count(raw.order),
    type,
    text: text(raw.text),
    options,
  };
}

function parseSavedAnswer(value: unknown): SavedAnswer {
  const raw = record(value);
  return {
    questionId: text(raw.questionId),
    action: oneOf(raw.action, ['ANSWER', 'SKIP'] as const),
    selectedOptionId: nullableText(raw.selectedOptionId),
    answerText: nullableText(raw.answerText),
  };
}

export function parseAttempt(payload: unknown): PracticeAttempt {
  return parseEnvelope(payload, 'practice attempt', (data) => {
    const raw = record(data);
    const questions =
      raw.questions === null || raw.questions === undefined
        ? null
        : list(raw.questions).map(parseQuestion);
    const totalQuestions = count(raw.totalQuestions);
    const currentQuestionIndex = count(raw.currentQuestionIndex);
    if (questions && questions.length !== totalQuestions) throw new ShapeError();
    return {
      attemptId: text(raw.attemptId),
      status: oneOf(raw.status, STATUSES),
      categoryId: nullableText(raw.categoryId),
      totalQuestions,
      durationSeconds: count(raw.durationSeconds),
      timePerQuestionSeconds: count(raw.timePerQuestionSeconds),
      currentQuestionIndex,
      remainingSeconds: count(raw.remainingSeconds),
      beganAt: nullableText(raw.beganAt),
      answers: list(raw.answers ?? []).map(parseSavedAnswer),
      questions,
    };
  });
}

export function parseBegin(payload: unknown): BeginResult {
  return parseEnvelope(payload, 'practice begin', (data) => {
    const raw = record(data);
    return {
      attemptId: text(raw.attemptId),
      status: oneOf(raw.status, STATUSES),
      currentQuestionIndex: count(raw.currentQuestionIndex),
      remainingSeconds: count(raw.remainingSeconds),
    };
  });
}

export function parseAnswerResult(payload: unknown): AnswerResult {
  return parseEnvelope(payload, 'practice answer', (data) => {
    const raw = record(data);
    return {
      nextQuestionIndex: count(raw.nextQuestionIndex),
      remainingSeconds: count(raw.remainingSeconds),
      finished: bool(raw.finished),
    };
  });
}

/** The submit response only has to confirm the attempt is finished. */
export function parseSubmit(payload: unknown): { attemptId: string; resultAvailable: boolean } {
  return parseEnvelope(payload, 'practice submit', (data) => {
    const raw = record(data);
    oneOf(raw.status, ['COMPLETED'] as const);
    return { attemptId: text(raw.attemptId), resultAvailable: bool(raw.resultAvailable) };
  });
}

export function parseResult(payload: unknown): PracticeResult {
  return parseEnvelope(payload, 'practice result', (data) => {
    const raw = record(data);
    return {
      attemptId: text(raw.attemptId),
      totalQuestions: count(raw.totalQuestions),
      answeredCount: count(raw.answeredCount),
      skippedCount: count(raw.skippedCount),
      unansweredCount: count(raw.unansweredCount),
      correctCount: count(raw.correctCount),
      incorrectCount: count(raw.incorrectCount),
      scorePercentage: percentage(raw.scorePercentage),
      timeTakenSeconds: count(raw.timeTakenSeconds),
      completedAt: text(raw.completedAt),
      autoSubmitted: bool(raw.autoSubmitted),
    };
  });
}

function parseReviewItem(value: unknown): ReviewItem {
  const raw = record(value);
  return {
    order: count(raw.order),
    questionId: text(raw.questionId),
    type: oneOf(raw.type, QUESTION_TYPES),
    text: text(raw.text),
    options: list(raw.options).map((item) => {
      const option = record(item);
      return {
        optionId: text(option.optionId),
        text: text(option.text),
        isCorrect: bool(option.isCorrect),
      };
    }),
    selectedOptionId: nullableText(raw.selectedOptionId),
    answerText: nullableText(raw.answerText),
    correctAnswer: nullableText(raw.correctAnswer),
    outcome: oneOf(raw.outcome, OUTCOMES),
    explanation: nullableText(raw.explanation),
  };
}

export function parseReview(payload: unknown): PracticeReview {
  return parseEnvelope(payload, 'practice review', (data) => {
    const raw = record(data);
    return { attemptId: text(raw.attemptId), items: list(raw.items).map(parseReviewItem) };
  });
}
