import { normalizeApiError } from '@/services/api/api-error';
import {
  type ImportOutcome,
  type ImportRow,
  type ImportStage,
  type RowAction,
  type RowDuplicate,
} from '@/types/question-import';
import { type Status, type Tone } from '@/types/ui';

const PAYLOAD_TOO_LARGE = 413;
const UNSUPPORTED_MEDIA_TYPE = 415;

/** Columns of the backend template (`question-import.files.ts`); `*` marks a required column. */
export const TEMPLATE_COLUMNS: readonly { name: string; description: string }[] = [
  {
    name: 'category_code *',
    description: 'Code of an active student category (for example JUNIOR), or its ID.',
  },
  { name: 'complexity *', description: 'Difficulty: EASY, MEDIUM or HARD.' },
  { name: 'question_text *', description: 'The question as students will read it.' },
  {
    name: 'answer_text *',
    description: 'The correct answer, written to match answer_type: 12, -7, 0.25 or 1/2.',
  },
  { name: 'answer_type *', description: 'INTEGER, NEGATIVE, DECIMAL or FRACTION.' },
  {
    name: 'marks *',
    description: 'Marks for a correct answer: above 0, at most two decimals.',
  },
  { name: 'explanation', description: 'Optional. Shown to the student when reviewing answers.' },
  {
    name: 'image_reference',
    description:
      'Optional. An https:// image URL, or the file name of an image inside the image ZIP.',
  },
];

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

/** ".xlsx, .csv" → ".xlsx or .csv". */
export function listExtensions(extensions: readonly string[]): string {
  return extensions.length <= 1
    ? (extensions[0] ?? '')
    : `${extensions.slice(0, -1).join(', ')} or ${extensions.at(-1) ?? ''}`;
}

/**
 * A quick check before sending, for usability only: the backend checks the file's contents and
 * enforces the real limits. Returns the problem, or `null` when the file can be sent.
 */
export function checkFile(
  file: File,
  rules: { extensions: readonly string[]; maxBytes: number | null },
): string | null {
  const name = file.name.toLowerCase();
  if (!rules.extensions.some((extension) => name.endsWith(extension))) {
    return `“${file.name}” is not a supported file type. Choose a ${listExtensions(rules.extensions)} file.`;
  }
  if (file.size === 0) return `“${file.name}” is empty.`;
  if (rules.maxBytes !== null && file.size > rules.maxBytes) {
    return `“${file.name}” is ${formatBytes(file.size)}; the limit is ${formatBytes(rules.maxBytes)}.`;
  }
  return null;
}

export interface ImportFailure {
  title: string;
  message: string;
  /** Request fields the backend reported a problem in (names only, never backend text). */
  fields: string[];
  /**
   * The import may or may not have happened (no answer, or an answer that could not be read).
   * The same file must not be sent again until that is known.
   */
  uncertain: boolean;
}

/** Why a preview or import request failed, in our own words. */
export function describeFailure(error: unknown, stage: ImportStage): ImportFailure {
  const apiError = normalizeApiError(error);
  const what = stage === 'IMPORT' ? 'imported' : 'validated';
  const failure = (message: string, fields: string[] = []): ImportFailure => ({
    title: `The file was not ${what}`,
    message,
    fields,
    uncertain: false,
  });

  if (stage === 'IMPORT' && !apiError.isClientError && apiError.kind !== 'cancelled') {
    return {
      title: 'The import result is unknown',
      message:
        apiError.kind === 'network' || apiError.kind === 'timeout'
          ? 'The server did not answer in time, so the import may or may not have finished. Do not upload this file again until the question bank has been checked: uploading it twice could create duplicate questions.'
          : 'The server reported a problem while importing, so some questions may or may not have been added. Do not upload this file again until the question bank has been checked.',
      fields: [],
      uncertain: true,
    };
  }
  if (apiError.kind === 'unauthorized') {
    return failure('Your session has ended. Sign in again, then choose the file again.');
  }
  if (apiError.kind === 'forbidden') {
    return failure('You do not have permission to import questions.');
  }
  if (apiError.status === PAYLOAD_TOO_LARGE) {
    return failure('The file is larger than the server accepts. Split it into smaller files.');
  }
  if (apiError.status === UNSUPPORTED_MEDIA_TYPE) {
    return failure('The server does not accept this file format. Use the approved template.');
  }
  if (apiError.kind === 'validation') {
    return failure(
      'The file could not be used. Check that it is the approved template with all required columns, then try again.',
      [...new Set(apiError.fieldErrors.map((item) => item.field))],
    );
  }
  return failure(apiError.userMessage);
}

