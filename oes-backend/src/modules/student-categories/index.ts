import type { AppModule } from '../module.types.js';

import { studentCategoryManagementController } from './student-category-management.controller.js';

/**
 * Portal Admin category configuration: `/api/v1/admin/student-categories` (list, view, create,
 * edit, activate, deactivate; never delete). The public site lists categories through
 * `StudentCategoriesService.listPublic`.
 */
export const studentCategoriesAdminModule: AppModule = {
  name: 'student-categories-admin',
  prefix: '/admin/student-categories',
  routes: studentCategoryManagementController,
};

export {
  type CategoryResolution,
  type CategoryReviewReason,
  describeCategory,
  pickCategory,
  type PublicCategory,
  StudentCategoriesService,
} from './student-categories.service.js';
