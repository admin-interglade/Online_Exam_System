import type { ColumnType, Generated, Insertable, Selectable } from 'kysely';

import type {
  ProctoringPolicy,
  ResumePolicy,
  ScoringConfig,
  ViolationRules,
} from '../system-settings/index.js';

import type {
  NavigationMode,
  ProgressionType,
  TemplateType,
  VersionStatus,
} from './exam-templates.rules.js';

/** Tables owned by exam template management (migration 202612070004). */
export interface ExamTemplatesTable {
  id: Generated<string>;
  organization_id: string;
  /** Number of the newest version. */
  latest_version: Generated<number>;
  /** Number of the newest PUBLISHED version, or null while nothing is published. */
  published_version: number | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

type Numeric = ColumnType<string, string | number, string | number>;
type NullableNumeric = ColumnType<string | null, string | number | null, string | number | null>;

/** One complete configuration. Only a DRAFT version may be changed (enforced by a trigger). */
export interface ExamTemplateVersionsTable {
  id: Generated<string>;
  organization_id: string;
  template_id: string;
  version_number: number;
  status: Generated<VersionStatus>;
  name: string;
  category_id: string;
  exam_level_id: string;
  template_type: TemplateType;
  duration_minutes: number;
  navigation_mode: NavigationMode;
  negative_marking_enabled: boolean;
  negative_marks: NullableNumeric;
  overall_pass_percentage: NullableNumeric;
  progression_type: ProgressionType;
  progression_value: NullableNumeric;
  /** The stored validation result (JSON text in, parsed object out). */
  validation: ColumnType<unknown, string | null, string | null>;
  validated_at: Date | null;
  /** Resume policy of attempts of this version (JSON text in, parsed object out); null = default. */
  resume_policy: ColumnType<ResumePolicy | null, string | null | undefined, string | null>;
  /** Proctoring policy of attempts of this version (JSON text in, parsed object out); null = default. */
  proctoring_policy: ColumnType<ProctoringPolicy | null, string | null | undefined, string | null>;
  /** Violation rules of this version (JSON text in, parsed object out); null = the simple policy. */
  violation_rules: ColumnType<ViolationRules | null, string | null | undefined, string | null>;
  /** Scoring configuration of this version (JSON text in, parsed object out); null = defaults. */
  scoring_config: ColumnType<ScoringConfig | null, string | null | undefined, string | null>;
  published_at: Date | null;
  published_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export interface ExamTemplateSectionsTable {
  id: Generated<string>;
  version_id: string;
  position: number;
  name: string;
  question_count: number;
  topics: ColumnType<string[], string, string>;
  easy_count: number | null;
  medium_count: number | null;
  hard_count: number | null;
  marks_per_question: Numeric;
  duration_minutes: number | null;
  minimum_score: NullableNumeric;
  created_at: Generated<Date>;
}

export type ExamTemplateVersionRow = Selectable<ExamTemplateVersionsTable>;
export type ExamTemplateSectionRow = Selectable<ExamTemplateSectionsTable>;
export type NewExamTemplateVersionRow = Insertable<ExamTemplateVersionsTable>;
export type NewExamTemplateSectionRow = Insertable<ExamTemplateSectionsTable>;

declare module '../../database/schema.js' {
  interface Database {
    exam_templates: ExamTemplatesTable;
    exam_template_versions: ExamTemplateVersionsTable;
    exam_template_sections: ExamTemplateSectionsTable;
  }
}
