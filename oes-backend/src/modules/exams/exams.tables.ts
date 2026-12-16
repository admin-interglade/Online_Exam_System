import type { ColumnType, Generated, Selectable } from 'kysely';

/** `exam_levels` (migration 202612020008). */
export interface ExamLevelsTable {
  id: Generated<string>;
  organization_id: string;
  code: string;
  name: string;
  sequence: number;
  description: string | null;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

/** `CANCELLED` is added by migration 202612090002; `SCHEDULED` is legacy and never written. */
export const EXAM_STATUSES = [
  'DRAFT',
  'SCHEDULED',
  'PUBLISHED',
  'CLOSED',
  'ARCHIVED',
  'CANCELLED',
] as const;
export type ExamStatus = (typeof EXAM_STATUSES)[number];

/** `exams` (migration 202612020008). Money and marks are `numeric`: pg returns them as strings. */
export interface ExamsTable {
  id: Generated<string>;
  organization_id: string;
  category_id: string;
  exam_level_id: string;
  code: string;
  title: string;
  description: string | null;
  status: Generated<ExamStatus>;
  registration_opens_at: Date | null;
  registration_closes_at: Date | null;
  starts_at: Date | null;
  ends_at: Date | null;
  duration_minutes: number;
  total_marks: ColumnType<string, string | number, string | number>;
  pass_marks: ColumnType<string | null, string | number | null, string | number | null>;
  fee_amount: ColumnType<string, string | number | undefined, string | number>;
  currency: Generated<string>;
  /** Optional age limits of this exam, both set or both null (migration 202612070001). */
  age_min: Generated<number | null>;
  age_max: Generated<number | null>;
  /** The exam template version this exam follows (migration 202612090001); null when none. */
  template_version_id: Generated<string | null>;
  /** Bumped by a re-evaluation (migration 202612150001): part of the evaluation job key. */
  answer_key_version: Generated<number>;
  /** An exam of level 2+ may charge an exam fee before the first attempt (migration 202612160001). */
  fee_required_for_first_attempt: Generated<boolean>;
  /** Exam scheduling (migration 202612090002, ADR 0021). */
  allocation_mode: Generated<'ADMIN_ASSIGNED' | 'SELF_SELECT'>;
  cancelled_at: Generated<Date | null>;
  cancelled_by: Generated<string | null>;
  cancel_reason: Generated<string | null>;
  max_attempts: Generated<number>;
  /**
   * Cache versions (migration 202612170001, docs/caching.md), maintained by database triggers:
   * never written by the application. They are part of the exam's cache keys.
   */
  config_version: Generated<number>;
  paper_version: Generated<number>;
  /** Whether phones may take this exam (migration 202612260001); tablets are never restricted. */
  mobile_exam_allowed: Generated<boolean>;
  shuffle_questions: Generated<boolean>;
  shuffle_options: Generated<boolean>;
  proctoring_enabled: Generated<boolean>;
  snapshot_interval_seconds: number | null;
  settings: ColumnType<Record<string, unknown>, string | undefined, string>;
  published_at: Date | null;
  published_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export type ExamRow = Selectable<ExamsTable>;

export const EXAM_ATTEMPT_STATUSES = [
  'IN_PROGRESS',
  'SUBMITTED',
  'AUTO_SUBMITTED',
  'FORCED_SUBMITTED',
  'ABANDONED',
  'DISQUALIFIED',
] as const;
export type ExamAttemptStatus = (typeof EXAM_ATTEMPT_STATUSES)[number];

/** `exam_attempts` (migration 202612020009): one sitting of an exam by a student. */
export interface ExamAttemptsTable {
  id: Generated<string>;
  organization_id: string;
  school_id: string | null;
  exam_id: string;
  /** `student_profiles.user_id`, i.e. the student's user id. */
  student_id: string;
  registration_id: string;
  attempt_number: number;
  status: Generated<ExamAttemptStatus>;
  started_at: Generated<Date>;
  /** Hard deadline: started_at + duration, capped by the exam window. */
  expires_at: Date;
  submitted_at: Date | null;
  question_order: string[] | null;
  ip: string | null;
  user_agent: string | null;
  disqualified_reason: string | null;
  /** Exam runner (migration 202612120001): highest section entered, activity, how submitted. */
  current_section_position: Generated<number>;
  last_activity_at: Date | null;
  submission_type: 'MANUAL' | 'TIMEOUT' | 'PROCTOR_FORCED' | null;
  /** Answer recovery (migration 202612130001): resume policy captured at start and its use. */
  resume_count: Generated<number>;
  max_resumes: number | null;
  resume_policy: ColumnType<
    Record<string, unknown> | null,
    string | null | undefined,
    string | null
  >;
  last_resumed_at: Date | null;
  active_session_id: string | null;
  /** Exam submission (migration 202612140001): proctoring policy captured at start, forced submit. */
  proctoring_policy: ColumnType<
    Record<string, unknown> | null,
    string | null | undefined,
    string | null
  >;
  forced_reason: string | null;
  forced_by: string | null;
  forced_at: Date | null;
  /** The rules captured at start (migration 202612160001, docs/level-eligibility-api.md). */
  rules_snapshot: ColumnType<
    Record<string, unknown> | null,
    string | null | undefined,
    string | null
  >;
  /** The immutable paper the attempt uses (migration 202612170001); null for older attempts. */
  paper_snapshot_id: Generated<string | null>;
  /** How the questions were selected (migration 202612190001, docs/reattempt-api.md, decision 9). */
  question_selection: ColumnType<
    Record<string, unknown> | null,
    string | null | undefined,
    string | null
  >;
  concurrent_session_policy: Generated<string | null>;
  device_fingerprint: Generated<string | null>;
  /** Violation rules (migration 202612210001, docs/proctoring-rules-api.md): captured at start. */
  violation_rules: ColumnType<
    Record<string, unknown> | null,
    string | null | undefined,
    string | null
  >;
  /** 100 down to 0 (numeric: a string when read). */
  integrity_score: ColumnType<string, number | undefined, number>;
  proctoring_review_status: Generated<'NONE' | 'FLAGGED'>;
  flagged_at: Date | null;
  /** Set while the attempt is paused by a rule; the deadline moves by the paused time on resume. */
  paused_at: Date | null;
  pause_reason: string | null;
  pause_count: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    exam_levels: ExamLevelsTable;
    exams: ExamsTable;
    exam_attempts: ExamAttemptsTable;
  }
}
