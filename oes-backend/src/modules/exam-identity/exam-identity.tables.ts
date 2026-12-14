import type { ColumnType, Generated } from 'kysely';

import type {
  EvidenceType,
  ReviewStatus,
  VerificationReason,
  VerificationStatus,
} from './exam-identity.rules.js';

type NullableNumeric = ColumnType<string | null, string | number | null, string | number | null>;

/**
 * `exam_identity_verifications` (migration 202612170001): the authoritative pre-exam identity
 * verification of a student for one exam sitting. `attempt_id` is null until `POST /start`
 * creates the attempt and links it.
 */
export interface ExamIdentityVerificationsTable {
  id: Generated<string>;
  organization_id: string;
  student_id: string;
  exam_id: string;
  attempt_id: string | null;
  status: Generated<VerificationStatus>;
  reason: VerificationReason | null;
  face_match_score: NullableNumeric;
  threshold: NullableNumeric;
  provider: string | null;
  selfie_submissions: Generated<number>;
  id_card_submissions: Generated<number>;
  in_progress_since: Date | null;
  completed_at: Date | null;
  review_status: Generated<ReviewStatus>;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  review_note: string | null;
  retention_until: Date;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * `exam_identity_evidence` (migration 202612170001): an image the student submitted. The bytes
 * live in private object storage under `storage_key`; they are never returned to the student.
 */
export interface ExamIdentityEvidenceTable {
  id: Generated<string>;
  organization_id: string;
  verification_id: string;
  evidence_type: EvidenceType;
  submission_id: string;
  storage_key: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  document_status: Generated<'NOT_APPLICABLE' | 'NOT_VERIFIED' | 'VERIFIED' | 'REJECTED'>;
  captured_at: Date;
  retention_until: Date;
  purged_at: Date | null;
  created_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    exam_identity_verifications: ExamIdentityVerificationsTable;
    exam_identity_evidence: ExamIdentityEvidenceTable;
  }
}
