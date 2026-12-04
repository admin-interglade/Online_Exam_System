import type { AppModule } from '../module.types.js';

import { schoolReportExports, schoolResultsController } from './school-results.controller.js';

import './school-results.tables.js';

/**
 * School Results and Reports: `/api/v1/school-admin/results` (ADR 0014). Owns
 * `school_report_exports` and the background job that builds XLSX/PDF exports.
 */
export const schoolResultsModule: AppModule = {
  name: 'school-results',
  prefix: '/school-admin/results',
  routes: schoolResultsController,
  jobs: (deps) => [schoolReportExports(deps).job()],
};
