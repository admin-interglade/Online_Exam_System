import type { ColumnType, Generated } from 'kysely';

export const PREWARM_STATUSES = ['PENDING', 'RUNNING', 'READY', 'INCOMPLETE', 'FAILED'] as const;
export type PrewarmStatus = (typeof PREWARM_STATUSES)[number];

/** Why a run is not READY (stored in `failure_reason`). */
export type PrewarmFailureReason =
  | 'EXAM_NOT_READY'
  | 'PAPERS_MISSING'
  | 'CACHE_DISABLED'
  | 'CACHE_UNAVAILABLE'
  | 'PAPER_VERSION_CHANGED'
  | 'ERROR';

type BigCount = ColumnType<string, string | number | undefined, string | number>;

/**
 * `exam_cache_prewarm_runs` (migration 202612170001, docs/caching.md "Pre-warming"): one run per
 * exam and paper version, claimed by one worker at a time through `lease_until`.
 */
export interface ExamCachePrewarmRunsTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  paper_version: number;
  status: Generated<PrewarmStatus>;
  expected_papers: Generated<number>;
  generated_papers: Generated<number>;
  cached_papers: Generated<number>;
  failed_papers: Generated<number>;
  payload_bytes: BigCount;
  redis_used_memory_bytes: ColumnType<
    string | null,
    string | number | null | undefined,
    string | number | null
  >;
  failure_reason: PrewarmFailureReason | null;
  /** Failure counts by reason (no student identifiers or personal data). */
  failures: ColumnType<{ reason: string; count: number }[], string | undefined, string>;
  attempt_count: Generated<number>;
  lease_until: Date | null;
  next_attempt_at: Generated<Date>;
  requested_by: string | null;
  started_at: Date | null;
  finished_at: Date | null;
  duration_ms: number | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    exam_cache_prewarm_runs: ExamCachePrewarmRunsTable;
  }
}
