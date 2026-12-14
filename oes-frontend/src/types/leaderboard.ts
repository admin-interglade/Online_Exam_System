/** Leaderboard shapes (oes-backend docs/leaderboard-api.md). */

export const LEADERBOARD_SCOPES = ['OVERALL', 'LEVEL', 'SCHOOL', 'CATEGORY', 'REGION'] as const;
export type LeaderboardScope = (typeof LEADERBOARD_SCOPES)[number];

export const RULE_FIELDS = [
  'TOTAL_SCORE',
  'PERCENTAGE',
  'SECTION_SCORE',
  'TIME_TAKEN',
  'SUBMISSION_TIME',
] as const;
export type RuleField = (typeof RULE_FIELDS)[number];

export const RULE_DIRECTIONS = ['ASC', 'DESC'] as const;
export type RuleDirection = (typeof RULE_DIRECTIONS)[number];

export const SNAPSHOT_STATUSES = [
  'CALCULATING',
  'COMPLETED',
  'FAILED',
  'PUBLISHED',
  'SUPERSEDED',
] as const;
export type SnapshotStatus = (typeof SNAPSHOT_STATUSES)[number];

/** What the student asks for. Empty values are left out of the request. */
export interface LeaderboardQuery {
  readonly examCycleId: string | null;
  readonly level: string | null;
  readonly categoryId: string | null;
  readonly schoolId: string | null;
  readonly regionId: string | null;
  readonly scope: LeaderboardScope;
  readonly page: number;
  readonly pageSize: number;
}

export interface LeaderboardRow {
  readonly rank: number;
  /** Exactly as served: masked by the server when the organization says so. */
  readonly studentName: string;
  readonly schoolName: string | null;
  readonly score: number;
  readonly percentage: number;
  readonly isCurrentStudent: boolean;
}

export interface StudentPosition {
  readonly rank: number;
  readonly score: number;
  readonly percentage: number;
  readonly percentile: number;
  readonly totalRanked: number;
  readonly isInsideCurrentPage: boolean;
}

export interface Leaderboard {
  readonly filters: {
    readonly examCycleId: string;
    readonly level: string;
    readonly levelName: string;
    readonly scope: LeaderboardScope;
    readonly categoryId: string | null;
    readonly schoolId: string | null;
    readonly regionId: string | null;
  };
  readonly ranking: readonly LeaderboardRow[];
  readonly pagination: {
    readonly page: number;
    readonly pageSize: number;
    readonly totalItems: number;
    readonly totalPages: number;
  };
  readonly studentPosition: StudentPosition | null;
  readonly rankingVersion: number;
  readonly publishedAt: string | null;
  readonly privacy: { readonly displayNameMode: 'FULL' | 'MASKED'; readonly showSchool: boolean };
}

export interface LeaderboardChoice {
  readonly id: string;
  readonly name: string;
}

export interface LeaderboardOptions {
  readonly leaderboards: readonly {
    readonly examCycleId: string;
    readonly level: string;
    readonly levelName: string;
    readonly publishedAt: string | null;
  }[];
  readonly selected: { readonly examCycleId: string; readonly level: string } | null;
  readonly categories: readonly LeaderboardChoice[];
  readonly schools: readonly LeaderboardChoice[];
  readonly regions: readonly LeaderboardChoice[];
  readonly scopes: readonly LeaderboardScope[];
}

export interface RankingRule {
  readonly field: RuleField;
  readonly direction: RuleDirection;
  readonly priority: number;
  readonly sectionPosition: number | null;
}

export interface LeaderboardRules {
  readonly examId: string;
  readonly level: string;
  readonly levelName: string;
  readonly ruleVersion: number;
  readonly isDefault: boolean;
  readonly rules: readonly RankingRule[];
  readonly updatedAt: string | null;
}

export interface RankingSnapshot {
  readonly rankingVersion: number;
  readonly status: SnapshotStatus;
  readonly processedStudents: number;
  readonly ruleVersion: number;
  readonly startedAt: string;
  readonly completedAt: string | null;
  readonly publishedAt: string | null;
  readonly error: { readonly code: string; readonly message: string } | null;
}

export interface LeaderboardStatus {
  readonly examId: string;
  readonly examCycle: string | null;
  readonly level: string;
  readonly levelName: string;
  readonly exams: readonly { readonly examId: string; readonly title: string }[];
  readonly eligibleResults: number;
  readonly latest: RankingSnapshot | null;
  readonly published: RankingSnapshot | null;
  readonly canCalculate: boolean;
  readonly canPublish: boolean;
  readonly resultsChangedSinceCalculation: boolean;
  readonly blockers: readonly string[];
}

export interface CalculationResult {
  readonly rankingVersion: number;
  readonly processedStudents: number;
  readonly status: SnapshotStatus;
}
