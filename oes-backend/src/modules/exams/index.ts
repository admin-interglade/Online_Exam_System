import type { AppModule } from '../module.types.js';

import { adminExamsController } from './admin-exams.controller.js';

/**
 * Exam configuration for Portal Admins (R20-R22): `/api/v1/admin/exams`. Scheduling, publishing
 * and questions come with their own tickets; the public website reads published schedules
 * through `ExamsService`.
 */
export const adminExamsModule: AppModule = {
  name: 'admin-exams',
  prefix: '/admin/exams',
  routes: adminExamsController,
};

export {
  type ConcurrentSessionEventType,
  DEVICE_FINGERPRINT_HEADER,
  deviceFingerprintOf,
  deviceFingerprintSchema,
  type DeviceOrigin,
  enforceSingleSessionOnSignIn,
  LIVE_SIGN_IN_MS,
  recordConcurrentSessionEvent,
  resolveConcurrentSessionPolicy,
  type SignInDecision,
} from './concurrent-exam-session.js';
export { activeExamAttemptDeadline } from './exam-session-policy.js';
export { type PublicScheduleFilter } from './exams.repository.js';
export { ExamsService, type PublicExamRef, type PublicExamSchedule } from './exams.service.js';
export {
  PUBLIC_EXAM_STATUSES,
  type PublicExamStatus,
  publicExamStatus,
} from './public-schedule.js';
