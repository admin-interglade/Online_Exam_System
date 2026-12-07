/** Student practice flow (inside the signed-in app shell). */
export const PRACTICE_PATH = '/app/practice';
export const PRACTICE_ATTEMPT_PATTERN = '/app/practice/:attemptId';
export const PRACTICE_RUN_PATTERN = '/app/practice/:attemptId/run';
export const PRACTICE_RESULT_PATTERN = '/app/practice/:attemptId/result';

/** The same Practice Test page for visitors (public layout). */
export const PUBLIC_PRACTICE_PATH = '/practice-test';

const attempt = (id: string) => `${PRACTICE_PATH}/${encodeURIComponent(id)}`;

/** Instructions screen of a created attempt. */
export const practiceInstructionsPath = (id: string) => attempt(id);
export const practiceRunPath = (id: string) => `${attempt(id)}/run`;
export const practiceResultPath = (id: string) => `${attempt(id)}/result`;
