import { ROUTES } from '@/app/routes/paths';
import { QUESTION_IMPORT_ENDPOINTS } from '@/services/endpoints';
import { type AccessRequirement } from '@/types/auth';
import { type TemplateFormat } from '@/types/question-import';

export const QUESTION_IMPORT_PATH = ROUTES.QUESTION_IMPORT;

/**
 * Backend matrix: `questions:read` / `questions:manage` (Portal Admin and Organization Admin).
 * There is no separate Content Author role in the matrix. Usability only: the backend must
 * authorize every import call itself.
 */
export const QUESTION_IMPORT_ACCESS: AccessRequirement = {
  allPermissions: ['questions:read', 'questions:manage'],
};

/** What the backend contract supports. Anything off or `null` is hidden or not checked. */
export interface QuestionImportContract {
  /** The approved template can be downloaded. */
  readonly templateDownload: boolean;
  /** Template formats named in the specification. */
  readonly templateFormats: readonly TemplateFormat[];
  /** File extensions the question file may have (lower case, with the dot). */
  readonly fileExtensions: readonly string[];
  /** Upload limit for the question file; `null` until the backend confirms one. */
  readonly maxFileBytes: number | null;
  /** An image ZIP can be sent with the question file. */
  readonly imageZip: boolean;
  readonly maxImageZipBytes: number | null;
  /** A file can be validated on the backend without importing it. */
  readonly preview: boolean;
  readonly importQuestions: boolean;
  readonly errorReport: boolean;
  /** Accepted `answer_type` / `complexity` values; `null` until confirmed. */
  readonly answerTypes: readonly string[] | null;
  readonly complexityLevels: readonly string[] | null;
}

/** Limits and accepted values of oes-backend `question-import.rules.ts` (`IMPORT_LIMITS`). */
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_ZIP_BYTES = 25 * 1024 * 1024;

/**
 * The backend contract. Capabilities follow the endpoint registry; the limits and accepted values
 * mirror the backend, which enforces them itself.
 */
export const QUESTION_IMPORT_CONTRACT: QuestionImportContract = {
  templateDownload: QUESTION_IMPORT_ENDPOINTS.template !== null,
  templateFormats: ['xlsx', 'csv'],
  fileExtensions: ['.xlsx', '.csv'],
  maxFileBytes: MAX_FILE_BYTES,
  imageZip: true,
  maxImageZipBytes: MAX_IMAGE_ZIP_BYTES,
  preview: QUESTION_IMPORT_ENDPOINTS.preview !== null,
  importQuestions: QUESTION_IMPORT_ENDPOINTS.imports !== null,
  errorReport: QUESTION_IMPORT_ENDPOINTS.errorReport !== null,
  answerTypes: ['INTEGER', 'NEGATIVE', 'DECIMAL', 'FRACTION'],
  complexityLevels: ['EASY', 'MEDIUM', 'HARD'],
};
