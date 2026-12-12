import { type AttemptData, type RunnerQuestion, type RunnerSection } from '@/types/exam-runner';

/** Fixtures for the exam runner tests. Not used by the app. */

export const ATTEMPT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const SERVER_NOW = '2026-12-12T10:00:00.000Z';
export const EXPIRES_AT = '2026-12-12T10:45:00.000Z';

export function question(
  number: number,
  sectionId: string,
  overrides: Partial<RunnerQuestion> = {},
): RunnerQuestion {
  return {
    questionId: `q-${String(number)}`,
    sectionId,
    questionNumber: number,
    questionText: `What is question ${String(number)}?`,
    questionType: 'SINGLE_CHOICE',
    options: [
      { optionId: `q-${String(number)}-a`, label: 'A', text: `Option A${String(number)}` },
      { optionId: `q-${String(number)}-b`, label: 'B', text: `Option B${String(number)}` },
    ],
    answer: null,
    status: 'NOT_VISITED',
    markedForReview: false,
    accessible: true,
    serverVersion: 0,
    clientVersion: 0,
    ...overrides,
  };
}

export function section(order: number, count: number, accessible = true): RunnerSection {
  return {
    sectionId: `section-${String(order)}`,
    name: `Section ${String(order)}`,
    order,
    questionCount: count,
    answeredCount: 0,
    markedForReviewCount: 0,
    accessible,
  };
}

/** Two sections of two questions (the counts come from the data, not from the screen). */
export function attempt(overrides: Partial<AttemptData> = {}): AttemptData {
  const questions = [
    question(1, 'section-1'),
    question(2, 'section-1'),
    question(3, 'section-2'),
    question(4, 'section-2'),
  ];
  return {
    attemptId: ATTEMPT_ID,
    examId: 'exam-1',
    examName: 'Level 1 Junior 2027',
    level: 'LEVEL_1',
    studentName: 'Kavya Rao',
    status: 'IN_PROGRESS',
    startedAt: '2026-12-12T09:55:00.000Z',
    expiresAt: EXPIRES_AT,
    serverTime: SERVER_NOW,
    remainingTimeSeconds: 2700,
    navigationMode: 'FREE',
    currentSectionId: 'section-1',
    fullscreenRequired: false,
    warningThresholdsSeconds: [600, 300, 60],
    proctoringEnabled: false,
    totals: { questions: 4, answered: 0, markedForReview: 0, notVisited: 4 },
    resumeCount: 0,
    maxResumes: 5,
    sections: [section(1, 2), section(2, 2)],
    questions,
    submission: null,
    ...overrides,
  };
}

/** The server's JSON for an attempt (what the parsers read). */
export function attemptJson(data: AttemptData = attempt()) {
  return {
    data: {
      ...data,
      proctoring: { enabled: data.proctoringEnabled },
      proctoringEnabled: undefined,
    },
  };
}
