import type { AppModule } from '../module.types.js';

import { examAttemptsController } from './exam-attempts.controller.js';

/**
 * Exam start eligibility (ADR 0022): `/api/v1/student/exams/:examId/eligibility`, `/consent` and
 * `/start`. This module owns `exam_consents` and creates `exam_attempts` rows; the exam runner
 * that answers and submits them is a separate piece.
 */
export const examAttemptsModule: AppModule = {
  name: 'exam-attempts',
  prefix: '/student/exams',
  routes: examAttemptsController,
};

export { examAttemptsService } from './exam-attempts.controller.js';
export {
  CHECK_KEYS,
  type Checks,
  EXAM_CONSENT_VERSION,
  isEligible,
} from './exam-attempts.rules.js';
