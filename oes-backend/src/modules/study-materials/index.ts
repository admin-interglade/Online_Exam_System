import type { AppModule } from '../module.types.js';

import {
  adminStudyMaterialsController,
  studentStudyMaterialsController,
} from './study-materials.controller.js';

import './study-materials.tables.js';

/** Portal Admin management of the study material library: `/api/v1/admin/study-materials`. */
export const studyMaterialsAdminModule: AppModule = {
  name: 'study-materials-admin',
  prefix: '/admin/study-materials',
  routes: adminStudyMaterialsController,
};

/** The student's reading side: `/api/v1/student/study-materials`. */
export const studyMaterialsStudentModule: AppModule = {
  name: 'study-materials-student',
  prefix: '/student/study-materials',
  routes: studentStudyMaterialsController,
};

export { StudyMaterialsPermissions } from './study-materials.permissions.js';
export {
  type MaterialTaxonomy,
  materialTaxonomy,
  type VisibleMaterial,
  visibleMaterialsByIds,
  visibleMaterialsForStudent,
} from './study-materials.recommendations.js';
