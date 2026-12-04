import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  text,
} from '@/services/api/response-narrowing';
import {
  type CommitOutcome,
  FILE_FORMATS,
  PROCESSING_STATUSES,
  REPORT_TYPES,
  type RowIssue,
  UPLOAD_ACTIONS,
  UPLOAD_STATUSES,
  type UploadDetail,
  type UploadOptions,
  type UploadPage,
  type UploadRef,
  type UploadRow,
  type UploadRowPage,
  type UploadSummary,
  VALIDATION_STATUSES,
} from '@/types/school-bulk-uploads';

/*
 * Narrowing parsers for bulk student uploads (`{ data }` envelope). A malformed count or status
 * is an error, never a default: the screen shows its error state instead of a wrong figure.
 */

function ref(value: unknown): UploadRef {
  const raw = record(value);
  return {
    id: text(raw.id),
    reference: text(raw.reference),
    status: oneOf(raw.status, UPLOAD_STATUSES),
    createdAt: text(raw.createdAt),
  };
}

const nullableRef = (value: unknown) => (value === null || value === undefined ? null : ref(value));

function summary(value: unknown): UploadSummary {
  const raw = record(value);
  const uploadedBy = record(raw.uploadedBy);
  return {
    id: text(raw.id),
    reference: text(raw.reference),
    fileName: text(raw.fileName),
    fileFormat: oneOf(raw.fileFormat, FILE_FORMATS),
    fileSizeBytes: count(raw.fileSizeBytes),
    status: oneOf(raw.status, UPLOAD_STATUSES),
    uploadedBy: { id: nullableText(uploadedBy.id), name: nullableText(uploadedBy.name) },
    uploadedAt: text(raw.uploadedAt),
    completedAt: nullableText(raw.completedAt),
    totalRows: count(raw.totalRows),
    validRows: count(raw.validRows),
    invalidRows: count(raw.invalidRows),
    duplicateRows: count(raw.duplicateRows),
    reviewRows: count(raw.reviewRows),
    createdCount: count(raw.createdCount),
    failedCount: count(raw.failedCount),
    skippedCount: count(raw.skippedCount),
    pendingCount: count(raw.pendingCount),
    parent: nullableRef(raw.parent),
    reports: list(raw.reports).map((report) => oneOf(report, REPORT_TYPES)),
  };
}

function detail(value: unknown): UploadDetail {
  const raw = record(value);
  const notifications = record(raw.notifications);
  return {
    ...summary(raw),
    ignoredColumns: list(raw.ignoredColumns).map(text),
    validatedAt: nullableText(raw.validatedAt),
    confirmedAt: nullableText(raw.confirmedAt),
    startedAt: nullableText(raw.startedAt),
    cancelledAt: nullableText(raw.cancelledAt),
    confirmBefore: nullableText(raw.confirmBefore),
    duplicatePolicy: oneOf(raw.duplicatePolicy, ['SKIP'] as const),
    errorMessage: nullableText(raw.errorMessage),
    notifications: {
      sent: count(notifications.sent),
      failed: count(notifications.failed),
      pending: count(notifications.pending),
    },
    retries: list(raw.retries).map(ref),
    sameFileAs: nullableRef(raw.sameFileAs),
    allowedActions: list(raw.allowedActions).map((action) => oneOf(action, UPLOAD_ACTIONS)),
    parentFailedRows: raw.parentFailedRows === null ? null : count(raw.parentFailedRows),
  };
}

function issue(value: unknown): RowIssue {
  const raw = record(value);
  return {
    field: text(raw.field),
    code: text(raw.code),
    message: text(raw.message),
    severity: oneOf(raw.severity, ['ERROR', 'DUPLICATE', 'WARNING'] as const),
  };
}

function row(value: unknown): UploadRow {
  const raw = record(value);
  return {
    rowNumber: count(raw.rowNumber),
    originalRow: raw.originalRow === null ? null : count(raw.originalRow),
    studentName: nullableText(raw.studentName),
    email: nullableText(raw.email),
    mobile: nullableText(raw.mobile),
    grade: nullableText(raw.grade),
    validationStatus: oneOf(raw.validationStatus, VALIDATION_STATUSES),
    processingStatus:
      raw.processingStatus === null ? null : oneOf(raw.processingStatus, PROCESSING_STATUSES),
    categoryName: nullableText(raw.categoryName),
    studentId: nullableText(raw.studentId),
    issues: list(raw.issues).map(issue),
  };
}

export function parseUploadOptions(payload: unknown): UploadOptions {
  return parseEnvelope(payload, 'bulk upload options', (data) => {
    const raw = record(data);
    return {
      maxRows: count(raw.maxRows),
      maxFileBytes: count(raw.maxFileBytes),
      formats: list(raw.formats).map((format) => oneOf(format, FILE_FORMATS)),
      columns: list(raw.columns).map((item) => {
        const column = record(item);
        return {
          field: text(column.field),
          header: text(column.header),
          required: bool(column.required),
          description: text(column.description),
          example: text(column.example),
        };
      }),
      confirmWithinHours: count(raw.confirmWithinHours),
      retentionDays: count(raw.retentionDays),
      duplicatePolicy: oneOf(raw.duplicatePolicy, ['SKIP'] as const),
    };
  });
}

export function parseUpload(payload: unknown): UploadDetail {
  return parseEnvelope(payload, 'bulk upload', detail);
}

export function parseUploadPage(payload: unknown): UploadPage {
  return parseEnvelope(payload, 'bulk upload history', (data) => {
    const raw = record(data);
    return { items: list(raw.items).map(summary), page: pageMeta(raw.page) };
  });
}

export function parseUploadRows(payload: unknown): UploadRowPage {
  return parseEnvelope(payload, 'bulk upload rows', (data) => {
    const raw = record(data);
    return { items: list(raw.items).map(row), page: pageMeta(raw.page) };
  });
}

export function parseCommitOutcome(payload: unknown): CommitOutcome {
  return parseEnvelope(payload, 'bulk upload confirmation', (data) => {
    const raw = record(data);
    return { upload: detail(raw.upload), alreadyConfirmed: bool(raw.alreadyConfirmed) };
  });
}
