import type { ColumnType, Generated } from 'kysely';

/** `numeric` comes back from pg as a string. */
type Numeric = ColumnType<string, string | number, string | number>;
type NullableNumeric = ColumnType<
  string | null,
  string | number | null | undefined,
  string | number | null
>;
type Json<T> = ColumnType<T, string, string>;

export const PLAN_STATUSES = ['ACTIVE', 'COMPLETED', 'SUPERSEDED', 'CANCELLED'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export type TopicPriority = 'HIGH' | 'MEDIUM';
export type TopicStatus = 'IN_PROGRESS' | 'ACHIEVED';
export type MaterialStatus = 'RECOMMENDED' | 'STARTED' | 'COMPLETED' | 'REPLACED';
export type PracticeStatus = 'RECOMMENDED' | 'IN_PROGRESS' | 'COMPLETED';
export type TestDifficulty = 'EASY' | 'MEDIUM' | 'HARD';
export type PracticeScope = 'TOPIC' | 'SECTION' | 'CATEGORY';
export type ActivityType = 'OPENED' | 'STARTED' | 'PROGRESS' | 'COMPLETED';

/** `student_improvement_plans` (migration 202612180001): unique per student and source attempt. */
export interface StudentImprovementPlansTable {
  id: Generated<string>;
  organization_id: string;
  student_id: string;
  source_attempt_id: string;
  source_exam_id: string;
  exam_level_id: string;
  plan_version: number;
  status: Generated<PlanStatus>;
  overall_score: Numeric;
  target_score: Numeric;
  strengths: Json<{ sectionName: string; scorePercentage: number }[]>;
  config_snapshot: Json<Record<string, unknown>>;
  source_published_at: Date | null;
  note: string | null;
  generated_at: Generated<Date>;
  last_refreshed_at: Date | null;
  revision: Generated<number>;
  refresh_progress_count: Generated<number>;
  refresh_completed_materials: Generated<number>;
  notified_at: Date | null;
  milestone_notified: Generated<number>;
  completed_at: Date | null;
  superseded_at: Date | null;
  cancelled_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** `student_improvement_topics`: a section, or a topic inside one, the student should strengthen. */
export interface StudentImprovementTopicsTable {
  id: Generated<string>;
  plan_id: string;
  source_key: string;
  section_id: string | null;
  topic_id: string | null;
  section_name: string;
  topic_name: string;
  is_section_level: Generated<boolean>;
  previous_score: Numeric;
  current_score: NullableNumeric;
  priority: TopicPriority;
  status: Generated<TopicStatus>;
  sort_order: Generated<number>;
  achieved_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** `improvement_plan_materials`: unique per plan and material. */
export interface ImprovementPlanMaterialsTable {
  id: Generated<string>;
  plan_id: string;
  topic_row_id: string;
  material_id: string;
  recommendation_priority: number;
  recommendation_reason: string;
  status: Generated<MaterialStatus>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** `improvement_plan_practice_tests`: its id is the API's `practiceTestId`. */
export interface ImprovementPlanPracticeTestsTable {
  id: Generated<string>;
  plan_id: string;
  topic_row_id: string;
  title: string;
  difficulty: TestDifficulty;
  scope: PracticeScope;
  pool_filter: Json<{
    topics?: string[];
    subject?: string | null;
    difficulty?: TestDifficulty | null;
  }>;
  question_count: number;
  duration_minutes: number;
  recommendation_priority: number;
  status: Generated<PracticeStatus>;
  completed_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** `student_material_activity`: `activity_type` is the highest state the student reached. */
export interface StudentMaterialActivityTable {
  id: Generated<string>;
  student_id: string;
  material_id: string;
  plan_id: string;
  activity_type: ActivityType;
  progress_percentage: Generated<number>;
  opened_at: Date | null;
  started_at: Date | null;
  completed_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** `student_practice_progress`: one row per evaluated practice attempt of a plan test. */
export interface StudentPracticeProgressTable {
  id: Generated<string>;
  student_id: string;
  practice_test_id: string;
  attempt_id: string;
  plan_id: string;
  topic_row_id: string;
  score: Numeric;
  percentage: Numeric;
  completed_at: Date;
  created_at: Generated<Date>;
}

export interface StudentImprovementPlanSnapshotsTable {
  id: Generated<string>;
  plan_id: string;
  revision: number;
  payload: Json<Record<string, unknown>>;
  created_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    student_improvement_plans: StudentImprovementPlansTable;
    student_improvement_topics: StudentImprovementTopicsTable;
    improvement_plan_materials: ImprovementPlanMaterialsTable;
    improvement_plan_practice_tests: ImprovementPlanPracticeTestsTable;
    student_material_activity: StudentMaterialActivityTable;
    student_practice_progress: StudentPracticeProgressTable;
    student_improvement_plan_snapshots: StudentImprovementPlanSnapshotsTable;
  }
}
