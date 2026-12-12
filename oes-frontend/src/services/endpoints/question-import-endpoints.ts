/**
 * Bulk question import (Portal Admin / Organization Admin): oes-backend
 * `modules/question-import` (`/admin/question-imports`). Contract:
 * docs/api-contracts/question-bulk-import.md.
 *
 * R39 (`POST /admin/questions`) creates one question and must never be used for bulk import.
 */

export type ErrorReportFormat = 'csv' | 'xlsx';

export const QUESTION_IMPORT_ENDPOINTS: {
  /** GET ?format=xlsx|csv: the approved import template (attachment). */
  readonly template: ((format: 'xlsx' | 'csv') => string) | null;
  /** POST multipart `file` (+ optional `images` ZIP): row-level results, nothing saved. */
  readonly preview: string | null;
  /** POST multipart `file` (+ optional `images` ZIP): 201 new import, 200 replayed import. */
  readonly imports: string | null;
  /** GET ?format=csv|xlsx (default csv): the error report of one finished import. */
  readonly errorReport: ((importId: string, format?: ErrorReportFormat) => string) | null;
} = {
  template: (format) => `/admin/question-imports/template?format=${encodeURIComponent(format)}`,
  preview: '/admin/question-imports/preview',
  imports: '/admin/question-imports',
  errorReport: (importId, format = 'csv') =>
    `/admin/question-imports/${encodeURIComponent(importId)}/error-report?format=${format}`,
};
