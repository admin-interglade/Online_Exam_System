import { type StudyMaterial } from '@/types/practice-test';

/**
 * A student's practice history (oes-backend docs/practice-tests-api.md, `GET /student/results`
 * and `GET /student/results/analytics`). Only completed attempts are listed or counted; every
 * number is the backend's.
 */

export type ResultTestType = 'PRACTICE';

export type ResultSortBy = 'submittedAt' | 'score' | 'percentage';
export type ResultSortOrder = 'asc' | 'desc';

export interface PracticeResultSummary {
  attemptId: string;
  testType: ResultTestType;
  categoryId: string | null;
  categoryName: string | null;
  status: 'COMPLETED';
  submittedAt: string;
  totalQuestions: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  score: number;
  totalMarks: number;
  percentage: number;
  timeTakenSeconds: number;
  autoSubmitted: boolean;
}

/** The filters that decide which attempts count (paging and sorting do not). */
export interface ResultFilters {
  categoryId: string | null;
  /** Inclusive days (`YYYY-MM-DD`) of completion; both or neither. */
  from: string | null;
  to: string | null;
}

export interface StudentResultsQuery extends ResultFilters {
  testType: ResultTestType;
  page: number;
  pageSize: number;
  sortBy: ResultSortBy;
  sortOrder: ResultSortOrder;
}

/** Over all matching attempts, not just the page. The four figures are null with no attempts. */
export interface ResultsSummary {
  totalAttempts: number;
  averagePercentage: number | null;
  bestPercentage: number | null;
  latestPercentage: number | null;
  averageTimeTakenSeconds: number | null;
}

export interface StudentResultsPage {
  items: PracticeResultSummary[];
  page: { page: number; pageSize: number; totalItems: number; totalPages: number };
  summary: ResultsSummary;
}

/* ---------- analytics ---------- */

export interface TrendPoint {
  attemptId: string;
  submittedAt: string;
  percentage: number;
  score: number;
  totalMarks: number;
}

export type TopicLevel = 'STRONG' | 'AVERAGE' | 'WEAK' | 'INSUFFICIENT_DATA';

export interface TopicPerformance {
  topic: string;
  totalQuestions: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  accuracyPercentage: number;
  attempts: number;
  level: TopicLevel;
}

/**
 * A section's share. Practice has no sections (`sectionsAvailable` is false and the list is
 * empty), and the backend contract does not define the entry shape, so only a name and an
 * optional accuracy are read, defensively.
 */
export interface AnalyticsSection {
  sectionName: string;
  accuracyPercentage: number | null;
}

export interface AnalyticsThresholds {
  minQuestionsPerTopic: number;
  strongAccuracy: number;
  weakAccuracy: number;
}

export interface PracticeAnalytics {
  /** Oldest first, as returned: never re-sorted by the history's sort. */
  trend: TrendPoint[];
  trendLimit: number;
  sectionsAvailable: boolean;
  sections: AnalyticsSection[];
  topicsAvailable: boolean;
  topics: TopicPerformance[];
  thresholds: AnalyticsThresholds;
  studyMaterials: StudyMaterial[];
}
