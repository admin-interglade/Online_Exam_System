import type { AppModule } from '../module.types.js';

import { adminUserManagementController } from './admin-user-management.controller.js';

/**
 * Portal Admin and Organization Admin account management for Organization Admins (ADR 0017):
 * `/api/v1/admin-users/*`. Accounts belong to the auth module; this module is only HTTP.
 */
export const adminUserManagementModule: AppModule = {
  name: 'admin-user-management',
  prefix: '/admin-users',
  routes: adminUserManagementController,
};
