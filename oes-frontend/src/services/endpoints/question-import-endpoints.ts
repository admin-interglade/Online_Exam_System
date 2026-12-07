/**
 * Bulk question import (Content Author / Admin). NOT CONFIRMED: the API specification defines no
 * bulk-import, validation-preview, template-download or error-report operation, and oes-backend
 * has no question-bank module. `null` keeps the matching action switched off in the UI; set a
 * path here only once the backend team has agreed the contract
 * (docs/api-contracts/question-bulk-import.md).
 *
 * R39 (`POST /admin/questions`) creates one question and must never be used for bulk import.
 */
export const QUESTION_IMPORT_ENDPOINTS: {
  /** The approved import template (static file or endpoint), per format. */
  readonly template: ((format: 'xlsx' | 'csv') => string) | null;
  /** Validates a file and returns row-level results without importing anything. */
  readonly preview: string | null;
  /** Imports a file (and optional image ZIP) and returns the import results. */
  readonly imports: string | null;
  /** The error report of one finished import. */
  readonly errorReport: ((importId: string) => string) | null;
} = {
  template: null,
  preview: null,
  imports: null,
  errorReport: null,
};
