import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ClipboardList, ListChecks, Play } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { type DateRange } from '@/components/inputs/date-range';
import { DateRangeFilter } from '@/components/inputs/DateRangeFilter';
import { Select } from '@/components/inputs/Select';
import { Skeleton } from '@/components/loaders/Skeleton';
import {
  PRACTICE_PATH,
  practiceResultPath,
  practiceReviewPath,
} from '@/features/practice-test/paths';
import {
  formatMarks,
  formatMinSec,
  formatPercent,
  formatSubmitted,
} from '@/features/practice-test/practice-model';
import { useExamCategories } from '@/hooks/use-public-site-queries';
import { useStudentResults } from '@/hooks/use-student-results';
import { type PracticeResultSummary, type StudentResultsQuery } from '@/types/student-results';

import { AnalyticsSection } from '../components/AnalyticsSection';
import { SummaryCards } from '../components/SummaryCards';
import {
  addDays,
  EMPTY_MESSAGE,
  filtersOf,
  hasFilters,
  localDay,
  orderOptions,
  PAGE_SIZE_OPTIONS,
  readQuery,
  SORT_OPTIONS,
  TEST_TYPE_OPTIONS,
  writeQuery,
} from '../results-model';

import styles from '../StudentResults.module.css';

const ALL_CATEGORIES = '';

function ResultRow({ item }: { item: PracticeResultSummary }) {
  const name = item.categoryName ? `Practice test: ${item.categoryName}` : 'Practice test';
  const when = formatSubmitted(item.submittedAt);
  return (
    <li className={styles.row}>
      <h2 className={styles.rowTitle}>{name}</h2>
      <dl className={styles.facts}>
        <div className={styles.fact}>
          <dt>Submitted</dt>
          <dd>{when}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Score</dt>
          <dd>
            {formatMarks(item.score)} of {formatMarks(item.totalMarks)}
          </dd>
        </div>
        <div className={styles.fact}>
          <dt>Percentage</dt>
          <dd>{formatPercent(item.percentage)}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Time taken</dt>
          <dd>{formatMinSec(item.timeTakenSeconds)}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Status</dt>
          <dd>
            <Badge tone="success" dot>
              Completed
            </Badge>
            {item.autoSubmitted && <span className={styles.note}> Submitted automatically</span>}
          </dd>
        </div>
      </dl>
      {/* Every listed attempt is completed, so both actions are always available. */}
      <div className={styles.actions}>
        <Link to={practiceResultPath(item.attemptId)} aria-label={`View results, ${name}, ${when}`}>
          <ClipboardList aria-hidden="true" /> View results
        </Link>
        <Link
          to={practiceReviewPath(item.attemptId)}
          aria-label={`Review answers, ${name}, ${when}`}
        >
          <ListChecks aria-hidden="true" /> Review answers
        </Link>
      </div>
    </li>
  );
}

/**
 * The student's practice history: summary figures, progress and performance analytics, and the
 * completed practice tests (newest first by default). Filters, sort and page live in the URL.
 * Every number is the backend's; the analytics load and fail on their own, so a failure there
 * never hides the history.
 */
