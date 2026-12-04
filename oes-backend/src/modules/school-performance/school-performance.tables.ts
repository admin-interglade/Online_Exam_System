import type { ColumnType, Generated, Selectable } from 'kysely';

import type {
  ExportFormat,
  ExportStatus,
  ExportType,
  ShareDeliveryStatus,
} from './school-performance.rules.js';

/** `school_performance_exports` (migration 202612040008, ADR 0019). */
export interface SchoolPerformanceExportsTable {
  id: Generated<string>;
  organization_id: string;
  requested_by: string | null;
  report_type: ExportType;
  format: ExportFormat;
  /** Validated filters. Written as JSON text, read back as an object. */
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

export type SchoolPerformanceExportRow = Selectable<SchoolPerformanceExportsTable>;

/** `school_performance_shares`. `snapshot` is the shared report as JSON (aggregates only). */
export interface SchoolPerformanceSharesTable {
  id: Generated<string>;
  organization_id: string;
  school_id: string;
  shared_by: string | null;
  request_id: string;
  filters: ColumnType<Record<string, unknown>, string, string>;
  snapshot: ColumnType<Record<string, unknown>, string, string>;
  message: string | null;
  shared_at: Generated<Date>;
}

export type SchoolPerformanceShareRow = Selectable<SchoolPerformanceSharesTable>;

export interface SchoolPerformanceShareRecipientsTable {
  share_id: string;
  user_id: string;
  email: string;
  delivery_status: ShareDeliveryStatus;
  delivered_at: Date | null;
  viewed_at: Date | null;
}

declare module '../../database/schema.js' {
  interface Database {
    school_performance_exports: SchoolPerformanceExportsTable;
    school_performance_shares: SchoolPerformanceSharesTable;
    school_performance_share_recipients: SchoolPerformanceShareRecipientsTable;
  }
}
