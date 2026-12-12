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
  type SectionPerformance,
  type StudyMaterial,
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
  'ACCOUNT_NOT_ACTIVE',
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

/** Marks are non-negative numbers, possibly with decimals. */
function marks(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new ShapeError();
  return value;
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
      accessToken: nullableText(raw.accessToken),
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
      // Null (untimed, or an older backend that does not send it): the runner uses the full time.
      questionRemainingSeconds:
        typeof raw.questionRemainingSeconds === 'number' &&
        Number.isFinite(raw.questionRemainingSeconds)
          ? Math.max(0, Math.floor(raw.questionRemainingSeconds))
          : null,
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

function parseSection(value: unknown): SectionPerformance {
  const raw = record(value);
  return {
    sectionId: text(raw.sectionId),
    sectionName: text(raw.sectionName),
    totalQuestions: count(raw.totalQuestions),
    correctCount: count(raw.correctCount),
    incorrectCount: count(raw.incorrectCount),
    unansweredCount: count(raw.unansweredCount),
    totalMarks: marks(raw.totalMarks),
    score: marks(raw.score),
    percentage: percentage(raw.percentage),
  };
}

export function parseResult(payload: unknown): PracticeResult {
  return parseEnvelope(payload, 'practice result', (data) => {
    const raw = record(data);
    return {
      attemptId: text(raw.attemptId),
      categoryName: nullableText(raw.categoryName),
      totalQuestions: count(raw.totalQuestions),
      answeredCount: count(raw.answeredCount),
      skippedCount: count(raw.skippedCount),
      unansweredCount: count(raw.unansweredCount),
      correctCount: count(raw.correctCount),
      incorrectCount: count(raw.incorrectCount),
      score: marks(raw.score),
      totalMarks: marks(raw.totalMarks),
      scorePercentage: percentage(raw.scorePercentage),
      timeTakenSeconds: count(raw.timeTakenSeconds),
      durationSeconds: count(raw.durationSeconds),
      completedAt: text(raw.completedAt),
      submittedAt: text(raw.submittedAt),
      autoSubmitted: bool(raw.autoSubmitted),
      // Absent or empty when sections are not supported (practice): nothing to show.
      sectionPerformance: list(raw.sectionPerformance ?? []).map(parseSection),
    };
  });
}

/**
 * Study materials never decide whether a page loads: a missing list is empty and a malformed
 * entry is dropped. Whether a link may be opened is decided later, by `safeHttpsUrl`.
 */
export function parseMaterials(value: unknown): StudyMaterial[] {
  if (!Array.isArray(value)) return [];
  const materials: StudyMaterial[] = [];
  for (const entry of value as unknown[]) {
    try {
      const raw = record(entry);
      materials.push({
        id: text(raw.id),
        title: text(raw.title),
        description: nullableText(raw.description),
        materialType: typeof raw.materialType === 'string' ? raw.materialType : 'LINK',
        url: text(raw.url),
      });
    } catch {
      // Skip the broken entry; the rest of the review is unaffected.
    }
  }
  return materials;
}

function parseReviewItem(value: unknown): ReviewItem {
  const raw = record(value);
  const order = count(raw.order);
  return {
    order,
    questionNumber: count(raw.questionNumber),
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
    isAnswered: bool(raw.isAnswered),
    isCorrect: optionalBool(raw.isCorrect),
    marksAwarded: marks(raw.marksAwarded),
    maxMarks: marks(raw.maxMarks),
    selectedAnswer: nullableText(raw.selectedAnswer),
    correctOptionId: nullableText(raw.correctOptionId),
    // The explanation is optional: a question without one still reviews fine.
    explanation: nullableText(raw.explanation),
    studyMaterials: parseMaterials(raw.studyMaterials),
  };
}

export function parseReview(payload: unknown): PracticeReview {
  return parseEnvelope(payload, 'practice review', (data) => {
    const raw = record(data);
    return {
      attemptId: text(raw.attemptId),
      categoryName: nullableText(raw.categoryName),
      submittedAt: text(raw.submittedAt),
      totalQuestions: count(raw.totalQuestions),
      score: marks(raw.score),
      totalMarks: marks(raw.totalMarks),
      scorePercentage: percentage(raw.scorePercentage),
      items: list(raw.items).map(parseReviewItem),
      studyMaterials: parseMaterials(raw.studyMaterials),
    };
  });
}
