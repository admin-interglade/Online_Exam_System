/**
 * Bulk student registration by Excel/CSV (School Admin). Contract: oes-backend
 * `school-bulk-uploads` module (ADR 0013), `/api/v1/school-admin/bulk-uploads/*`.
 *
 * The school is always the signed-in admin's. NEVER send a school id.
 */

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

/** Background work still to come: the page polls while an upload is in one of these. */
export const RUNNING_STATUSES: readonly UploadStatus[] = ['QUEUED', 'PROCESSING'];

export const PROCESSING_STATUSES = ['PENDING', 'CREATED', 'FAILED', 'SKIPPED'] as const;
export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];

export const VALIDATION_STATUSES = ['VALID', 'INVALID', 'DUPLICATE'] as const;
export type ValidationStatus = (typeof VALIDATION_STATUSES)[number];

export const ROW_FILTERS = [
  'VALID',
  'INVALID',
  'DUPLICATE',
  'REVIEW',
  ...PROCESSING_STATUSES,
] as const;
export type RowFilter = (typeof ROW_FILTERS)[number];

export const REPORT_TYPES = ['validation-errors', 'results', 'failed-rows'] as const;
export type BulkReportType = (typeof REPORT_TYPES)[number];

export const FILE_FORMATS = ['XLSX', 'CSV'] as const;
export type FileFormat = (typeof FILE_FORMATS)[number];

export type DownloadFormat = 'xlsx' | 'csv';

export const UPLOAD_ACTIONS = ['CONFIRM', 'CANCEL', 'RETRY_FAILED'] as const;
export type UploadAction = (typeof UPLOAD_ACTIONS)[number];

export type IssueSeverity = 'ERROR' | 'DUPLICATE' | 'WARNING';

export interface RowIssue {
  field: string;
  code: string;
  message: string;
  severity: IssueSeverity;
}

export interface UploadRef {
  id: string;
  reference: string;
  status: UploadStatus;
  createdAt: string;
}

export interface UploadSummary {
  id: string;
  /** The job id people see, e.g. BULK-1001. */
  reference: string;
  fileName: string;
  fileFormat: FileFormat;
  fileSizeBytes: number;
  status: UploadStatus;
  uploadedBy: { id: string | null; name: string | null };
  uploadedAt: string;
  completedAt: string | null;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  reviewRows: number;
  createdCount: number;
  failedCount: number;
  skippedCount: number;
  pendingCount: number;
  parent: UploadRef | null;
  reports: BulkReportType[];
}

export interface UploadDetail extends UploadSummary {
  ignoredColumns: string[];
  validatedAt: string | null;
  confirmedAt: string | null;
  startedAt: string | null;
  cancelledAt: string | null;
  confirmBefore: string | null;
  duplicatePolicy: 'SKIP';
  errorMessage: string | null;
  notifications: { sent: number; failed: number; pending: number };
  retries: UploadRef[];
  sameFileAs: UploadRef | null;
  allowedActions: UploadAction[];
  parentFailedRows: number | null;
}

export interface PageMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface UploadPage {
  items: UploadSummary[];
  page: PageMeta;
}

export interface UploadRow {
  rowNumber: number;
  originalRow: number | null;
  studentName: string | null;
  email: string | null;
  mobile: string | null;
  grade: string | null;
  validationStatus: ValidationStatus;
  processingStatus: ProcessingStatus | null;
  categoryName: string | null;
  studentId: string | null;
  issues: RowIssue[];
}

export interface UploadRowPage {
  items: UploadRow[];
  page: PageMeta;
}

export interface CommitOutcome {
  upload: UploadDetail;
  alreadyConfirmed: boolean;
}

export interface TemplateColumn {
  field: string;
  header: string;
  required: boolean;
  description: string;
  example: string;
}

export interface UploadOptions {
  maxRows: number;
  maxFileBytes: number;
  formats: FileFormat[];
  columns: TemplateColumn[];
  confirmWithinHours: number;
  retentionDays: number;
  duplicatePolicy: 'SKIP';
}

export interface UploadHistoryFilters {
  from: string | null;
  to: string | null;
  status: UploadStatus | null;
  /** File name or job id (part of). */
  q: string;
}

export interface UploadHistoryQuery extends UploadHistoryFilters {
  page: number;
  pageSize: number;
}
