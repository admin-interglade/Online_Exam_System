import type { AppModule } from '../module.types.js';

import { schoolManagementController } from './school-management.controller.js';

/**
 * Portal Admin school management and School Admin onboarding (ADR 0008): `/api/v1/schools/*`.
 * It owns no tables: it combines the schools module (schools, logos) with the auth module
 * (School Admin accounts and invitations).
 */
export const schoolManagementModule: AppModule = {
  name: 'school-management',
  prefix: '/schools',
  routes: schoolManagementController,
};
