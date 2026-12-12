/**
 * Practice tests (student dashboard → Practice Test → exam runner → result and review). Contract:
 * docs/api-contracts/practice-test.md. Nothing here carries an answer key: correct answers
 * arrive only in the review of a COMPLETED attempt.
 */

export type PracticeAudience = 'STUDENT' | 'VISITOR';

export type PracticeBlockedReason =
  | 'SIGN_IN_REQUIRED'
  | 'NO_CATEGORY'
  /** The account is not active yet, e.g. the registration fee is unpaid. */
  | 'ACCOUNT_NOT_ACTIVE'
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
  /** A visitor's secret for this attempt, shown once; null for a signed-in student. */
  accessToken: string | null;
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
  /**
   * Seconds left on the current question by the server's clock, so a reload resumes the
   * question's countdown instead of restarting it. Null when questions are untimed.
   */
  questionRemainingSeconds: number | null;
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

/** One section's share of a scorecard. Practice has no sections, so the list is empty today. */
export interface SectionPerformance {
  sectionId: string;
  sectionName: string;
  totalQuestions: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  totalMarks: number;
  score: number;
  percentage: number;
}

/**
 * `GET /attempts/:id/result`. The backend's finalized numbers; the browser never computes a score.
 * `correctCount + incorrectCount + unansweredCount = totalQuestions`: `incorrectCount` is answered
 * but wrong, `unansweredCount` is every question not answered (of which `skippedCount` were
 * skipped on purpose).
 */
export interface PracticeResult {
  attemptId: string;
  categoryName: string | null;
  totalQuestions: number;
  /** Questions answered: the "attempted" count. */
  answeredCount: number;
  skippedCount: number;
  unansweredCount: number;
  correctCount: number;
  incorrectCount: number;
  score: number;
  totalMarks: number;
  scorePercentage: number;
  timeTakenSeconds: number;
  /** The permitted duration. */
  durationSeconds: number;
  completedAt: string;
  submittedAt: string;
  autoSubmitted: boolean;
  sectionPerformance: SectionPerformance[];
}

export type ReviewOutcome = 'CORRECT' | 'INCORRECT' | 'SKIPPED';

export interface ReviewOption {
  optionId: string;
  text: string;
  isCorrect: boolean;
}

/** A related learning resource. `url` is untrusted text until `safeHttpsUrl` accepts it. */
export interface StudyMaterial {
  id: string;
  title: string;
  description: string | null;
  materialType: string;
  url: string;
}

export interface ReviewItem {
  order: number;
  /** Position in the test (same as `order`). */
  questionNumber: number;
  questionId: string;
  type: PracticeQuestionType;
  text: string;
  options: ReviewOption[];
  selectedOptionId: string | null;
  /** What the student typed, for NUMERIC questions. */
  answerText: string | null;
  /** The correct answer as text (NUMERIC), or null when the options show it. */
  correctAnswer: string | null;
  /** `SKIPPED` means the question was not answered. */
  outcome: ReviewOutcome;
  isAnswered: boolean;
  /** Null when the question was not answered. */
  isCorrect: boolean | null;
  marksAwarded: number;
  maxMarks: number;
  /** The chosen option's text, or the typed answer; null when not answered. */
  selectedAnswer: string | null;
  correctOptionId: string | null;
  explanation: string | null;
  studyMaterials: StudyMaterial[];
}

/** `GET /attempts/:id/review`: every question, in the order of the attempt (no paging). */
export interface PracticeReview {
  attemptId: string;
  categoryName: string | null;
  submittedAt: string;
  totalQuestions: number;
  score: number;
  totalMarks: number;
  scorePercentage: number;
  items: ReviewItem[];
  /** Materials related to the attempt's category; possibly empty. */
  studyMaterials: StudyMaterial[];
}
