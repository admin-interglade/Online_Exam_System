import type { AppModule } from '../module.types.js';

import { type ExamAccessFactory, reattemptStudentController } from './reattempt.controller.js';
import { reattemptAdminController } from './reattempt-admin.controller.js';

/**
 * Level 1 re-attempt eligibility, one-click re-registration and fresh questions
 * (docs/reattempt-api.md). Two route groups: administrators' rules and approvals, and the
 * student's own eligibility, registration and history.
 */
export const reattemptAdminModule: AppModule = {
  name: 'reattempt-admin',
  prefix: '/admin/exams/level-1',
  routes: reattemptAdminController,
};

/**
 * The student routes. `examAccess` is the exam-attempts eligibility check, supplied by the module
 * registry (this module never imports exam-attempts, which imports this one for question
 * selection).
 */
export function reattemptStudentModule(examAccess?: ExamAccessFactory): AppModule {
  return {
    name: 'reattempt-student',
    prefix: '/student/exams/level-1',
    routes: reattemptStudentController(examAccess),
  };
}

export type { ExamAccessCheck, ExamAccessFactory } from './reattempt.controller.js';
export { ReattemptEligibility } from './reattempt.eligibility.js';
export { loadSelectionContext, recordQuestionExposures } from './reattempt.exposure.js';
export {
  exclusionActive,
  fillShortfall,
  planFixedPaper,
  type ReuseCandidate,
  type ReusePlan,
  type SeenQuestions,
  type SelectionContext,
  type SelectionPolicy,
  type SelectionRecord,
  selectionRecord,
} from './reattempt.selection.js';
