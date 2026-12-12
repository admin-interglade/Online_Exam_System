import type { ColumnType, Generated } from 'kysely';

/** `numeric` comes back from pg as a string; null until finalized, optional on insert. */
type NullableNumeric = ColumnType<
  string | null,
  string | number | null | undefined,
  string | number | null
>;

/** `practice_test_config` (migration 202612070003): one optional row per category. */
export interface PracticeTestConfigTable {
  id: Generated<string>;
  organization_id: string;
  category_id: string;
  daily_limit: number | null;
  limit_enabled: Generated<boolean>;
  total_questions: number | null;
  time_per_question_seconds: number | null;
  duration_seconds: number | null;
  proctoring_enabled: Generated<boolean>;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  updated_by: string | null;
}

/** `practice_attempt_questions`: the questions drawn for an attempt and the student's answers. */
export interface PracticeAttemptQuestionsTable {
  attempt_id: string;
  question_order: number;
  question_id: string;
  action: 'ANSWER' | 'SKIP' | null;
  selected_option_id: string | null;
  answer_text: string | null;
  is_correct: boolean | null;
  /** The question's marks and the marks earned (migration 202612090004); null before finalizing. */
  max_marks: NullableNumeric;
  marks_awarded: NullableNumeric;
  answered_at: Date | null;
  time_taken_seconds: number | null;
}

/** `question_options` (migration 202612020008): the answer choices of a question. */
export interface QuestionOptionsTable {
  id: Generated<string>;
  question_id: string;
  position: number;
  label: string;
  is_correct: Generated<boolean>;
  media_storage_key: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    practice_test_config: PracticeTestConfigTable;
    practice_attempt_questions: PracticeAttemptQuestionsTable;
    question_options: QuestionOptionsTable;
  }
}
