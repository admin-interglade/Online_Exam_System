import type { AppModule } from '../module.types.js';

import {
  practiceAttemptsController,
  practiceInfoController,
  studentResultsController,
} from './practice-tests.controller.js';

/** Practice test configuration: `/api/v1/practice` (public, with a student's allowance). */
export const practiceInfoModule: AppModule = {
  name: 'practice-info',
  prefix: '/practice',
  routes: practiceInfoController,
};

/** Practice attempts: `/api/v1/attempts` (students). Owns `practice_attempt_questions`. */
export const practiceAttemptsModule: AppModule = {
  name: 'practice-attempts',
  prefix: '/attempts',
  routes: practiceAttemptsController,
};

/** A student's previous practice results: `/api/v1/student/results`. */
export const studentResultsModule: AppModule = {
  name: 'student-results',
  prefix: '/student/results',
  routes: studentResultsController,
};

export {
  countPracticePool,
  type PracticePoolCounts,
  practiceSecondsPerQuestion,
} from './practice-tests.pool.js';
export type { PracticePoolFilter } from './practice-tests.repository.js';
export { PracticeTestsRepository } from './practice-tests.repository.js';
export { effectiveDailyLimit, limitState } from './practice-tests.rules.js';
export { isNumericCorrect, isNumericKey, parseNumeric } from './practice-tests.rules.js';
export {
  type ImprovementPracticeStart,
  type PracticeTestsDeps,
  PracticeTestsService,
} from './practice-tests.service.js';
