import type { ColumnType, Generated, Selectable } from 'kysely';

import type { ExportFormat, ExportStatus, ReportType } from './financial-reports.rules.js';

/** `financial_report_exports` (migration 202612040007, ADR 0018). Owned by this module. */
export interface FinancialReportExportsTable {
  id: Generated<string>;
  organization_id: string;
  reference: Generated<string>;
  requested_by: string | null;
  request_id: string | null;
  report_type: ReportType;
  format: ExportFormat;
  /** Resolved filters (explicit period and currency). Written as JSON text, read as an object. */
  filters: ColumnType<Record<string, unknown>, string, string>;
  status: Generated<ExportStatus>;
  progress: Generated<number>;
  attempts: Generated<number>;
  retry_count: Generated<number>;
  row_count: number | null;
  file_name: string | null;
  storage_key: string | null;
  content_type: string | null;
  size_bytes: number | null;
  sha256: string | null;
  error_code: string | null;
  error_message: string | null;
  requested_at: Generated<Date>;
  started_at: Date | null;
  locked_at: Date | null;
  completed_at: Date | null;
  expires_at: Date | null;
  file_purged_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type FinancialReportExportRow = Selectable<FinancialReportExportsTable>;

declare module '../../database/schema.js' {
  interface Database {
    financial_report_exports: FinancialReportExportsTable;
  }
}
