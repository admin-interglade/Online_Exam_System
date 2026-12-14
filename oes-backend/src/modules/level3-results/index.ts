import type { AppModule } from '../module.types.js';

import {
  certificateVerificationController,
  level3ResultsAdminController,
  level3ResultsPublicController,
  level3ResultsStudentController,
} from './level3-results.controller.js';

/**
 * Level 3 attendance, results, ranking, publication and certificates
 * (docs/level3-results-api.md). Registered next to the Level 3 modules, before the generic
 * `/admin/exams` and `/student/exams` routes, so the fixed `level-3` segment never reads as an id.
 */
export const level3ResultsAdminModule: AppModule = {
  name: 'level3-results-admin',
  prefix: '/admin/exams/level-3',
  routes: level3ResultsAdminController,
};

export const level3ResultsStudentModule: AppModule = {
  name: 'level3-results-student',
  prefix: '/student/exams/level-3',
  routes: level3ResultsStudentController,
};

export const level3ResultsPublicModule: AppModule = {
  name: 'level3-results-public',
  prefix: '/public/exams/level-3',
  routes: level3ResultsPublicController,
};

export const certificateVerificationModule: AppModule = {
  name: 'certificate-verification',
  prefix: '/certificates',
  routes: certificateVerificationController,
};
