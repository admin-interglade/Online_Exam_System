import type { AppModule } from '../module.types.js';

import { studentDashboardController } from './student-dashboard.controller.js';

/** Public surface of the student-dashboard module: `/api/v1/student/dashboard`. */
export const studentDashboardModule: AppModule = {
  name: 'student-dashboard',
  prefix: '/student/dashboard',
  routes: studentDashboardController,
};

export {
  type Eligibility,
  evaluateExamEligibility,
  examWindow,
  qualificationFromOutcome,
  type QualificationStatus,
  type StartBlockedReason,
} from './dashboard.rules.js';
