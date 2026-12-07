import type { AppModule } from '../module.types.js';

import { practiceAttemptsController, practiceInfoController } from './practice-tests.controller.js';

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

export { PracticeTestsRepository } from './practice-tests.repository.js';
export { effectiveDailyLimit, limitState } from './practice-tests.rules.js';
