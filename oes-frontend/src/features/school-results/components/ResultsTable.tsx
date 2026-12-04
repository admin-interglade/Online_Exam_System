import { type ReactNode } from 'react';
import { SearchX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type SchoolResultRow,
  type SchoolResultsPage,
  type SortSpec,
} from '@/types/school-results';

import {
  formatDay,
  formatPercent,
  formatScore,
  NO_DATA,
  QUALIFICATION_LABELS,
  QUALIFICATION_TONES,
  RESULT_LABELS,
  RESULT_TONES,
} from '../labels';
import { PAGE_SIZE_OPTIONS } from '../results-model';

import styles from '../SchoolResults.module.css';

const SORTABLE = new Set(['examDate', 'studentName', 'grade', 'score']);

export interface ResultsTableProps {
  mode: 'results' | 'qualified';
  caption: string;
  query: {
    data: SchoolResultsPage | undefined;
    isPending: boolean;
    isFetching: boolean;
    isPlaceholderData: boolean;
    isError: boolean;
    error: unknown;
    refetch: () => unknown;
  };
  page: number;
  pageSize: number;
  sort?: readonly SortSpec[];
  onSortChange?: (sort: SortSpec[] | null) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  filtered: boolean;
  emptyTitle: string;
  emptyDescription: string;
  onResetFilters: () => void;
  toolbar?: ReactNode;
}

const shortId = (id: string) => id.slice(0, 8).toUpperCase();

/** The results or qualified-students table: one row per student and exam. */
export function ResultsTable({
  mode,
  caption,
  query,
  page,
  pageSize,
  sort,
  onSortChange,
  onPageChange,
  onPageSizeChange,
  filtered,
  emptyTitle,
  emptyDescription,
  onResetFilters,
  toolbar,
}: ResultsTableProps) {
  const sortable = onSortChange !== undefined;
  const columns: DataTableColumn<SchoolResultRow>[] = [
    {
      id: 'studentName',
      header: 'Student',
      sortable,
      hideable: false,
      cell: (row) => (
        <span className={styles.stack}>
          <span className={styles.name}>{row.studentName}</span>
          <span className={styles.muted} title={row.studentId}>
            ID {shortId(row.studentId)}
          </span>
        </span>
      ),
    },
    { id: 'grade', header: 'Grade', sortable, align: 'end', cell: (row) => row.grade },
    {
      id: 'exam',
      header: mode === 'qualified' ? 'Qualifying exam' : 'Exam',
      cell: (row) => (
        <span className={styles.stack}>
          <span>{row.exam.title}</span>
          <span className={styles.muted}>{row.exam.code}</span>
        </span>
      ),
    },
    { id: 'level', header: 'Exam level', cell: (row) => row.examLevel.name },
    {
      id: 'examDate',
      header: 'Exam date',
      sortable,
      cell: (row) => formatDay(row.examDate),
    },
    {
      id: 'score',
      header: 'Score',
      sortable,
      align: 'end',
      cell: (row) =>
        row.score ? (
          <span className={styles.stack}>
            <span>{formatScore(row.score)}</span>
            <span className={styles.muted}>{formatPercent(row.score.percentage)}</span>
          </span>
        ) : (
          <span title="Not published yet">{NO_DATA}</span>
        ),
    },
    ...(mode === 'results'
      ? [
          {
            id: 'resultStatus',
            header: 'Result',
            cell: (row: SchoolResultRow) => (
              <Badge tone={RESULT_TONES[row.resultStatus]} size="sm">
                {RESULT_LABELS[row.resultStatus]}
              </Badge>
            ),
          },
        ]
      : []),
    {
      id: 'qualification',
      header: 'Qualification',
      cell: (row) => (
        <Badge tone={QUALIFICATION_TONES[row.qualificationStatus]} size="sm">
          {QUALIFICATION_LABELS[row.qualificationStatus]}
        </Badge>
      ),
    },
    {
      id: 'nextLevel',
      header: 'Next eligible level',
      defaultHidden: mode === 'results',
      cell: (row) => row.nextEligibleLevel?.name ?? NO_DATA,
    },
  ];

  const loadError = query.isError ? normalizeApiError(query.error) : null;
  const current = sort?.[0];

  return (
    <DataTable
      caption={caption}
      hideCaption
      columns={columns}
      rows={query.data?.items ?? []}
      getRowId={(row) => `${row.studentId}:${row.exam.id}`}
      getRowLabel={(row) => `${row.studentName}, ${row.exam.title}`}
      loading={query.isPending || (query.isPlaceholderData && query.isFetching)}
      error={
        loadError
          ? loadError.kind === 'forbidden'
            ? 'You do not have permission to view these results.'
            : 'The results could not be loaded.'
          : false
      }
      onRetry={() => void query.refetch()}
      {...(onSortChange && current
        ? {
            sort: { columnId: current.field, direction: current.direction },
            onSortChange: (next: { columnId: string; direction: 'asc' | 'desc' } | null) => {
              onSortChange(
                next && SORTABLE.has(next.columnId)
                  ? [{ field: next.columnId as SortSpec['field'], direction: next.direction }]
                  : null,
              );
            },
          }
        : {})}
      pagination={
        query.data
          ? {
              page,
              pageSize,
              totalItems: query.data.page.totalItems,
              pageSizeOptions: [...PAGE_SIZE_OPTIONS],
              onPageChange,
              onPageSizeChange,
            }
          : undefined
      }
      toolbar={toolbar}
      emptyState={
        <EmptyState
          icon={SearchX}
          title={filtered ? 'Nothing matches these filters' : emptyTitle}
          description={filtered ? 'Change the filters or clear them.' : emptyDescription}
          {...(filtered
            ? {
                action: (
                  <Button variant="secondary" onClick={onResetFilters}>
                    Clear filters
                  </Button>
                ),
              }
            : {})}
        />
      }
    />
  );
}
