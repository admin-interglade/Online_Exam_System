import type { Generated } from 'kysely';

/**
 * Kysely types for the re-attempt tables (migration 202612190001, docs/reattempt-api.md).
 * `exam_registrations` (new columns) is declared by the payments module and
 * `exam_attempts.question_selection` by the exams module.
 */

export const ELIGIBILITY_CYCLE_MODES = ['NEXT_CYCLE', 'ANY_UPCOMING_CYCLE'] as const;
export type EligibilityCycleMode = (typeof ELIGIBILITY_CYCLE_MODES)[number];

export const QUESTION_REUSE_POLICIES = ['EXCLUDE_PREVIOUSLY_SEEN', 'ALLOW_REUSE'] as const;
export type QuestionReusePolicy = (typeof QUESTION_REUSE_POLICIES)[number];

export const REUSE_FALLBACKS = ['STRICT_EXCLUSION', 'ALLOW_LIMITED_REUSE'] as const;
export type ReuseFallback = (typeof REUSE_FALLBACKS)[number];

/** `exam_reattempt_rules`: versioned, never updated in place (`effective_to` closes a version). */
export interface ExamReattemptRulesTable {
  id: Generated<string>;
  organization_id: string;
  exam_level_id: string;
  exam_id: string | null;
  version: number;
  max_attempts: number;
  cooling_period_days: number;
  minimum_gap_days: number;
  eligibility_cycle_mode: EligibilityCycleMode;
  /** numeric(12,2): pg returns a string. */
  reattempt_fee: string;
  free_reattempt: boolean;
  question_reuse_policy: QuestionReusePolicy;
  reuse_fallback: ReuseFallback;
  limited_reuse_count: number;
  auto_eligible_after_fail: boolean;
  effective_from: Generated<Date>;
  effective_to: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

/** `exam_reattempt_grants`: an administrator's approval for rules without automatic eligibility. */
export interface ExamReattemptGrantsTable {
  id: Generated<string>;
  organization_id: string;
  student_id: string;
  exam_level_id: string;
  granted_by: string | null;
  granted_at: Generated<Date>;
  reason: string | null;
  revoked_at: Date | null;
  revoked_by: string | null;
  revoke_reason: string | null;
}

/** `student_question_exposures`: a question delivered to a student when an attempt started. */
export interface StudentQuestionExposuresTable {
  id: Generated<string>;
  organization_id: string;
  student_id: string;
  exam_id: string;
  attempt_id: string;
  question_id: string;
  section_id: string | null;
  section_name: string | null;
  exam_level_id: string;
  exposure_number: number;
  exposed_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    exam_reattempt_rules: ExamReattemptRulesTable;
    exam_reattempt_grants: ExamReattemptGrantsTable;
    student_question_exposures: StudentQuestionExposuresTable;
  }
}
