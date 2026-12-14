import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  ShapeError,
  text,
  type UnknownRecord,
} from '@/services/api/response-narrowing';
import {
  type CalculationResult,
  type Leaderboard,
  LEADERBOARD_SCOPES,
  type LeaderboardChoice,
  type LeaderboardOptions,
  type LeaderboardRules,
  type LeaderboardStatus,
  type RankingRule,
  type RankingSnapshot,
  RULE_DIRECTIONS,
  RULE_FIELDS,
  SNAPSHOT_STATUSES,
  type StudentPosition,
} from '@/types/leaderboard';

/*
 * Strict readers for docs/leaderboard-api.md. A missing rank, score or status is a broken
 * response and becomes an ApiError: no rank is ever guessed or recalculated here.
 */

/** A finite, non-negative number (scores and percentages may have decimals). */
function amount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new ShapeError();
  return value;
}

const positive = (value: unknown): number => {
  const result = count(value);
  if (result < 1) throw new ShapeError();
  return result;
};

const nullable = <T>(value: unknown, read: (value: unknown) => T): T | null =>
  value === null || value === undefined ? null : read(value);

function readPosition(value: unknown): StudentPosition {
  const raw = record(value);
  return {
    rank: positive(raw.rank),
    score: amount(raw.score),
    percentage: amount(raw.percentage),
    percentile: amount(raw.percentile),
    totalRanked: count(raw.totalRanked),
    isInsideCurrentPage: bool(raw.isInsideCurrentPage),
  };
}

export function parseLeaderboard(payload: unknown): Leaderboard {
  return parseEnvelope(payload, 'leaderboard', (data) => {
    const raw = record(data);
    const filters = record(raw.filters);
    const privacy = record(raw.privacy);
    return {
      filters: {
        examCycleId: text(filters.examCycleId),
        level: text(filters.level),
        levelName: text(filters.levelName),
        scope: oneOf(filters.scope, LEADERBOARD_SCOPES),
        categoryId: nullableText(filters.categoryId),
        schoolId: nullableText(filters.schoolId),
        regionId: nullableText(filters.regionId),
      },
      ranking: list(raw.ranking).map((value) => {
        const row = record(value);
        return {
          rank: positive(row.rank),
          studentName: text(row.studentName),
          schoolName: nullableText(row.schoolName),
          score: amount(row.score),
          percentage: amount(row.percentage),
          isCurrentStudent: bool(row.isCurrentStudent),
        };
      }),
      pagination: pageMeta(raw.pagination),
      studentPosition: nullable(raw.studentPosition, readPosition),
      rankingVersion: positive(raw.rankingVersion),
      publishedAt: nullableText(raw.publishedAt),
      privacy: {
        displayNameMode: oneOf(privacy.displayNameMode, ['FULL', 'MASKED'] as const),
        showSchool: bool(privacy.showSchool),
      },
    };
  });
}

const readChoice = (value: unknown): LeaderboardChoice => {
  const raw = record(value);
  return { id: text(raw.id), name: text(raw.name) };
};

export function parseLeaderboardOptions(payload: unknown): LeaderboardOptions {
  return parseEnvelope(payload, 'leaderboard options', (data) => {
    const raw = record(data);
    const selected = nullable(raw.selected, (value) => {
      const item = record(value);
      return { examCycleId: text(item.examCycleId), level: text(item.level) };
    });
    return {
      leaderboards: list(raw.leaderboards).map((value) => {
        const item = record(value);
        return {
          examCycleId: text(item.examCycleId),
          level: text(item.level),
          levelName: text(item.levelName),
          publishedAt: nullableText(item.publishedAt),
        };
      }),
      selected,
      categories: list(raw.categories).map(readChoice),
      schools: list(raw.schools).map(readChoice),
      regions: list(raw.regions).map(readChoice),
      scopes: list(raw.scopes).map((value) => oneOf(value, LEADERBOARD_SCOPES)),
    };
  });
}

function readRule(value: unknown): RankingRule {
  const raw = record(value);
  return {
    field: oneOf(raw.field, RULE_FIELDS),
    direction: oneOf(raw.direction, RULE_DIRECTIONS),
    priority: positive(raw.priority),
    sectionPosition: nullable(raw.sectionPosition, positive),
  };
}

export function parseLeaderboardRules(payload: unknown): LeaderboardRules {
  return parseEnvelope(payload, 'leaderboard rules', (data) => {
    const raw = record(data);
    return {
      examId: text(raw.examId),
      level: text(raw.level),
      levelName: text(raw.levelName),
      ruleVersion: count(raw.ruleVersion),
      isDefault: bool(raw.isDefault),
      rules: list(raw.rules)
        .map(readRule)
        .sort((a, b) => a.priority - b.priority),
      updatedAt: nullableText(raw.updatedAt),
    };
  });
}

function readSnapshot(value: unknown): RankingSnapshot {
  const raw = record(value);
  return {
    rankingVersion: positive(raw.rankingVersion),
    status: oneOf(raw.status, SNAPSHOT_STATUSES),
    processedStudents: count(raw.processedStudents),
    ruleVersion: count(raw.ruleVersion),
    startedAt: text(raw.startedAt),
    completedAt: nullableText(raw.completedAt),
    publishedAt: nullableText(raw.publishedAt),
    error: nullable(raw.error, (error) => {
      const item: UnknownRecord = record(error);
      return { code: text(item.code), message: text(item.message) };
    }),
  };
}

export function parseLeaderboardStatus(payload: unknown): LeaderboardStatus {
  return parseEnvelope(payload, 'leaderboard status', (data) => {
    const raw = record(data);
    return {
      examId: text(raw.examId),
      examCycle: nullableText(raw.examCycle),
      level: text(raw.level),
      levelName: text(raw.levelName),
      exams: list(raw.exams).map((value) => {
        const item = record(value);
        return { examId: text(item.examId), title: text(item.title) };
      }),
      eligibleResults: count(raw.eligibleResults),
      latest: nullable(raw.latest, readSnapshot),
      published: nullable(raw.published, readSnapshot),
      canCalculate: bool(raw.canCalculate),
      canPublish: bool(raw.canPublish),
      resultsChangedSinceCalculation: bool(raw.resultsChangedSinceCalculation),
      blockers: list(raw.blockers).map(text),
    };
  });
}

export function parseCalculation(payload: unknown): CalculationResult {
  return parseEnvelope(payload, 'leaderboard calculation', (data) => {
    const raw = record(data);
    return {
      rankingVersion: positive(raw.rankingVersion),
      processedStudents: count(raw.processedStudents),
      status: oneOf(raw.status, SNAPSHOT_STATUSES),
    };
  });
}
