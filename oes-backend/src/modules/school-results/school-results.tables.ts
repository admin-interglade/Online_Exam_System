import type { ColumnType, Generated, Selectable } from 'kysely';

import type { ExportFormat, ExportStatus, ReportType } from './school-results.rules.js';

/** `school_report_exports` (migration 202612040003, ADR 0014). Owned by this module. */
export interface SchoolReportExportsTable {
  id: Generated<string>;
  organization_id: string;
  school_id: string;
  requested_by: string | null;
  report_type: ReportType;
  format: ExportFormat;
  /** Validated report filters. Written as JSON text, read back as an object. */
  filters: ColumnType<Record<string, unknown>, string, string>;
  status: Generated<ExportStatus>;
  attempts: Generated<number>;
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
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type SchoolReportExportRow = Selectable<SchoolReportExportsTable>;

declare module '../../database/schema.js' {
  interface Database {
    school_report_exports: SchoolReportExportsTable;
  }
}