export function StudentResultsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const results = useStudentResults(query);
  const categories = useExamCategories();

  const update = (changes: Partial<StudentResultsQuery>, resetPage = true) => {
    setSearchParams(writeQuery({ ...query, ...changes, ...(resetPage ? { page: 1 } : {}) }), {
      replace: true,
    });
  };
  const today = localDay();
  const range: DateRange | null =
    query.from && query.to ? { from: query.from, to: query.to } : null;
  const presets = [
    { id: 'last-7', label: 'Last 7 days', range: { from: addDays(today, -6), to: today } },
    { id: 'last-30', label: 'Last 30 days', range: { from: addDays(today, -29), to: today } },
  ];
  const categoryOptions = [
    { value: ALL_CATEGORIES, label: 'All categories' },
    ...(categories.data ?? []).map((category) => ({ value: category.id, label: category.name })),
  ];

  const data = results.data;
  const filtered = hasFilters(query);
  const failed = results.isError;
  const noHistory =
    data !== undefined && !filtered && data.summary.totalAttempts === 0 && data.items.length === 0;

  return (
    <div className={styles.page}>
      <PageHeader
        title="Practice history"
        description="Your completed practice tests, how your scores are changing, and where to focus next."
      />

      {noHistory ? (
        <EmptyState
          icon={ClipboardList}
          title="No practice tests yet"
          description={EMPTY_MESSAGE}
          action={
            <Link to={PRACTICE_PATH}>
              <Play aria-hidden="true" /> Start Practice Test
            </Link>
          }
        />
      ) : (
        <>
          <div className={styles.filters}>
            <Select
              label="Test type"
              options={TEST_TYPE_OPTIONS.map((option) => ({
                value: option.value,
                label: option.label,
              }))}
              value={query.testType}
              onChange={(value) => {
                const next = TEST_TYPE_OPTIONS.find((option) => option.value === value);
                if (next) update({ testType: next.value });
              }}
            />
            {categoryOptions.length > 1 && (
              <Select
                label="Category"
                options={categoryOptions}
                value={query.categoryId ?? ALL_CATEGORIES}
                onChange={(value) => {
                  update({ categoryId: value === null || value === ALL_CATEGORIES ? null : value });
                }}
              />
            )}
            <DateRangeFilter
              label="Submitted between"
              value={range}
              onChange={(next) => {
                update({ from: next?.from ?? null, to: next?.to ?? null });
              }}
              presets={presets}
              max={today}
            />
            <Select
              label="Sort by"
              options={SORT_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
              value={query.sortBy}
              onChange={(value) => {
                const next = SORT_OPTIONS.find((option) => option.value === value);
                if (next) update({ sortBy: next.value, sortOrder: 'desc' });
              }}
            />
            <Select
              label="Order"
              options={orderOptions(query.sortBy).map((option) => ({
                value: option.value,
                label: option.label,
              }))}
              value={query.sortOrder}
              onChange={(value) => {
                update({ sortOrder: value === 'asc' ? 'asc' : 'desc' });
              }}
            />
            {filtered && (
              <Button
                variant="tertiary"
                onClick={() => {
                  update({ from: null, to: null, categoryId: null });
                }}
              >
                Clear filters
              </Button>
            )}
          </div>

          {results.isPending && (
            <div aria-busy="true" aria-label="Loading your practice history">
              <Skeleton height="var(--size-dashboard-hero-min)" />
            </div>
          )}

          {failed && (
            <ErrorState
              title={
                results.error.kind === 'forbidden'
                  ? 'Not available'
                  : 'Your practice history could not be loaded'
              }
              message={
                results.error.kind === 'forbidden'
                  ? 'You do not have permission to view results.'
                  : results.error.userMessage
              }
              onRetry={results.error.isClientError ? undefined : () => void results.refetch()}
              retrying={results.isFetching}
            />
          )}

          {data && !failed && <SummaryCards summary={data.summary} />}

          <AnalyticsSection
            filters={filtersOf(query)}
            enabled={data !== undefined && !failed && data.summary.totalAttempts > 0}
          />

          {data && !failed && data.items.length === 0 && (
            <EmptyState
              icon={ClipboardList}
              title="No results match these filters"
              description="Try a different date range or category."
            />
          )}

          {data && !failed && data.items.length > 0 && (
            <>
              <ul className={styles.list} aria-label="Practice test history">
                {data.items.map((item) => (
                  <ResultRow key={item.attemptId} item={item} />
                ))}
              </ul>
              <Pagination
                page={query.page}
                pageSize={query.pageSize}
                totalItems={data.page.totalItems}
                pageSizeOptions={PAGE_SIZE_OPTIONS}
                onPageChange={(page) => {
                  update({ page }, false);
                }}
                onPageSizeChange={(pageSize) => {
                  update({ pageSize });
                }}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
