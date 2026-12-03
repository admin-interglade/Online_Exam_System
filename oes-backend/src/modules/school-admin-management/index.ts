import type { AppModule } from '../module.types.js';

import { schoolAdminManagementController } from './school-admin-management.controller.js';

/**
 * School Admin account management for Portal Admins (ADR 0009): `/api/v1/school-admins/*`.
 * Accounts belong to the auth module; this module is only the HTTP layer.
 */
export const schoolAdminManagementModule: AppModule = {
  name: 'school-admin-management',
  prefix: '/school-admins',
  routes: schoolAdminManagementController,
};
