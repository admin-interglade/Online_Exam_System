import { type LineChartPoint } from '@/components/charts';
import {
  formatMarks,
  formatMinSec,
  formatPercent,
  formatSubmitted,
} from '@/features/practice-test/practice-model';
import {
  type AnalyticsThresholds,
  type ResultFilters,
  type ResultSortBy,
  type ResultSortOrder,
  type ResultTestType,
  type StudentResultsQuery,
  type TopicLevel,
  type TrendPoint,
} from '@/types/student-results';

/*
 * The history keeps its filters, sort and page in the URL, so a reload, a shared link or the
 * browser's back button restores exactly what was on screen. Anything unreadable in the URL falls
 * back to the default instead of being sent to the backend.
 */

export const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;
export const DEFAULT_PAGE_SIZE = PAGE_SIZE_OPTIONS[0];

/** The kinds of result the page can list. Practice is the only one today; the list is open. */
export const TEST_TYPE_OPTIONS: ReadonlyArray<{ value: ResultTestType; label: string }> = [
  { value: 'PRACTICE', label: 'Practice tests' },
];

export const SORT_OPTIONS: ReadonlyArray<{ value: ResultSortBy; label: string }> = [
  { value: 'submittedAt', label: 'Submitted date' },
  { value: 'score', label: 'Score' },
  { value: 'percentage', label: 'Percentage' },
];

/** "Newest first" for dates, "Highest first" for scores. */
export function orderOptions(
  sortBy: ResultSortBy,
): ReadonlyArray<{ value: ResultSortOrder; label: string }> {
  return sortBy === 'submittedAt'
    ? [
        { value: 'desc', label: 'Newest first' },
        { value: 'asc', label: 'Oldest first' },
      ]
    : [
        { value: 'desc', label: 'Highest first' },
        { value: 'asc', label: 'Lowest first' },
      ];
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function realDay(value: string | null): string | null {
  if (value === null || !DAY_PATTERN.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : value;
}

function positiveInt(value: string | null, fallback: number): number {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 ? number : fallback;
}

export const DEFAULT_QUERY: StudentResultsQuery = {
  testType: 'PRACTICE',
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  from: null,
  to: null,
  categoryId: null,
  sortBy: 'submittedAt',
  sortOrder: 'desc',
};

export function readQuery(params: URLSearchParams): StudentResultsQuery {
  const from = realDay(params.get('from'));
  const to = realDay(params.get('to'));
  const ordered = from !== null && to !== null && to >= from;
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  const type = params.get('type');
  const category = params.get('category');
  return {
    testType: TEST_TYPE_OPTIONS.find((option) => option.value === type)?.value ?? 'PRACTICE',
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
    from: ordered ? from : null,
    to: ordered ? to : null,
    categoryId: category !== null && UUID_PATTERN.test(category) ? category : null,
    sortBy:
      SORT_OPTIONS.find((option) => option.value === params.get('sort'))?.value ?? 'submittedAt',
    sortOrder: params.get('order') === 'asc' ? 'asc' : 'desc',
  };
}

export function writeQuery(query: StudentResultsQuery): URLSearchParams {
  const params = new URLSearchParams();
  // More test types may come: only a non-default one is written to the URL.
  if ((query.testType as string) !== DEFAULT_QUERY.testType) params.set('type', query.testType);
  if (query.categoryId) params.set('category', query.categoryId);
  if (query.from && query.to) {
    params.set('from', query.from);
    params.set('to', query.to);
  }
  if (query.sortBy !== DEFAULT_QUERY.sortBy) params.set('sort', query.sortBy);
  if (query.sortOrder !== DEFAULT_QUERY.sortOrder) params.set('order', query.sortOrder);
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

/** A filter narrows the history; the sort and the page do not. */
export const hasFilters = (query: ResultFilters): boolean =>
  query.from !== null || query.categoryId !== null;

/** What decides which attempts count: the same for the list, the summary and the analytics. */
export const filtersOf = (query: StudentResultsQuery): ResultFilters => ({
  categoryId: query.categoryId,
  from: query.from,
  to: query.to,
});

/** Today in the reader's calendar, as `YYYY-MM-DD`. */
export function localDay(date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${String(date.getFullYear())}-${month}-${day}`;
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export const EMPTY_MESSAGE =
  "You haven't completed any practice tests yet. Start a practice test to track your progress and identify areas for improvement.";

/** Shown instead of a figure the backend did not provide (never "null", "undefined" or "NaN%"). */
export const NO_VALUE = '—';

export const percentOrDash = (value: number | null): string =>
  value === null ? NO_VALUE : formatPercent(value);

export const timeOrDash = (seconds: number | null): string =>
  seconds === null ? NO_VALUE : formatMinSec(Math.round(seconds));

/** How a topic is rated, in words. The icon and colour in the screens always come with this. */
export const TOPIC_LEVEL_TEXT: Record<
  TopicLevel,
  { label: string; tone: 'success' | 'info' | 'warning' | 'neutral' }
> = {
  STRONG: { label: 'Strong', tone: 'success' },
  AVERAGE: { label: 'Average', tone: 'info' },
  WEAK: { label: 'Needs improvement', tone: 'warning' },
  INSUFFICIENT_DATA: { label: 'Not enough data', tone: 'neutral' },
};

const day = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
};

/** The chart's points in the order the backend sent them: chronological, never re-sorted. */
export function trendPoints(trend: readonly TrendPoint[]): LineChartPoint[] {
  return trend.map((point) => ({
    key: point.attemptId,
    label: day(point.submittedAt),
    value: point.percentage,
    detail: `${formatSubmitted(point.submittedAt)} (${formatMarks(point.score)} of ${formatMarks(point.totalMarks)} marks)`,
  }));
}

export function thresholdNote(thresholds: AnalyticsThresholds): string {
  return `A topic is rated once at least ${String(thresholds.minQuestionsPerTopic)} questions are included. Strong is ${String(thresholds.strongAccuracy)}% accuracy or higher; below ${String(thresholds.weakAccuracy)}% needs improvement.`;
}
