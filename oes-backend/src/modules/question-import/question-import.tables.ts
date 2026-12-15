import type { ColumnType, Generated } from 'kysely';

import type { ReviewStatus } from './question-import.rules.js';

/** `questions` (migrations 202612020008 and 202612070002). Marks are `numeric`: strings from pg. */
export interface QuestionsTable {
  id: string;
  organization_id: string;
  category_id: string | null;
  exam_level_id: string | null;
  type: 'SINGLE_CHOICE' | 'MULTIPLE_CHOICE' | 'TRUE_FALSE' | 'NUMERIC' | 'SHORT_TEXT';
  stem: string;
  explanation: string | null;
  difficulty: Generated<'EASY' | 'MEDIUM' | 'HARD'>;
  subject: string | null;
  topic: string | null;
  default_marks: ColumnType<string, string | number, string | number>;
  negative_marks: Generated<string>;
  answer_key: ColumnType<Record<string, unknown> | null, string | null, string | null>;
  media_storage_key: string | null;
  is_active: Generated<boolean>;
  version: Generated<number>;
  metadata: ColumnType<Record<string, unknown>, string | undefined, string>;
  /** Imported questions start as PENDING_REVIEW; only APPROVED may enter an exam. */
  review_status: Generated<ReviewStatus>;
  /** The latest review decision (migration 202612250001); earlier ones are in the audit trail. */
  reviewed_by: Generated<string | null>;
  reviewed_at: Generated<Date | null>;
  review_reason: Generated<string | null>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export interface QuestionImportsTable {
  id: string;
  organization_id: string;
  created_by: string | null;
  file_name: string;
  file_format: 'XLSX' | 'CSV';
  file_sha256: string;
  images_sha256: string;
  outcome: 'SUCCESS' | 'PARTIAL' | 'FAILED';
  total_rows: number;
  imported_count: number;
  failed_count: number;
  exact_duplicate_count: number;
  similar_duplicate_count: number;
  created_at: Generated<Date>;
}

export interface QuestionImportRowsTable {
  import_id: string;
  row_number: number;
  question_text: string | null;
  category: string | null;
  complexity: string | null;
  answer_type: string | null;
  validation: 'VALID' | 'INVALID';
  duplicate: 'NONE' | 'EXACT' | 'SIMILAR';
  duplicate_reason: string | null;
  action: 'IMPORTED' | 'SKIPPED' | 'REJECTED';
  review_status: string | null;
  question_id: string | null;
  issues: ColumnType<{ field: string | null; message: string }[], string, string>;
}

declare module '../../database/schema.js' {
  interface Database {
    questions: QuestionsTable;
    question_imports: QuestionImportsTable;
    question_import_rows: QuestionImportRowsTable;
  }
}
