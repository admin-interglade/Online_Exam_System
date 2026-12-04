import type { ColumnType, Generated } from 'kysely';

import type { RowIssue, ValidationStatus } from './bulk-upload.validation.js';

/** Tables owned by the school-bulk-uploads module (migration 202612040002, ADR 0013). */

type Json<T> = ColumnType<T, string, string>;

export const UPLOAD_STATUSES = [
  'READY',
  'QUEUED',
  'PROCESSING',
  'COMPLETED',
  'COMPLETED_WITH_ERRORS',
  'FAILED',
  'CANCELLED',
  'EXPIRED',
] as const;
export type UploadStatus = (typeof UPLOAD_STATUSES)[number];

export const PROCESSING_STATUSES = ['PENDING', 'CREATED', 'FAILED', 'SKIPPED'] as const;
export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];

export interface BulkStudentUploadsTable {
  id: Generated<string>;
  reference: Generated<string>;
  organization_id: string;
  school_id: string;
  uploaded_by: string | null;
  parent_upload_id: string | null;
  file_name: string;
  file_format: 'XLSX' | 'CSV';
  file_size_bytes: number;
  file_sha256: string;
  storage_key: string | null;
  file_purged_at: Date | null;
  status: UploadStatus;
  ignored_columns: Generated<string[]>;
  total_rows: Generated<number>;
  valid_rows: Generated<number>;
  invalid_rows: Generated<number>;
  duplicate_rows: Generated<number>;
  review_rows: Generated<number>;
  created_count: Generated<number>;
  failed_count: Generated<number>;
  skipped_count: Generated<number>;
  validated_at: Date | null;
  confirmed_at: Date | null;
  confirmed_by: string | null;
  started_at: Date | null;
  completed_at: Date | null;
  cancelled_at: Date | null;
  locked_at: Date | null;
  attempts: Generated<number>;
  error_message: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface BulkStudentUploadRowsTable {
  upload_id: string;
  row_number: number;
  data: Json<Record<string, string>>;
  validation_status: ValidationStatus;
  issues: Json<RowIssue[]>;
  category_name: string | null;
  processing_status: ProcessingStatus | null;
  student_id: string | null;
  processed_at: Date | null;
}

declare module '../../database/schema.js' {
  interface Database {
    bulk_student_uploads: BulkStudentUploadsTable;
    bulk_student_upload_rows: BulkStudentUploadRowsTable;
  }
}
