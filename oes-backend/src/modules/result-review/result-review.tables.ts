import type { ColumnType, Generated } from 'kysely';

// `results` is declared by the student-dashboard module; this module adds its review columns.
import type {} from '../student-dashboard/student-dashboard.tables.js';

/**
 * Tables of result review and publication (migration 202612220001, docs/result-review-api.md).
 * Reads of other modules' tables (attempts, evaluations, proctoring events) are raw SQL in the
 * repository; only the tables this module owns are declared here.
 */

export const REVIEW_DECISIONS = ['APPROVE', 'WITHHOLD', 'DISQUALIFY'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

/** The decision stored on `results.review_status`; null = no decision taken. */
export const STORED_REVIEW_STATUSES = ['APPROVED', 'WITHHELD', 'DISQUALIFIED'] as const;
export type StoredReviewStatus = (typeof STORED_REVIEW_STATUSES)[number];

export const PUBLICATION_SCOPES = ['ALL', 'CATEGORY'] as const;
export type PublicationScope = (typeof PUBLICATION_SCOPES)[number];

export const PUBLICATION_STATUSES = [
  'SCHEDULED',
  'PROCESSING',
  'PUBLISHED',
  'FAILED',
  'CANCELLED',
] as const;
export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];

export const LEADERBOARD_STEP_STATUSES = ['PENDING', 'PUBLISHED', 'SKIPPED', 'FAILED'] as const;
export type LeaderboardStepStatus = (typeof LEADERBOARD_STEP_STATUSES)[number];

export interface ResultPublicationsTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  publication_version: number | null;
  scope: PublicationScope;
  category_ids: ColumnType<string[], string[] | undefined, string[]>;
  status: PublicationStatus;
  scheduled_at: Date | null;
  published_at: Date | null;
  requested_by: string | null;
  published_by: string | null;
  cancelled_by: string | null;
  cancelled_at: Date | null;
  eligible_count: Generated<number>;
  published_count: Generated<number>;
  withheld_count: Generated<number>;
  disqualified_count: Generated<number>;
  failure_code: string | null;
  failure_message: string | null;
  locked_at: Date | null;
  leaderboard_status: Generated<LeaderboardStepStatus>;
  leaderboard_version: number | null;
  leaderboard_message: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ResultPublicationItemsTable {
  publication_id: string;
  result_id: string;
  organization_id: string;
  exam_id: string;
  attempt_id: string;
  student_id: string;
  published_at: Date;
  notified_at: Date | null;
  notify_attempts: Generated<number>;
}

export interface ResultReviewsTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  attempt_id: string;
  result_id: string;
  reviewer_id: string;
  decision: ReviewDecision;
  reason: string | null;
  previous_status: string;
  new_status: string;
  population_changed: Generated<boolean>;
  created_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    result_publications: ResultPublicationsTable;
    result_publication_items: ResultPublicationItemsTable;
    result_reviews: ResultReviewsTable;
  }
}
