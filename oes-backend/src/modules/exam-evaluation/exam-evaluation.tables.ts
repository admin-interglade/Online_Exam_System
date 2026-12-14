import type { ColumnType, Generated } from 'kysely';

import type { JobKind, JobStatus, QualificationStatus } from './exam-evaluation.rules.js';

/** Tables of exam evaluation (migration 202612150001, docs/exam-evaluation-api.md). */

type Numeric = ColumnType<string, string | number, string | number>;
type Json<T> = ColumnType<T, string, string>;

export interface ExamEvaluationJobsTable {
  id: Generated<string>;
  organization_id: string;
  attempt_id: string;
  exam_id: string;
  answer_key_version: number;
  kind: Generated<JobKind>;
  priority: Generated<number>;
  status: Generated<JobStatus>;
  attempts: Generated<number>;
  max_attempts: Generated<number>;
  run_after: Generated<Date>;
  locked_at: Date | null;
  locked_by: string | null;
  last_attempt_at: Date | null;
  last_error_code: string | null;
  last_error_message: string | null;
  re_evaluation_id: string | null;
  created_at: Generated<Date>;
  completed_at: Date | null;
}

export type ReEvaluationStatus = 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export interface ExamReEvaluationsTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  answer_key_version: number;
  reason: string;
  scope: 'ALL_ATTEMPTS' | 'AFFECTED_QUESTIONS';
  question_ids: string[] | null;
  requested_by: string | null;
  requested_at: Generated<Date>;
  attempts_queued: Generated<number>;
  status: Generated<ReEvaluationStatus>;
  completed_count: Generated<number>;
  failed_count: Generated<number>;
  completed_at: Date | null;
}

export interface ExamEvaluationsTable {
  id: Generated<string>;
  organization_id: string;
  attempt_id: string;
  exam_id: string;
  student_id: string;
  school_id: string | null;
  category_id: string | null;
  answer_key_version: number;
  evaluation_version: number;
  status: Generated<'PROCESSING' | 'COMPLETED' | 'FAILED'>;
  is_active: Generated<boolean>;
  maximum_marks: Numeric;
  score: Numeric;
  percentage: Numeric;
  correct_count: Generated<number>;
  incorrect_count: Generated<number>;
  unanswered_count: Generated<number>;
  attempted_count: Generated<number>;
  result: 'PASS' | 'FAIL';
  qualification_status: QualificationStatus;
  next_level_code: string | null;
  warnings: ColumnType<string[], string | undefined, string>;
  config_snapshot: ColumnType<Record<string, unknown>, string | undefined, string>;
  evaluated_at: Generated<Date>;
  created_at: Generated<Date>;
}

export interface ExamEvaluationQuestionsTable {
  evaluation_id: string;
  question_id: string;
  position: number;
  section_position: number;
  question_type: string;
  student_answer: Json<unknown> | null;
  correct_answer_reference: Json<unknown> | null;
  is_correct: boolean | null;
  marks_awarded: Numeric;
  negative_marks: Numeric;
  final_marks: Numeric;
}

export interface ExamEvaluationSectionsTable {
  evaluation_id: string;
  section_position: number;
  section_name: string;
  maximum_marks: Numeric;
  score: Numeric;
  percentage: Numeric;
  total_questions: number;
  attempted_count: number;
  correct_count: number;
  incorrect_count: number;
  unanswered_count: number;
}

export interface ExamRankingRunsTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  status: Generated<'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED'>;
  population: Generated<number>;
  percentile_method: Generated<string>;
  triggered_by: Generated<'SYSTEM' | 'ADMIN'>;
  requested_by: string | null;
  error: string | null;
  queued_at: Generated<Date>;
  started_at: Date | null;
  completed_at: Date | null;
}

export interface ExamRankingsTable {
  evaluation_id: string;
  exam_id: string;
  category_id: string | null;
  school_id: string | null;
  overall_rank: number;
  overall_total: number;
  category_rank: number | null;
  category_total: number | null;
  school_rank: number | null;
  school_total: number | null;
  percentile: Numeric;
  ranking_run_id: string | null;
  computed_at: Generated<Date>;
}

/**
 * `exam_section_statistics` (migration 202612170001): the anonymous average and top score of each
 * section over an exam's ranking population, rewritten with every ranking run.
 */
export interface ExamSectionStatisticsTable {
  exam_id: string;
  section_position: number;
  population: number;
  average_score: Numeric;
  top_score: Numeric;
  ranking_run_id: string | null;
  computed_at: Generated<Date>;
}

export interface ExamEvaluationAuditTable {
  id: Generated<string>;
  attempt_id: string;
  exam_id: string;
  re_evaluation_id: string | null;
  old_evaluation_version: number;
  new_evaluation_version: number;
  old_score: Numeric;
  new_score: Numeric;
  old_result: string;
  new_result: string;
  old_qualification: string | null;
  new_qualification: string | null;
  answer_key_version: number;
  reason: string;
  performed_by: string | null;
  performed_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    exam_evaluation_jobs: ExamEvaluationJobsTable;
    exam_re_evaluations: ExamReEvaluationsTable;
    exam_evaluations: ExamEvaluationsTable;
    exam_evaluation_questions: ExamEvaluationQuestionsTable;
    exam_evaluation_sections: ExamEvaluationSectionsTable;
    exam_ranking_runs: ExamRankingRunsTable;
    exam_rankings: ExamRankingsTable;
    exam_section_statistics: ExamSectionStatisticsTable;
    exam_evaluation_audit: ExamEvaluationAuditTable;
  }
}
