import type { Generated } from 'kysely';

export const ELIGIBILITY_STATUSES = [
  'PENDING',
  'ELIGIBLE',
  'NOT_ELIGIBLE',
  'EXPIRED',
  'USED',
] as const;
export type EligibilityStatus = (typeof ELIGIBILITY_STATUSES)[number];

export type EligibilityOrigin = 'QUALIFICATION' | 'ADMIN';

/**
 * `exam_level_eligibilities` (migration 202612160001, docs/level-eligibility-api.md): a student's
 * right to sit one exam of the next level. Unique per student and target exam. `EXPIRED` is never
 * stored: it is derived from `expires_at` when read.
 */
export interface ExamLevelEligibilitiesTable {
  id: Generated<string>;
  organization_id: string;
  student_id: string;
  source_exam_id: string | null;
  source_attempt_id: string | null;
  source_level_id: string | null;
  target_exam_id: string;
  target_level_id: string;
  status: Generated<EligibilityStatus>;
  origin: Generated<EligibilityOrigin>;
  qualified_at: Date | null;
  published_at: Date | null;
  expires_at: Date | null;
  notified_at: Date | null;
  reason: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    exam_level_eligibilities: ExamLevelEligibilitiesTable;
  }
}
