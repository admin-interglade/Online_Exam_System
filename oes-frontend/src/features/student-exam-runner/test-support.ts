import {
  type AttemptData,
  type ProctorBatchResult,
  type ProctorEventInput,
  type ProctorEventResult,
  type ProctoringStanding,
  type RunnerQuestion,
  type RunnerSection,
} from '@/types/exam-runner';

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
    proctoringPolicy: null,
    paused: null,
    totals: { questions: 4, answered: 0, markedForReview: 0, notVisited: 4 },
    resumeCount: 0,
    maxResumes: 5,
    sections: [section(1, 2), section(2, 2)],
    questions,
    submission: null,
    ...overrides,
  };
}

/** A proctoring policy as the server captured it on the attempt. */
export function standing(overrides: Partial<ProctoringStanding> = {}): ProctoringStanding {
  return {
    policyEnabled: true,
    maxViolations: 5,
    flagAfter: 3,
    action: 'FORCE_SUBMIT',
    violationCount: 0,
    ...overrides,
  };
}

/** What the server answers to a recorded event (`violationCount` includes it). */
export function proctorResult(
  overrides: Partial<ProctorEventResult> = {},
  standingOverrides: Partial<ProctoringStanding> & { violation?: boolean } = {},
): ProctorEventResult {
  const { violation = true, ...rest } = standingOverrides;
  return {
    recorded: true,
    attemptStatus: null,
    duplicate: false,
    standing: { ...standing({ violationCount: 1, ...rest }), violation },
    actions: [],
    paused: false,
    ...overrides,
  };
}

/**
 * What the server answers to a batch: every event STORED (a violation when the page would count
 * it), with the standing after the batch.
 */
export function batchResult(
  events: readonly ProctorEventInput[],
  overrides: Partial<Omit<ProctorBatchResult, 'standing'>> = {},
  standingOverrides: Partial<ProctoringStanding> = {},
): ProctorBatchResult {
  const violations = new Set([
    'TAB_SWITCH',
    'FULLSCREEN_EXIT',
    'COPY_PASTE',
    'RIGHT_CLICK',
    'KEYBOARD_SHORTCUT',
    'CAMERA_DENIED',
    'CAMERA_LOST',
  ]);
  return {
    results: events.map((event) => ({
      eventId: event.eventId ?? '',
      status: 'STORED' as const,
      violation: violations.has(event.eventType),
    })),
    attemptStatus: 'IN_PROGRESS',
    actions: [],
    paused: false,
    late: false,
    standing: standing({ violationCount: 1, ...standingOverrides }),
    ...overrides,
  };
}

/** The server's JSON for an attempt (what the parsers read). */
export function attemptJson(data: AttemptData = attempt()) {
  return {
    data: {
      ...data,
      proctoring: { enabled: data.proctoringEnabled, ...data.proctoringPolicy },
      proctoringEnabled: undefined,
      proctoringPolicy: undefined,
    },
  };
}