/** A sentence for a failed template or error-report download. */
export function downloadFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  if (apiError.kind === 'unauthorized') return 'Your session has ended. Sign in again.';
  if (apiError.kind === 'forbidden') return 'You do not have permission to download this file.';
  if (apiError.kind === 'notFound') return 'This file is no longer available.';
  return apiError.userMessage;
}

export type RowFilter = 'VALID' | 'INVALID' | 'EXACT' | 'SIMILAR';

export const ROW_FILTER_LABELS: Readonly<Record<RowFilter, string>> = {
  VALID: 'Valid rows',
  INVALID: 'Invalid rows',
  EXACT: 'Exact duplicates',
  SIMILAR: 'Potentially similar',
};

/** Duplicates are their own groups, so they never appear among valid or invalid rows. */
export function matchesFilter(row: ImportRow, filter: RowFilter | null): boolean {
  if (filter === null) return true;
  if (filter === 'EXACT' || filter === 'SIMILAR') return row.duplicate === filter;
  return row.duplicate === 'NONE' && row.validation === filter;
}

export const DUPLICATE_LABELS: Readonly<Record<RowDuplicate, string>> = {
  NONE: 'Not a duplicate',
  EXACT: 'Exact duplicate',
  SIMILAR: 'Potentially similar',
};

export const DUPLICATE_TONES: Readonly<Record<RowDuplicate, Tone>> = {
  NONE: 'neutral',
  EXACT: 'warning',
  SIMILAR: 'info',
};

export const ACTION_LABELS: Readonly<Record<RowAction, string>> = {
  IMPORTED: 'Imported',
  SKIPPED: 'Skipped',
  REJECTED: 'Rejected',
};

export const ACTION_TONES: Readonly<Record<RowAction, Tone>> = {
  IMPORTED: 'success',
  SKIPPED: 'warning',
  REJECTED: 'error',
};

/** The headline for the backend's outcome. Says only what the backend reported. */
export function outcomeMessage(
  stage: ImportStage,
  outcome: ImportOutcome,
): { status: Status; title: string; message: string } {
  if (stage === 'PREVIEW') {
    switch (outcome) {
      case 'SUCCESS':
        return {
          status: 'success',
          title: 'The file passed validation',
          message: 'Nothing has been imported yet. Review the rows, then import the questions.',
        };
      case 'PARTIAL':
        return {
          status: 'warning',
          title: 'Some rows have problems',
          message:
            'Nothing has been imported yet. Rows with problems will not be imported; correct them in the file, or import the rest now.',
        };
      case 'FAILED':
        return {
          status: 'error',
          title: 'The file failed validation',
          message: 'Nothing was imported. Correct the rows listed below and upload the file again.',
        };
    }
  }
  switch (outcome) {
    case 'SUCCESS':
      return {
        status: 'success',
        title: 'Import completed',
        message: 'The imported questions are waiting for review before they can be used in exams.',
      };
    case 'PARTIAL':
      return {
        status: 'warning',
        title: 'Import partially completed',
        message:
          'Some rows were not imported. Correct them in a new file and upload only those rows.',
      };
    case 'FAILED':
      return {
        status: 'error',
        title: 'Import failed',
        message: 'Correct the rows listed below and upload the file again.',
      };
  }
}
