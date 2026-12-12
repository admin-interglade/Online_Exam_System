import type { ColumnType, Generated } from 'kysely';

/**
 * Kysely types of Level 3 attendance, results, ranking and certificates (migration 202612180001,
 * docs/level3-results-api.md). Reads of numeric columns go through the repository, which converts
 * them; dates are read as text there.
 */
type Numeric = ColumnType<string, string | number, string | number>;
type NullableNumeric = ColumnType<string | null, string | number | null, string | number | null>;
type Json<T> = ColumnType<T, string, string>;

export const ATTENDANCE_STATUSES = ['PENDING', 'PRESENT', 'ABSENT', 'CANCELLED'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
export type AttendanceMethod = 'QR_SCAN' | 'MANUAL';
export type TieBreaker = 'NONE' | 'LEVEL2_SCORE' | 'LEVEL2_RANK';
export type LeaderboardVisibility = 'NONE' | 'STUDENTS' | 'PUBLIC';
export type CertificateRule = 'QUALIFIED' | 'WINNERS_ONLY' | 'ALL_PARTICIPANTS';
export type PendingPolicy = 'MARK_ABSENT' | 'BLOCK';
export type RankingStatus = 'NOT_CALCULATED' | 'CALCULATED' | 'STALE';
export type ResultRowStatus = 'DRAFT' | 'FINALIZED' | 'PUBLISHED' | 'ABSENT';
export type FinalResult = 'QUALIFIED' | 'NOT_QUALIFIED' | 'ABSENT';
export type WinnerType = 'FIRST' | 'SECOND' | 'THIRD' | 'RUNNER_UP';
export type ImportStatus =
  'VALIDATION_COMPLETED' | 'VALIDATION_FAILED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
export type CertificateType = 'WINNER' | 'QUALIFIED' | 'PARTICIPATION';

export interface ImportRow {
  readonly row: number;
  readonly studentId: string;
  readonly allocationId: string;
  readonly score: number;
  readonly remarks: string | null;
}

export interface ImportError {
  readonly row: number;
  readonly field: string;
  readonly value: string | null;
  readonly message: string;
}

export interface Level3AttendanceTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  allocation_id: string;
  student_id: string;
  status: Generated<AttendanceStatus>;
  attendance_method: AttendanceMethod | null;
  check_in_time: Date | null;
  marked_by: string | null;
  marked_at: Date | null;
  reason: string | null;
  finalized_at: Date | null;
  finalized_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface Level3AttendanceHistoryTable {
  id: Generated<string>;
  attendance_id: string;
  previous_status: string | null;
  new_status: string;
  method: string | null;
  reason: string | null;
  correction: Generated<boolean>;
  changed_by: string | null;
  changed_at: Generated<Date>;
}

export interface Level3ResultConfigTable {
  exam_id: string;
  organization_id: string;
  maximum_marks: NullableNumeric;
  qualifying_percentage: NullableNumeric;
  result_entry_opens_at: Date | null;
  result_entry_closes_at: Date | null;
  tie_breaker: Generated<TieBreaker>;
  winner_count: Generated<number>;
  runner_up_count: Generated<number>;
  absent_policy: Generated<'EXCLUDE'>;
  pending_attendance_policy: Generated<PendingPolicy>;
  leaderboard_visibility: Generated<LeaderboardVisibility>;
  allow_partial_import: Generated<boolean>;
  certificate_types: Generated<CertificateRule>;
  ranking_status: Generated<RankingStatus>;
  ranking_version: Generated<number>;
  ranking_calculated_at: Date | null;
  results_finalized_at: Date | null;
  results_finalized_by: string | null;
  results_published_at: Date | null;
  results_published_by: string | null;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface Level3ResultImportsTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  uploaded_by: string | null;
  file_name: string;
  file_storage_key: string | null;
  total_rows: Generated<number>;
  valid_rows: Generated<number>;
  invalid_rows: Generated<number>;
  status: ImportStatus;
  rows: Json<ImportRow[]>;
  errors: Json<ImportError[]>;
  processed_count: Generated<number>;
  failed_count: Generated<number>;
  error_report_storage_key: string | null;
  created_at: Generated<Date>;
  confirmed_at: Date | null;
  completed_at: Date | null;
}

export interface Level3ResultsTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  student_id: string;
  allocation_id: string | null;
  maximum_marks: Numeric;
  score: NullableNumeric;
  percentage: NullableNumeric;
  result_status: ResultRowStatus;
  remarks: string | null;
  source: Generated<'MANUAL' | 'IMPORT' | 'SYSTEM'>;
  import_id: string | null;
  version: Generated<number>;
  entered_by: string | null;
  finalized_at: Date | null;
  published_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface Level3ResultHistoryTable {
  id: Generated<string>;
  result_id: string;
  version: number;
  action: 'ENTERED' | 'IMPORTED' | 'CORRECTED';
  previous_score: NullableNumeric;
  new_score: NullableNumeric;
  reason: string | null;
  import_id: string | null;
  changed_by: string | null;
  changed_at: Generated<Date>;
}

export interface Level3RankingsTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  student_id: string;
  result_id: string;
  ranking_version: number;
  rank: number | null;
  category_rank: number | null;
  school_rank: number | null;
  winner_type: WinnerType | null;
  result: FinalResult;
  category_id: string | null;
  school_id: string | null;
  created_at: Generated<Date>;
}

export interface Level3CertificatesTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  student_id: string;
  result_id: string | null;
  certificate_number: string;
  certificate_type: CertificateType;
  rank: number | null;
  winner_type: WinnerType | null;
  verification_token: string;
  issue_date: Generated<Date>;
  status: Generated<'ISSUED' | 'REVOKED'>;
  document_storage_key: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    level3_attendance: Level3AttendanceTable;
    level3_attendance_history: Level3AttendanceHistoryTable;
    level3_result_config: Level3ResultConfigTable;
    level3_result_imports: Level3ResultImportsTable;
    level3_results: Level3ResultsTable;
    level3_result_history: Level3ResultHistoryTable;
    level3_rankings: Level3RankingsTable;
    level3_certificates: Level3CertificatesTable;
  }
}
