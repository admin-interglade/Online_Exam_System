import { Link } from 'react-router';
import { SearchX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable } from '@/components/tables/DataTable';
import { type DataTableColumn } from '@/components/tables/types';
import { type ReviewItem, type ReviewList, type ReviewListQuery } from '@/types/result-review';

import { RESULT_REVIEW_PATHS } from '../paths';
import {
  formatCount,
  formatPercent,
  formatScore,
  PAGE_SIZE_OPTIONS,
  QUALIFICATION_LABELS,
  REVIEW_STATUS_LABELS,
  REVIEW_STATUS_TONES,
  SEVERITY_LABELS,
  SEVERITY_TONES,
} from '../review-model';

import styles from '../ResultReview.module.css';

interface ResultReviewTableProps {
  readonly query: ReviewListQuery;
  readonly list: ReviewList | undefined;
  readonly loading: boolean;
  /** A message when loading failed, otherwise false. */
  readonly error: string | false;
  readonly filtered: boolean;
  readonly onRetry: () => void;
  readonly onPageChange: (page: number) => void;
  readonly onPageSizeChange: (pageSize: number) => void;
  readonly onClearFilters: () => void;
}

const COLUMNS: readonly DataTableColumn<ReviewItem>[] = [
  {
    id: 'student',
    header: 'Student',
    hideable: false,
    cell: (row) => (
      <Link className={styles.studentLink} to={RESULT_REVIEW_PATHS.attempt(row.attemptId)}>
        {row.studentName}
      </Link>
    ),
  },
  { id: 'school', header: 'School', cell: (row) => row.schoolName ?? '—' },
  { id: 'category', header: 'Category', cell: (row) => row.category ?? '—' },
  {
    id: 'score',
    header: 'Score',
    align: 'end',
    cell: (row) =>
      row.score === null ? '—' : `${formatScore(row.score)} / ${formatScore(row.maximumMarks)}`,
  },
  {
    id: 'percentage',
    header: 'Percentage',
    align: 'end',
    cell: (row) => formatPercent(row.percentage),
  },
  {
    id: 'result',
    header: 'Result',
    cell: (row) =>
      row.result ? (
        <Badge tone={row.result === 'PASS' ? 'success' : 'neutral'}>
          {row.result === 'PASS' ? 'Pass' : 'Fail'}
        </Badge>
      ) : (
        '—'
      ),
  },
  {
    id: 'qualification',
    header: 'Qualification',
    defaultHidden: true,
    cell: (row) => (row.qualificationStatus ? QUALIFICATION_LABELS[row.qualificationStatus] : '—'),
  },
  {
    id: 'flags',
    header: 'Proctoring',
    cell: (row) =>
      row.proctoringFlags === 0 ? (
        'No flags'
      ) : (
        <span className={styles.row}>
          {formatCount(row.proctoringFlags)}
          {row.highestSeverity && (
            <Badge tone={SEVERITY_TONES[row.highestSeverity]} size="sm">
              {SEVERITY_LABELS[row.highestSeverity]}
            </Badge>
          )}
        </span>
      ),
  },
  {
    id: 'status',
    header: 'Review status',
    hideable: false,
    cell: (row) => (
      <Badge tone={REVIEW_STATUS_TONES[row.reviewStatus]}>
        {REVIEW_STATUS_LABELS[row.reviewStatus]}
      </Badge>
    ),
  },
];

/** The paginated, server-filtered review list. Each student opens the attempt review. */
export function ResultReviewTable({
  query,
  list,
  loading,
  error,
  filtered,
  onRetry,
  onPageChange,
  onPageSizeChange,
  onClearFilters,
}: ResultReviewTableProps) {
  return (
    <DataTable
      caption="Attempts to review"
      columns={COLUMNS}
      rows={list?.items ?? []}
      getRowId={(row) => row.attemptId}
      getRowLabel={(row) => row.studentName}
      loading={loading}
      error={error}
      onRetry={onRetry}
      emptyState={
        filtered ? (
          <EmptyState
            icon={SearchX}
            title="No attempts match these filters"
            description="Change or clear the filters to see more attempts."
            action={
              <Button variant="secondary" onClick={onClearFilters}>
                Clear filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            title="No submitted attempts yet"
            description="Attempts appear here once students submit the exam."
          />
        )
      }
      pagination={
        list
          ? {
              page: query.page,
              pageSize: query.pageSize,
              totalItems: list.pagination.totalItems,
              pageSizeOptions: PAGE_SIZE_OPTIONS,
              onPageChange,
              onPageSizeChange,
            }
          : undefined
      }
    />
  );
}
