import { normalizeApiError } from '@/services/api/api-error';
import {
  type BulkReportType,
  type RowFilter,
  type UploadOptions,
  type UploadStatus,
} from '@/types/school-bulk-uploads';
import { type Tone } from '@/types/ui';

export const UPLOAD_STATUS_LABELS: Readonly<Record<UploadStatus, string>> = {
  READY: 'Waiting for confirmation',
  QUEUED: 'Queued',
  PROCESSING: 'Processing',
  COMPLETED: 'Completed',
  COMPLETED_WITH_ERRORS: 'Completed with errors',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
};

export const UPLOAD_STATUS_TONES: Readonly<Record<UploadStatus, Tone>> = {
  READY: 'info',
  QUEUED: 'primary',
  PROCESSING: 'primary',
  COMPLETED: 'success',
  COMPLETED_WITH_ERRORS: 'warning',
  FAILED: 'error',
  CANCELLED: 'neutral',
  EXPIRED: 'neutral',
};

export const ROW_FILTER_LABELS: Readonly<Record<RowFilter, string>> = {
  VALID: 'Valid',
  INVALID: 'Errors',
  DUPLICATE: 'Duplicates',
  REVIEW: 'Needs review',
  PENDING: 'Not processed yet',
  CREATED: 'Registered',
  FAILED: 'Failed',
  SKIPPED: 'Skipped',
};

export const REPORT_LABELS: Readonly<Record<BulkReportType, string>> = {
  'validation-errors': 'Error report',
  results: 'Results report',
  'failed-rows': 'Failed rows to fix',
};

export const REPORT_DESCRIPTIONS: Readonly<Record<BulkReportType, string>> = {
  'validation-errors': 'Rows with errors or duplicates, with the reason in an extra column.',
  results: 'Every row and what happened to it.',
  'failed-rows':
    'Only the rows still to fix, in the template’s columns. Correct them and upload the file again.',
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

const FILE_PROBLEMS: Readonly<Record<string, string>> = {
  UNSUPPORTED_FORMAT: 'Upload an Excel (.xlsx) or CSV (.csv) file.',
  EXTENSION_MISMATCH:
    'The file’s contents do not match its name. Save it again as .xlsx or .csv and upload that file.',
  EMPTY_FILE: 'The file is empty.',
  UNREADABLE: 'The file could not be read. Save it again from Excel and upload that file.',
  MISSING_COLUMNS: 'Some required columns are missing. Use the template’s column headings.',
  DUPLICATE_COLUMNS: 'A column appears twice. Keep only one of each column.',
  NO_ROWS: 'The file has headings but no students.',
  TOO_MANY_ROWS: 'The file has too many rows. Split it into smaller files.',
};

/** Why an upload was refused, in our own words (the backend's text is never shown). */
export function uploadFailure(error: unknown): { message: string; columns: string[] } {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'BULK_UPLOAD_INVALID_FILE') {
    const problem = apiError.fieldErrors.find((item) => item.field === 'file')?.issue ?? '';
    const columns = apiError.fieldErrors
      .filter((item) => item.field === 'file.columns')
      .map((item) => item.issue);
    return {
      message: FILE_PROBLEMS[problem] ?? 'The file could not be used. Check it and try again.',
      columns,
    };
  }
  switch (apiError.code) {
    case 'PAYLOAD_TOO_LARGE':
      return { message: 'The file is too large. Split it into smaller files.', columns: [] };
    case 'UNSUPPORTED_MEDIA_TYPE':
      return { message: FILE_PROBLEMS.UNSUPPORTED_FORMAT ?? '', columns: [] };
    case 'BULK_UPLOAD_STATE':
      return {
        message: 'Only uploads that have finished processing can have their failed rows retried.',
        columns: [],
      };
    default:
      break;
  }
  if (apiError.kind === 'notFound') {
    return { message: 'The upload being retried no longer exists.', columns: [] };
  }
  if (apiError.kind === 'forbidden') {
    return {
      message: 'You cannot upload students: your account is not linked to an active school.',
      columns: [],
    };
  }
  return { message: apiError.userMessage, columns: [] };
}

/** A sentence for a failed confirm, cancel or download. */
export function actionFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'BULK_UPLOAD_STATE') {
    return 'This upload has changed in the meantime (confirmed, cancelled or expired). Refresh to see it.';
  }
  if (apiError.kind === 'notFound') return 'This upload no longer exists.';
  if (apiError.kind === 'forbidden') return 'You do not have permission to do this.';
  return apiError.userMessage;
}

const EXTENSIONS = ['.xlsx', '.csv'];

/** A quick check before sending; the backend checks the file's contents again. */
export function checkFile(file: File, options: UploadOptions | undefined): string | null {
  const name = file.name.toLowerCase();
  if (!EXTENSIONS.some((extension) => name.endsWith(extension))) {
    return 'Upload an Excel (.xlsx) or CSV (.csv) file. Older .xls files must be saved as .xlsx first.';
  }
  if (file.size === 0) return 'The file is empty.';
  if (options && file.size > options.maxFileBytes) {
    return `The file is ${formatBytes(file.size)}; the limit is ${formatBytes(options.maxFileBytes)}. Split it into smaller files.`;
  }
  return null;
}

/** Saves a Blob as a file through a temporary link. */
export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
