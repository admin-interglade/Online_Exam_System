import type { AppModule } from '../module.types.js';

import {
  levelEligibilityAdminController,
  levelEligibilityService,
} from './level-eligibility.controller.js';

/** How often the sweep (missing eligibilities, withdrawn qualifications) runs. */
const SWEEP_INTERVAL_MS = 5 * 60_000;

/**
 * Next-level eligibility (docs/level-eligibility-api.md): the admin side of
 * `/api/v1/admin/exams/:examId/eligibility`. A background sweep creates the eligibilities that are
 * still missing; results publication, scheduling an exam and re-evaluation call the same service
 * directly. The student's invitation (`GET /student/exams/level-2`) lives next to the other
 * student exam routes in `exam-attempts`.
 */
export const levelEligibilityModule: AppModule = {
  name: 'level-eligibility',
  prefix: '/admin/exams',
  routes: levelEligibilityAdminController,
  jobs: (deps) => {
    const service = levelEligibilityService(deps);
    let nextSweepAt = 0;
    return [
      {
        name: 'level-eligibility-sweep',
        runOnce: async () => {
          if (Date.now() < nextSweepAt) return false;
          nextSweepAt = Date.now() + SWEEP_INTERVAL_MS;
          const result = await service.processPendingQualifications();
          return result.processed >= 200;
        },
      },
    ];
  },
};

export { qualifiedLevelIds } from './level-eligibility.qualification.js';
export {
  derivedStatus,
  grantsAccess,
  INVITATION_MESSAGES,
  type InvitationReason,
  type TargetExamState,
  targetExamState,
} from './level-eligibility.rules.js';
export {
  type LevelEligibilityDeps,
  LevelEligibilityService,
  markEligibilityUsed,
} from './level-eligibility.service.js';
export type { EligibilityStatus } from './level-eligibility.tables.js';
