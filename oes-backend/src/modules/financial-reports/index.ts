import type { AppModule } from '../module.types.js';

import {
  financialReportExports,
  financialReportsController,
} from './financial-reports.controller.js';

import './financial-reports.tables.js';

/**
 * Financial reports: `/api/v1/organization-admin/financial-reports` (ADR 0018). Transaction and
 * school-wise payment reports with previews and XLSX/CSV/PDF exports built by a background job.
 * Owns `financial_report_exports`.
 */
export const financialReportsModule: AppModule = {
  name: 'financial-reports',
  prefix: '/organization-admin/financial-reports',
  routes: financialReportsController,
  jobs: (deps) => [financialReportExports(deps).job()],
};

export { FinancialReportExportsService } from './financial-report-exports.service.js';
