import { useState } from 'react';
import { Link } from 'react-router';
import { Rows3 } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { SCHOOL_STUDENT_PATHS } from '@/features/school-students/paths';
import { useUploadRows } from '@/hooks/use-bulk-upload-queries';
import { type RowFilter, type UploadDetail, type UploadRow } from '@/types/school-bulk-uploads';
import { type Tone } from '@/types/ui';

import { ROW_FILTER_LABELS } from '../labels';

import styles from '@/features/school-students/SchoolStudents.module.css';

const PREVIEW_FILTERS: readonly RowFilter[] = ['VALID', 'INVALID', 'DUPLICATE', 'REVIEW'];
const ALL_FILTERS: readonly RowFilter[] = [
  ...PREVIEW_FILTERS,
  'PENDING',
  'CREATED',
  'FAILED',
  'SKIPPED',
];
const PAGE_SIZES = [25, 50, 100] as const;

const TONES: Readonly<Record<string, Tone>> = {
  VALID: 'success',
  INVALID: 'error',
  DUPLICATE: 'warning',
  PENDING: 'info',
  CREATED: 'success',
  FAILED: 'error',
  SKIPPED: 'warning',
};

function outcome(row: UploadRow): { key: RowFilter; label: string } {
  if (row.processingStatus) {
    return { key: row.processingStatus, label: ROW_FILTER_LABELS[row.processingStatus] };
  }
  return { key: row.validationStatus, label: ROW_FILTER_LABELS[row.validationStatus] };
}

/** Row-by-row validation and processing results, filterable by status. */
export function UploadRowsTable({ upload, running }: { upload: UploadDetail; running: boolean }) {
  const [status, setStatus] = useState<RowFilter | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[0]);
  const rows = useUploadRows(upload.id, { status, page, pageSize }, running);
  const filters = upload.confirmedAt ? ALL_FILTERS : PREVIEW_FILTERS;

  const columns: DataTableColumn<UploadRow>[] = [
    {
      id: 'row',
      header: 'Row',
      align: 'end',
      hideable: false,
      cell: (row) =>
        row.originalRow ? (
          <span title={`Row ${String(row.originalRow)} of the earlier file`}>
            {row.rowNumber} (was {row.originalRow})
          </span>
        ) : (
          row.rowNumber
        ),
    },
    {
      id: 'student',
      header: 'Student',
      hideable: false,
      cell: (row) => (
        <div className={styles.stack}>
          {row.studentId ? (
            <Link to={SCHOOL_STUDENT_PATHS.detail(row.studentId)} className={styles.name}>
              {row.studentName ?? 'Student'}
            </Link>
          ) : (
            <span className={styles.name}>{row.studentName ?? '—'}</span>
          )}
          <span className={styles.muted}>{row.email ?? '—'}</span>
        </div>
      ),
    },
    { id: 'mobile', header: 'Mobile', cell: (row) => row.mobile ?? '—' },
    { id: 'grade', header: 'Grade', cell: (row) => row.grade ?? '—' },
    {
      id: 'status',
      header: 'Status',
      cell: (row) => {
        const { key, label } = outcome(row);
        return <Badge tone={TONES[key] ?? 'neutral'}>{label}</Badge>;
      },
    },
    { id: 'category', header: 'Category', cell: (row) => row.categoryName ?? '—' },
    {
      id: 'issues',
      header: 'Issues',
      cell: (row) =>
        row.issues.length === 0 ? (
          '—'
        ) : (
          <ul className={styles.issues}>
            {row.issues.map((issue, index) => (
              <li key={`${issue.code}-${String(index)}`}>
                {issue.severity === 'WARNING' ? 'Note: ' : ''}
                {issue.message}
              </li>
            ))}
          </ul>
        ),
    },
  ];

  return (
    <DataTable
      caption="Rows of the file"
      columns={columns}
      rows={rows.data?.items ?? []}
      getRowId={(row) => String(row.rowNumber)}
      getRowLabel={(row) => `Row ${String(row.rowNumber)}`}
      loading={rows.isPending || (rows.isPlaceholderData && rows.isFetching)}
      error={rows.isError ? 'The rows could not be loaded.' : false}
      onRetry={() => void rows.refetch()}
      pagination={
        rows.data
          ? {
              page,
              pageSize,
              totalItems: rows.data.page.totalItems,
              pageSizeOptions: PAGE_SIZES,
              onPageChange: setPage,
              onPageSizeChange: (next) => {
                setPageSize(next);
                setPage(1);
              },
            }
          : undefined
      }
      toolbar={
        <div className={styles.inline}>
          <Select
            label="Show rows"
            options={filters.map((filter) => ({ value: filter, label: ROW_FILTER_LABELS[filter] }))}
            value={status}
            placeholder="All rows"
            clearable
            onChange={(value) => {
              setStatus(value as RowFilter | null);
              setPage(1);
            }}
          />
        </div>
      }
      emptyState={
        <EmptyState
          icon={Rows3}
          title={status ? 'No rows with this status' : 'No rows'}
          description={status ? 'Choose another status to see other rows.' : undefined}
        />
      }
    />
  );
}
