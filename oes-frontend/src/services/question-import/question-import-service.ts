import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  parseEnvelope,
  record,
  text,
} from '@/services/api/response-narrowing';
import { QUESTION_IMPORT_ENDPOINTS } from '@/services/endpoints';
import {
  type ImportFiles,
  type ImportResult,
  type ImportRow,
  type ImportStage,
  type RowAction,
  type TemplateFormat,
} from '@/types/question-import';

/*
 * PROPOSED wire format, not agreed with the backend team. It is unreachable while
 * QUESTION_IMPORT_ENDPOINTS holds `null`, and it is the only place that knows field names:
 * change it here (and in docs/api-contracts/question-bulk-import.md) when the contract is agreed.
 */

/** Parsing and checking a large file takes longer than an ordinary request. */
const IMPORT_TIMEOUT_MS = 120_000;

const optionalCount = (value: unknown) =>
  value === null || value === undefined ? null : count(value);

function parseRow(value: unknown): ImportRow {
  const raw = record(value);
  return {
    rowNumber: count(raw.rowNumber),
    questionText: nullableText(raw.questionText),
    category: nullableText(raw.category),
    complexity: nullableText(raw.complexity),
    answerType: nullableText(raw.answerType),
    validation: oneOf(raw.validation, ['VALID', 'INVALID']),
    duplicate: oneOf(raw.duplicate, ['NONE', 'EXACT', 'SIMILAR']),
    duplicateReason: nullableText(raw.duplicateReason),
    action:
      raw.action === null || raw.action === undefined
        ? null
        : oneOf<RowAction>(raw.action, ['IMPORTED', 'SKIPPED', 'REJECTED']),
    reviewStatus: nullableText(raw.reviewStatus),
    issues: list(raw.issues).map((item) => {
      const issue = record(item);
      return { field: nullableText(issue.field), message: text(issue.message) };
    }),
  };
}

/** Reads a preview or import response. A missing count or status is a broken response. */
export function parseImportResult(payload: unknown, stage: ImportStage): ImportResult {
  return parseEnvelope(payload, 'question import', (data) => {
    const raw = record(data);
    const summary = record(raw.summary);
    return {
      stage,
      importId: nullableText(raw.importId),
      outcome: oneOf(raw.outcome, ['SUCCESS', 'PARTIAL', 'FAILED']),
      summary: {
        totalRows: count(summary.totalRows),
        importedCount: optionalCount(summary.importedCount),
        failedCount: count(summary.failedCount),
        exactDuplicateCount: count(summary.exactDuplicateCount),
        similarDuplicateCount: optionalCount(summary.similarDuplicateCount),
        pendingReviewCount: optionalCount(summary.pendingReviewCount),
      },
      rows: list(raw.rows).map(parseRow),
      errorReportAvailable: bool(raw.errorReportAvailable),
    };
  });
}

function formData({ file, imageZip }: ImportFiles): FormData {
  const body = new FormData();
  body.append('file', file);
  if (imageZip) body.append('images', imageZip);
  return body;
}

/** A capability whose endpoint is not agreed can never reach the network. */
function agreed<T>(endpoint: T | null): T {
  if (endpoint === null) {
    throw new ApiError('unknown', { cause: 'Question import endpoint is not agreed yet' });
  }
  return endpoint;
}

/** Bulk question import API. Every call throws ApiError on failure. */
export const questionImportService = {
  async downloadTemplate(format: TemplateFormat): Promise<Blob> {
    return http.get<Blob>(agreed(QUESTION_IMPORT_ENDPOINTS.template)(format), {
      responseType: 'blob',
    });
  },

  /** Checks the file on the backend. Nothing is imported. */
  async preview(files: ImportFiles): Promise<ImportResult> {
    const payload = await http.post<unknown>(
      agreed(QUESTION_IMPORT_ENDPOINTS.preview),
      formData(files),
      { timeout: IMPORT_TIMEOUT_MS },
    );
    return parseImportResult(payload, 'PREVIEW');
  },

  /** Imports the file. Never retried automatically: a repeat could create duplicates. */
  async importQuestions(files: ImportFiles): Promise<ImportResult> {
    const payload = await http.post<unknown>(
      agreed(QUESTION_IMPORT_ENDPOINTS.imports),
      formData(files),
      { timeout: IMPORT_TIMEOUT_MS },
    );
    return parseImportResult(payload, 'IMPORT');
  },

  async downloadErrorReport(importId: string): Promise<Blob> {
    return http.get<Blob>(agreed(QUESTION_IMPORT_ENDPOINTS.errorReport)(importId), {
      responseType: 'blob',
    });
  },
};
