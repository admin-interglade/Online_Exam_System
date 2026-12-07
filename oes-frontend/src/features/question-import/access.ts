import { QUESTION_IMPORT_ENDPOINTS } from '@/services/endpoints';
import { type AccessRequirement } from '@/types/auth';
import { type TemplateFormat } from '@/types/question-import';

export const QUESTION_IMPORT_PATH = '/app/question-bank/bulk-import';

/**
 * Backend matrix: `questions:read` / `questions:manage` (Portal Admin and Organization Admin).
 * There is no separate Content Author role in the matrix. Usability only: the backend must
 * authorize every import call itself.
 */
export const QUESTION_IMPORT_ACCESS: AccessRequirement = {
  allPermissions: ['questions:read', 'questions:manage'],
};

/** What the agreed backend contract supports. Everything unconfirmed is off or `null`. */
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

/**
 * Follows the endpoint registry, so every capability is off until its path is agreed. Limits and
 * accepted values are not confirmed either; set them together with the endpoints.
 */
export const QUESTION_IMPORT_CONTRACT: QuestionImportContract = {
  templateDownload: QUESTION_IMPORT_ENDPOINTS.template !== null,
  templateFormats: ['xlsx', 'csv'],
  fileExtensions: ['.xlsx', '.csv'],
  maxFileBytes: null,
  imageZip: false,
  maxImageZipBytes: null,
  preview: QUESTION_IMPORT_ENDPOINTS.preview !== null,
  importQuestions: QUESTION_IMPORT_ENDPOINTS.imports !== null,
  errorReport: QUESTION_IMPORT_ENDPOINTS.errorReport !== null,
  answerTypes: null,
  complexityLevels: null,
};
