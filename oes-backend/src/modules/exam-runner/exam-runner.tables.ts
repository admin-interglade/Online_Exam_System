import type { ColumnType, Generated } from 'kysely';

type Numeric = ColumnType<string, string | number, string | number>;

/**
 * `exam_attempt_questions` (migration 202612120001): the questions an attempt was composed of
 * when it started. The exam runner reads it for every request.
 */
export interface ExamAttemptQuestionsTable {
  attempt_id: string;
  question_id: string;
  position: number;
  section_position: number;
  section_name: string;
  marks: Numeric;
  negative_marks: Numeric;
  visited_at: Date | null;
  created_at: Generated<Date>;
}

/**
 * `exam_attempt_sessions` (migration 202612130001): a browser tab/profile that opened the
 * attempt. At most one is ACTIVE; resuming from elsewhere replaces it.
 */
export interface ExamAttemptSessionsTable {
  id: Generated<string>;
  attempt_id: string;
  student_id: string;
  session_id: string;
  status: Generated<'ACTIVE' | 'ENDED' | 'REPLACED'>;
  started_at: Generated<Date>;
  last_heartbeat_at: Generated<Date>;
  ended_at: Date | null;
  ip: string | null;
  user_agent: string | null;
}

export type SubmissionType = 'MANUAL' | 'TIMEOUT' | 'PROCTOR_FORCED';

/**
 * `exam_submissions` (migration 202612140001): the one final submission of an attempt (unique
 * `attempt_id`), with how it happened and who did it.
 */
export interface ExamSubmissionsTable {
  id: Generated<string>;
  organization_id: string;
  attempt_id: string;
  student_id: string;
  submission_type: SubmissionType;
  submitted_at: Date;
  receipt_number: string;
  actor_type: 'STUDENT' | 'SYSTEM' | 'PROCTOR';
  actor_id: string | null;
  reason: string | null;
  answered_count: number;
  unanswered_count: number;
  marked_count: number;
  created_at: Generated<Date>;
}

/** `exam_submission_receipts`: the receipt of a submission (one each, unique number). */
export interface ExamSubmissionReceiptsTable {
  id: Generated<string>;
  submission_id: string;
  receipt_number: string;
  generated_at: Generated<Date>;
  document_url: string | null;
}

/** `exam_submission_idempotency`: the stored response of a keyed submit / force-submit. */
export interface ExamSubmissionIdempotencyTable {
  idempotency_key: string;
  attempt_id: string;
  submission_id: string;
  request_type: 'SUBMIT' | 'FORCE_SUBMIT';
  response_payload: ColumnType<unknown, string, string>;
  created_at: Generated<Date>;
}

/** `exam_questions` (migration 202612020008): the questions an exam uses, in order. */
export interface ExamQuestionsTable {
  exam_id: string;
  question_id: string;
  position: number;
  section: string | null;
  marks: Numeric;
  negative_marks: Numeric;
  created_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    exam_attempt_questions: ExamAttemptQuestionsTable;
    exam_attempt_sessions: ExamAttemptSessionsTable;
    exam_submissions: ExamSubmissionsTable;
    exam_submission_receipts: ExamSubmissionReceiptsTable;
    exam_submission_idempotency: ExamSubmissionIdempotencyTable;
    exam_questions: ExamQuestionsTable;
  }
}
