import type { ColumnType, Generated } from 'kysely';

/** Kysely types of the leaderboard tables (migration 202612200001, docs/leaderboard-api.md). */

type Json<T> = ColumnType<T, string, string>;
type Numeric = ColumnType<string, string | number, string | number>;

export const SNAPSHOT_STATUSES = [
  'CALCULATING',
  'COMPLETED',
  'FAILED',
  'PUBLISHED',
  'SUPERSEDED',
] as const;
export type SnapshotStatus = (typeof SNAPSHOT_STATUSES)[number];

export interface LeaderboardRulesTable {
  id: Generated<string>;
  organization_id: string;
  exam_level_id: string;
  exam_id: string | null;
  rule_version: number;
  rules: Json<unknown>;
  status: Generated<'ACTIVE' | 'SUPERSEDED'>;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface LeaderboardSnapshotsTable {
  id: Generated<string>;
  organization_id: string;
  exam_level_id: string;
  level_code: string;
  exam_cycle: string;
  exam_id: string | null;
  exam_ids: ColumnType<string[], string[] | undefined, string[]>;
  ranking_version: number;
  rule_version: number | null;
  rules: Json<unknown>;
  status: Generated<SnapshotStatus>;
  processed_students: Generated<number>;
  error_code: string | null;
  error_message: string | null;
  calculated_by: string | null;
  started_at: Generated<Date>;
  completed_at: Date | null;
  published_at: Date | null;
  published_by: string | null;
  superseded_at: Date | null;
}

export interface LeaderboardEntriesTable {
  id: Generated<string>;
  snapshot_id: string;
  student_id: string;
  result_id: string;
  exam_id: string;
  school_id: string | null;
  category_id: string | null;
  region: string | null;
  overall_rank: number;
  school_rank: number | null;
  category_rank: number | null;
  region_rank: number | null;
  score: Numeric;
  percentage: Numeric;
  percentile: Numeric;
  time_taken_seconds: number | null;
  submission_time: Date | null;
}

declare module '../../database/schema.js' {
  interface Database {
    leaderboard_rules: LeaderboardRulesTable;
    leaderboard_snapshots: LeaderboardSnapshotsTable;
    leaderboard_entries: LeaderboardEntriesTable;
  }
}
