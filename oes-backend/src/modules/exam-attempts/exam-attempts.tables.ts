import type { ColumnType, Generated } from 'kysely';

/**
 * `exam_consents` (migration 202612110001, ADR 0022): the consent a student recorded for one
 * exam and consent version. The accepted time is the server's.
 */
export interface ExamConsentsTable {
  id: Generated<string>;
  organization_id: string;
  student_id: string;
  exam_id: string;
  consent_version: string;
  accepted_at: Generated<Date>;
  ip: string | null;
  created_at: Generated<Date>;
}

/**
 * `exam_system_checks` (migration 202612110002): what the browser reported when the student ran
 * the pre-exam system check. Advisory only: the server cannot verify it and never uses it to
 * authorize anything.
 */
export interface ExamSystemChecksTable {
  id: Generated<string>;
  organization_id: string;
  student_id: string;
  exam_id: string;
  check_session_id: string;
  overall_status: 'PASSED' | 'WARNING' | 'FAILED';
  /** The results as sent (jsonb: written as JSON text, read back as the parsed value). */
  results: ColumnType<unknown, string, string>;
  ip: string | null;
  user_agent: string | null;
  created_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    exam_consents: ExamConsentsTable;
    exam_system_checks: ExamSystemChecksTable;
  }
}
