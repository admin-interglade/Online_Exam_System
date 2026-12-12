import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import { STUDENT_RESULTS_ENDPOINTS } from '@/services/endpoints';
import { parseMaterials } from '@/services/practice-test/practice-test-parsers';
import {
  type AnalyticsSection,
  type PracticeAnalytics,
  type PracticeResultSummary,
  type ResultFilters,
  type ResultsSummary,
  type StudentResultsPage,
  type StudentResultsQuery,
  type TopicLevel,
  type TopicPerformance,
  type TrendPoint,
} from '@/types/student-results';

export const STUDENT_RESULTS_QUERY_KEY = ['student', 'results'] as const;

export function studentResultsQueryKey(query: StudentResultsQuery) {
  return [...STUDENT_RESULTS_QUERY_KEY, 'list', query] as const;
}

/** Under the same prefix as the list, so one invalidation refreshes both after a submission. */
export function studentAnalyticsQueryKey(filters: ResultFilters) {
  return [...STUDENT_RESULTS_QUERY_KEY, 'analytics', filters] as const;
}

function marks(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new ShapeError();
  return value;
}

function percentage(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new ShapeError();
  }
  return value;
}

const nullable = <T>(value: unknown, read: (item: unknown) => T): T | null =>
  value === null || value === undefined ? null : read(value);

function readResult(value: unknown): PracticeResultSummary {
  const raw = record(value);
  return {
    attemptId: text(raw.attemptId),
    testType: oneOf(raw.testType, ['PRACTICE'] as const),
    categoryId: nullableText(raw.categoryId),
    categoryName: nullableText(raw.categoryName),
    status: oneOf(raw.status, ['COMPLETED'] as const),
    submittedAt: text(raw.submittedAt),
    totalQuestions: count(raw.totalQuestions),
    correctCount: count(raw.correctCount),
    incorrectCount: count(raw.incorrectCount),
    unansweredCount: count(raw.unansweredCount),
    score: marks(raw.score),
    totalMarks: marks(raw.totalMarks),
    percentage: percentage(raw.percentage),
    timeTakenSeconds: count(raw.timeTakenSeconds),
    autoSubmitted: bool(raw.autoSubmitted),
  };
}

function readSummary(value: unknown): ResultsSummary {
  const raw = record(value);
  return {
    totalAttempts: count(raw.totalAttempts),
    averagePercentage: nullable(raw.averagePercentage, percentage),
    bestPercentage: nullable(raw.bestPercentage, percentage),
    latestPercentage: nullable(raw.latestPercentage, percentage),
    averageTimeTakenSeconds: nullable(raw.averageTimeTakenSeconds, marks),
  };
}

/** `{ data: [...], meta: { pagination, summary } }`: a broken item or meta is a broken response. */
export function parseStudentResults(payload: unknown): StudentResultsPage {
  try {
    const body = record(payload);
    const meta = record(body.meta);
    return {
      items: list(body.data).map(readResult),
      page: pageMeta(meta.pagination),
      summary: readSummary(meta.summary),
    };
  } catch (error) {
    if (error instanceof ShapeError) {
      throw new ApiError('unknown', { cause: 'Unexpected student results response shape' });
    }
    throw error;
  }
}

const TOPIC_LEVELS: readonly TopicLevel[] = ['STRONG', 'AVERAGE', 'WEAK', 'INSUFFICIENT_DATA'];

function readTrendPoint(value: unknown): TrendPoint {
  const raw = record(value);
  return {
    attemptId: text(raw.attemptId),
    submittedAt: text(raw.submittedAt),
    percentage: percentage(raw.percentage),
    score: marks(raw.score),
    totalMarks: marks(raw.totalMarks),
  };
}

function readTopic(value: unknown): TopicPerformance {
  const raw = record(value);
  return {
    topic: text(raw.topic),
    totalQuestions: count(raw.totalQuestions),
    correctCount: count(raw.correctCount),
    incorrectCount: count(raw.incorrectCount),
    unansweredCount: count(raw.unansweredCount),
    accuracyPercentage: percentage(raw.accuracyPercentage),
    attempts: count(raw.attempts),
    level: oneOf(raw.level, TOPIC_LEVELS),
  };
}

/** Sections are never available for practice; an entry that cannot be read is skipped. */
function readSections(value: unknown): AnalyticsSection[] {
  if (!Array.isArray(value)) return [];
  const sections: AnalyticsSection[] = [];
  for (const entry of value as unknown[]) {
    try {
      const raw = record(entry);
      sections.push({
        sectionName: text(raw.sectionName),
        accuracyPercentage: nullable(raw.accuracyPercentage, percentage),
      });
    } catch {
      // Skip the entry; the rest of the analytics is unaffected.
    }
  }
  return sections;
}

export function parseAnalytics(payload: unknown): PracticeAnalytics {
  try {
    const raw = record(record(payload).data);
    const thresholds = record(raw.thresholds);
    return {
      trend: list(raw.trend).map(readTrendPoint),
      trendLimit: count(raw.trendLimit),
      sectionsAvailable: bool(raw.sectionsAvailable),
      sections: readSections(raw.sections),
      topicsAvailable: bool(raw.topicsAvailable),
      topics: list(raw.topics).map(readTopic),
      thresholds: {
        minQuestionsPerTopic: count(thresholds.minQuestionsPerTopic),
        strongAccuracy: percentage(thresholds.strongAccuracy),
        weakAccuracy: percentage(thresholds.weakAccuracy),
      },
      // Study materials never decide whether the analytics load.
      studyMaterials: parseMaterials(raw.studyMaterials),
    };
  } catch (error) {
    if (error instanceof ShapeError) {
      throw new ApiError('unknown', { cause: 'Unexpected practice analytics response shape' });
    }
    throw error;
  }
}

function filterParams(filters: ResultFilters): Record<string, string> {
  return {
    ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
    ...(filters.from && filters.to ? { fromDate: filters.from, toDate: filters.to } : {}),
  };
}

/** The query as request parameters (the dates are the backend's `fromDate` / `toDate`). */
export function studentResultsParams(query: StudentResultsQuery): Record<string, string | number> {
  return {
    testType: query.testType,
    page: query.page,
    pageSize: query.pageSize,
    sortBy: query.sortBy,
    sortOrder: query.sortOrder,
    ...filterParams(query),
  };
}

export function studentAnalyticsParams(filters: ResultFilters): Record<string, string> {
  return filterParams(filters);
}

/** The signed-in student's practice history and analytics. Ownership is the backend's. */
export const studentResultsService = {
  async fetchResults(
    query: StudentResultsQuery,
    signal?: AbortSignal,
  ): Promise<StudentResultsPage> {
    const payload = await http.get<unknown>(STUDENT_RESULTS_ENDPOINTS.results, {
      params: studentResultsParams(query),
      signal,
    });
    return parseStudentResults(payload);
  },

  async fetchAnalytics(filters: ResultFilters, signal?: AbortSignal): Promise<PracticeAnalytics> {
    const payload = await http.get<unknown>(STUDENT_RESULTS_ENDPOINTS.analytics, {
      params: studentAnalyticsParams(filters),
      signal,
    });
    return parseAnalytics(payload);
  },
};
