/** Student practice flow (inside the signed-in app shell). */
export const PRACTICE_PATH = '/app/practice';
export const PRACTICE_ATTEMPT_PATTERN = '/app/practice/:attemptId';
export const PRACTICE_RUN_PATTERN = '/app/practice/:attemptId/run';
export const PRACTICE_RESULT_PATTERN = '/app/practice/:attemptId/result';
export const PRACTICE_REVIEW_PATTERN = '/app/practice/:attemptId/review';

/**
 * The same Practice Test page and runner for visitors (public layout). A visitor needs no
 * account: the attempt's secret, not a session, proves ownership.
 */
export const PUBLIC_PRACTICE_PATH = '/practice-test';
export const PUBLIC_PRACTICE_ATTEMPT_PATTERN = '/practice-test/:attemptId';
export const PUBLIC_PRACTICE_RUN_PATTERN = '/practice-test/:attemptId/run';
export const PUBLIC_PRACTICE_RESULT_PATTERN = '/practice-test/:attemptId/result';
export const PUBLIC_PRACTICE_REVIEW_PATTERN = '/practice-test/:attemptId/review';

const attempt = (id: string) => `${PRACTICE_PATH}/${encodeURIComponent(id)}`;

/** Instructions screen of a created attempt. */
export const practiceInstructionsPath = (id: string) => attempt(id);
export const practiceRunPath = (id: string) => `${attempt(id)}/run`;
export const practiceResultPath = (id: string) => `${attempt(id)}/result`;
export const practiceReviewPath = (id: string) => `${attempt(id)}/review`;

/** Where the practice screens link to, for the signed-in app or the public site. */
export interface PracticePaths {
  readonly isPublic: boolean;
  readonly home: string;
  readonly instructions: (id: string) => string;
  readonly run: (id: string) => string;
  readonly result: (id: string) => string;
  readonly review: (id: string) => string;
}

const publicAttempt = (id: string) => `${PUBLIC_PRACTICE_PATH}/${encodeURIComponent(id)}`;

export const APP_PRACTICE_PATHS: PracticePaths = {
  isPublic: false,
  home: PRACTICE_PATH,
  instructions: practiceInstructionsPath,
  run: practiceRunPath,
  result: practiceResultPath,
  review: practiceReviewPath,
};

export const PUBLIC_PRACTICE_PATHS: PracticePaths = {
  isPublic: true,
  home: PUBLIC_PRACTICE_PATH,
  instructions: publicAttempt,
  run: (id) => `${publicAttempt(id)}/run`,
  result: (id) => `${publicAttempt(id)}/result`,
  review: (id) => `${publicAttempt(id)}/review`,
};

/** True for the public-site practice URLs (`/practice-test…`). */
export const isPublicPracticePath = (pathname: string): boolean =>
  pathname === PUBLIC_PRACTICE_PATH || pathname.startsWith(`${PUBLIC_PRACTICE_PATH}/`);
