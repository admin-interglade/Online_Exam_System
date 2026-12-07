import type { ColumnType, Generated } from 'kysely';

/**
 * Kysely types for the tables the dashboard READS. They are declared here, with the module that
 * needs them; a module that later owns one of these tables (registrations, payments, results)
 * should take the declaration over. (`exam_attempts` is declared by the exams module.) Money and percentages are `numeric`: pg returns strings.
 */
type Numeric = ColumnType<string, string | number, string | number>;
type NullableNumeric = ColumnType<string | null, string | number | null, string | number | null>;

export interface ExamRegistrationsTable {
  id: Generated<string>;
  organization_id: string;
  school_id: string | null;
  exam_id: string;
  student_id: string;
  status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED';
  created_at: Generated<Date>;
}

export interface ResultsTable {
  id: Generated<string>;
  exam_id: string;
  student_id: string;
  percentage: Numeric;
  rank: number | null;
  outcome: 'PASS' | 'FAIL' | 'DISQUALIFIED';
  status: 'PROVISIONAL' | 'PUBLISHED' | 'WITHHELD';
  published_at: Date | null;
}

export interface PaymentsTable {
  id: Generated<string>;
  student_id: string;
  purpose: 'REGISTRATION_FEE' | 'EXAM_FEE';
  amount: Numeric;
  currency: string;
  status:
    | 'CREATED'
    | 'PENDING'
    | 'SUCCEEDED'
    | 'FAILED'
    | 'CANCELLED'
    | 'PARTIALLY_REFUNDED'
    | 'REFUNDED';
  created_at: Generated<Date>;
}

export interface StudyMaterialsTable {
  id: Generated<string>;
  organization_id: string;
  school_id: string | null;
  category_id: string | null;
  exam_level_id: string | null;
  exam_id: string | null;
  title: string;
  description: string | null;
  material_type: 'PDF' | 'DOCUMENT' | 'VIDEO' | 'IMAGE' | 'LINK';
  external_url: string | null;
  is_published: boolean;
  published_at: Date | null;
}

/**
 * `practice_attempts` (migrations 202612030004 and 202612070003). One practice-test sitting; it
 * counts toward the daily limit once created. The practice-tests module owns the writes.
 */
export interface PracticeAttemptsTable {
  id: Generated<string>;
  organization_id: string;
  school_id: string | null;
  student_id: string;
  exam_level_id: string | null;
  category_id: string | null;
  test_type: Generated<string>;
  title: string | null;
  status: Generated<'CREATED' | 'IN_PROGRESS' | 'COMPLETED' | 'EXPIRED' | 'ABANDONED'>;
  started_at: Generated<Date>;
  completed_at: Date | null;
  total_questions: number | null;
  correct_count: number | null;
  score_percentage: NullableNumeric;
  duration_seconds: number | null;
  time_per_question_seconds: number | null;
  proctoring_enabled: Generated<boolean>;
  current_question_index: Generated<number>;
  began_at: Date | null;
  expires_at: Date | null;
  question_started_at: Date | null;
  time_taken_seconds: number | null;
  answered_count: number | null;
  auto_submitted: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** `announcements` (migration 202612030001): addressed to an audience, no per-user read state. */
export interface AnnouncementsTable {
  id: Generated<string>;
  organization_id: string;
  school_id: string | null;
  audience_role: 'ALL' | 'STUDENT' | 'SCHOOL_ADMIN' | 'PORTAL_ADMIN' | 'ORGANIZATION_ADMIN';
  title: string;
  message: string;
  published_at: Date | null;
  expires_at: Date | null;
}

declare module '../../database/schema.js' {
  interface Database {
    exam_registrations: ExamRegistrationsTable;
    results: ResultsTable;
    payments: PaymentsTable;
    study_materials: StudyMaterialsTable;
    practice_attempts: PracticeAttemptsTable;
    announcements: AnnouncementsTable;
  }
}
