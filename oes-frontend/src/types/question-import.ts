/*
 * Bulk question import, as the screens model it. Only the service's adapter knows the wire field
 * names (docs/api-contracts/question-bulk-import.md).
 */

export type TemplateFormat = 'xlsx' | 'csv';

/** `PREVIEW`: the file was checked and nothing was imported. `IMPORT`: the import ran. */
export type ImportStage = 'PREVIEW' | 'IMPORT';

/** How the backend says the request ended. Never worked out in the browser. */
export type ImportOutcome = 'SUCCESS' | 'PARTIAL' | 'FAILED';

export type RowValidation = 'VALID' | 'INVALID';

/** The backend's duplicate classification of a row. */
export type RowDuplicate = 'NONE' | 'EXACT' | 'SIMILAR';

/** What the backend did with a row. `null` in a preview, where nothing has been done yet. */
export type RowAction = 'IMPORTED' | 'SKIPPED' | 'REJECTED';

export interface ImportRowIssue {
  /** The template column the problem is in; `null` when it concerns the whole row. */
  field: string | null;
  /** The backend's validation message for this row. */
  message: string;
}

export interface ImportRow {
  /** Row number in the uploaded file. */
  rowNumber: number;
  questionText: string | null;
  category: string | null;
  complexity: string | null;
  answerType: string | null;
  validation: RowValidation;
  duplicate: RowDuplicate;
  /** Why the row was flagged as a duplicate, when the backend says. */
  duplicateReason: string | null;
  action: RowAction | null;
  /** Review status the backend gave the imported question (e.g. Draft / Pending Review). */
  reviewStatus: string | null;
  issues: ImportRowIssue[];
}

/** Counts reported by the backend. `null` means "not reported", never zero. */
export interface ImportSummary {
  totalRows: number;
  importedCount: number | null;
  failedCount: number;
  exactDuplicateCount: number;
  similarDuplicateCount: number | null;
  pendingReviewCount: number | null;
}

export interface ImportResult {
  stage: ImportStage;
  /** Identifies a finished import, e.g. for its error report. `null` in a preview. */
  importId: string | null;
  outcome: ImportOutcome;
  summary: ImportSummary;
  rows: ImportRow[];
  /** The backend has an error report for this import. */
  errorReportAvailable: boolean;
  /**
   * The backend returned an identical earlier import instead of importing the file again
   * (same file within 24 hours of a successful import). Always `false` in a preview.
   */
  replayed: boolean;
}

export interface ImportFiles {
  /** The completed Excel/CSV template. */
  file: File;
  /** Optional ZIP of the images the file refers to. */
  imageZip: File | null;
}
