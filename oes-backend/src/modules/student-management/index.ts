import type { AppModule } from '../module.types.js';

import { ownChangeRequestsController } from './own-change-requests.controller.js';
import { studentManagementController } from './student-management.controller.js';

/**
 * Central student management for Portal Admins (ADR 0010): `/api/v1/admin/students/*`. Owns
 * `student_profile_changes`, `profile_change_requests` and `student_merges`.
 */
export const studentManagementModule: AppModule = {
  name: 'student-management',
  prefix: '/admin/students',
  routes: studentManagementController,
};

/** Students' own correction requests: `/api/v1/student/profile-change-requests`. */
export const ownChangeRequestsModule: AppModule = {
  name: 'student-profile-change-requests',
  prefix: '/student/profile-change-requests',
  routes: ownChangeRequestsController,
};
