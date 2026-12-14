import type { ColumnType, Generated } from 'kysely';

/** Kysely types of the certificate tables (migration 202612180001, docs/certificates-api.md). */

type Json<T> = ColumnType<T, string, string>;

export const CERTIFICATE_TYPES = [
  'PARTICIPATION',
  'LEVEL_1_QUALIFIED',
  'LEVEL_2_QUALIFIED',
  'LEVEL_3_WINNER',
  'LEVEL_3_MERIT',
] as const;
export type CertificateType = (typeof CERTIFICATE_TYPES)[number];

export const CERTIFICATE_STATUSES = ['GENERATING', 'ISSUED', 'REVOKED', 'SUPERSEDED'] as const;
export type CertificateStatus = (typeof CERTIFICATE_STATUSES)[number];

export const TEMPLATE_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];

export const JOB_STATUSES = ['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'DEAD'] as const;
export type GenerationJobStatus = (typeof JOB_STATUSES)[number];

export interface CertificateTemplatesTable {
  id: Generated<string>;
  organization_id: string;
  family_id: string;
  version: number;
  is_latest: Generated<boolean>;
  name: string;
  certificate_type: CertificateType;
  exam_level: string;
  configuration: Json<Record<string, unknown>>;
  status: Generated<TemplateStatus>;
  created_by: string | null;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CertificatesTable {
  id: Generated<string>;
  organization_id: string;
  certificate_number: string;
  student_id: string;
  exam_id: string;
  attempt_id: string;
  evaluation_id: string;
  result_version: number;
  revision: Generated<number>;
  certificate_type: CertificateType;
  exam_level: string;
  exam_cycle: string | null;
  template_id: string | null;
  template_version: number | null;
  status: Generated<CertificateStatus>;
  snapshot: Json<Record<string, unknown>>;
  storage_key: string | null;
  content_sha256: string | null;
  issued_at: Date | null;
  revoked_at: Date | null;
  revoked_by: string | null;
  revocation_reason: string | null;
  supersedes_id: string | null;
  superseded_by_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CertificateGenerationJobsTable {
  id: Generated<string>;
  certificate_id: string;
  status: Generated<GenerationJobStatus>;
  attempt_count: Generated<number>;
  max_attempts: Generated<number>;
  error_message: string | null;
  next_run_at: Generated<Date>;
  locked_at: Date | null;
  started_at: Date | null;
  completed_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CertificateEventsTable {
  id: Generated<string>;
  certificate_id: string;
  event: string;
  actor_id: string | null;
  reason: string | null;
  metadata: ColumnType<Record<string, unknown>, string | undefined, string>;
  created_at: Generated<Date>;
}

export interface CertificateResultChecksTable {
  evaluation_id: string;
  certificates_created: Generated<number>;
  checked_at: Generated<Date>;
}

export interface ScorecardsTable {
  id: Generated<string>;
  organization_id: string;
  attempt_id: string;
  student_id: string;
  evaluation_id: string;
  result_version: number;
  scorecard_number: string;
  storage_key: string | null;
  generated_at: Date | null;
  created_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    certificate_templates: CertificateTemplatesTable;
    certificates: CertificatesTable;
    certificate_generation_jobs: CertificateGenerationJobsTable;
    certificate_events: CertificateEventsTable;
    certificate_result_checks: CertificateResultChecksTable;
    scorecards: ScorecardsTable;
  }
}
