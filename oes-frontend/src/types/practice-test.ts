/**
 * Practice tests (student dashboard → Practice Test → exam runner → result and review). Contract:
 * docs/api-contracts/practice-test.md. Nothing here carries an answer key: correct answers
 * arrive only in the review of a COMPLETED attempt.
 */

export type PracticeAudience = 'STUDENT' | 'VISITOR';

export type PracticeBlockedReason =
  | 'SIGN_IN_REQUIRED'
  | 'NO_CATEGORY'
  | 'DAILY_LIMIT_REACHED'
  | 'NOT_ENOUGH_QUESTIONS'
  /** Signed in with a non-student account (audience VISITOR, no limit fields). */
  | 'STUDENT_ACCOUNT_REQUIRED'
  /** A reason this version does not know: shown with a generic message. */
  | 'OTHER';

/** `GET /practice`. Limit fields are null for visitors. */
export interface PracticeInfo {
  testType: 'PRACTICE';
  categoryId: string | null;
  categoryName: string | null;
  audience: PracticeAudience;
  totalQuestions: number;
  durationSeconds: number;
  timePerQuestionSeconds: number;
  proctoringEnabled: boolean;
  canStart: boolean;
  startBlockedReason: PracticeBlockedReason | null;
  defaultDailyLimit: number | null;
  dailyLimit: number | null;
  attemptsUsedToday: number | null;
  remainingAttempts: number | null;
  limitReached: boolean | null;
  /** ISO date-time with the organization's UTC offset. */
  resetAt: string | null;
  timeZone: string;
  activeAttemptId: string | null;
}

export type PracticeQuestionType = 'SINGLE_CHOICE' | 'TRUE_FALSE' | 'NUMERIC';

export interface PracticeOption {
  optionId: string;
  text: string;
}

/** A question as shown during the test: no key, no explanation. NUMERIC has no options. */
export interface PracticeQuestion {
  questionId: string;
  /** 1-based position in the paper. */
  order: number;
  type: PracticeQuestionType;
  text: string;
  options: PracticeOption[];
}

export type PracticeAttemptStatus = 'CREATED' | 'IN_PROGRESS' | 'COMPLETED' | 'EXPIRED';

/** `POST /attempts`. The questions in that response are deliberately not used. */
export interface PracticeAttemptStart {
  attemptId: string;
  status: PracticeAttemptStatus;
  categoryId: string | null;
  totalQuestions: number;
  durationSeconds: number;
  timePerQuestionSeconds: number;
  proctoringEnabled: boolean;
  dailyLimit: number | null;
  attemptsUsedToday: number | null;
  remainingAttempts: number | null;
  resumed: boolean;
}

export interface SavedAnswer {
  questionId: string;
  action: 'ANSWER' | 'SKIP';
  selectedOptionId: string | null;
  answerText: string | null;
}

/** `GET /attempts/:id`. `questions` is null once the attempt is finished. */
export interface PracticeAttempt {
  attemptId: string;
  status: PracticeAttemptStatus;
  categoryId: string | null;
  totalQuestions: number;
  durationSeconds: number;
  timePerQuestionSeconds: number;
  /** 0-based index of the question to answer next. */
  currentQuestionIndex: number;
  remainingSeconds: number;
  beganAt: string | null;
  answers: SavedAnswer[];
  questions: PracticeQuestion[] | null;
}

export interface BeginResult {
  attemptId: string;
  status: PracticeAttemptStatus;
  currentQuestionIndex: number;
  remainingSeconds: number;
}

export type AnswerInput =
  | { questionId: string; action: 'SKIP' }
  | { questionId: string; action: 'ANSWER'; selectedOptionId: string }
  | { questionId: string; action: 'ANSWER'; answerText: string };

export interface AnswerResult {
  nextQuestionIndex: number;
  remainingSeconds: number;
  finished: boolean;
}

export interface PracticeResult {
  attemptId: string;
  totalQuestions: number;
  answeredCount: number;
  skippedCount: number;
  unansweredCount: number;
  correctCount: number;
  incorrectCount: number;
  scorePercentage: number;
  timeTakenSeconds: number;
  completedAt: string;
  autoSubmitted: boolean;
}

export type ReviewOutcome = 'CORRECT' | 'INCORRECT' | 'SKIPPED';

export interface ReviewOption {
  optionId: string;
  text: string;
  isCorrect: boolean;
}

export interface ReviewItem {
  order: number;
  questionId: string;
  type: PracticeQuestionType;
  text: string;
  options: ReviewOption[];
  selectedOptionId: string | null;
  /** What the student typed, for NUMERIC questions. */
  answerText: string | null;
  /** The correct answer as text (NUMERIC), or null when the options show it. */
  correctAnswer: string | null;
  outcome: ReviewOutcome;
  explanation: string | null;
}

export interface PracticeReview {
  attemptId: string;
  items: ReviewItem[];
}
