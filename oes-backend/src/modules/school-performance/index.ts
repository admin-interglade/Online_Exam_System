import type { AppModule } from '../module.types.js';

import {
  schoolPerformanceController,
  schoolPerformanceExports,
  sharedReportsController,
} from './school-performance.controller.js';

import './school-performance.tables.js';

/**
 * School Performance Comparison (ADR 0019): `/api/v1/organization-admin/school-performance`
 * (rankings, heatmap, comparison, school detail, exports, sharing). Owns
 * `school_performance_exports`, `school_performance_shares` and their export job.
 */
export const schoolPerformanceModule: AppModule = {
  name: 'school-performance',
  prefix: '/organization-admin/school-performance',
  routes: schoolPerformanceController,
  jobs: (deps) => [schoolPerformanceExports(deps).job()],
};

/** School Admins: reports shared with their own school. */
export const sharedPerformanceReportsModule: AppModule = {
  name: 'shared-performance-reports',
  prefix: '/school-admin/shared-performance-reports',
  routes: sharedReportsController,
};

export { SchoolPerformanceExportsService } from './school-performance-exports.service.js';
