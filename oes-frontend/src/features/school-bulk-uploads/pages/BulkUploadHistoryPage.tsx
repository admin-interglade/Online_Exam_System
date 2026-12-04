import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { FileUp, Filter, History, RotateCcw, SearchX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DatePicker } from '@/components/inputs/DatePicker';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useUploadHistory } from '@/hooks/use-bulk-upload-queries';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { normalizeApiError } from '@/services/api/api-error';
import {
  UPLOAD_STATUSES,
  type UploadHistoryFilters,
  type UploadStatus,
  type UploadSummary,
} from '@/types/school-bulk-uploads';
import { todayIso } from '@/utils/date';

import { UploadStatusBadge } from '../components/UploadStatusBadge';
import {
  EMPTY_HISTORY_FILTERS,
  historyFiltersOf,
  PAGE_SIZE_OPTIONS,
  rangeIssue,
  readHistoryQuery,
  writeHistoryQuery,
} from '../history-model';
import { formatDateTime, UPLOAD_STATUS_LABELS } from '../labels';
import { BULK_UPLOAD_PATHS } from '../paths';

import styles from '@/features/school-students/SchoolStudents.module.css';

/** The school's uploads, newest first, filterable by date, status and file name or job id. */
export function BulkUploadHistoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const query = useMemo(() => readHistoryQuery(searchParams), [searchParams]);
  const history = useUploadHistory(query);
  const [draft, setDraft] = useState<UploadHistoryFilters>(() => historyFiltersOf(query));
  const [rangeError, setRangeError] = useState<string | undefined>();
  const debouncedQ = useDebouncedValue(draft.q);
  const today = useMemo(() => todayIso(), []);

  const apply = (filters: UploadHistoryFilters) => {
    const issue = rangeIssue(filters);
    setRangeError(issue);
    if (issue) return;
    setSearchParams(writeHistoryQuery({ ...query, ...filters, page: 1 }), { replace: true });
  };
  useEffect(() => {
    // Only the search text changes here; the applied date range is already valid.
    if (debouncedQ !== query.q) {
      setSearchParams(writeHistoryQuery({ ...query, q: debouncedQ, page: 1 }), { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debouncedQ]);
  const [shownSearch, setShownSearch] = useState(searchParams.toString());
  if (shownSearch !== searchParams.toString()) {
    setShownSearch(searchParams.toString());
    setDraft(historyFiltersOf(query));
  }
  const reset = () => {
    setDraft(EMPTY_HISTORY_FILTERS);
    apply(EMPTY_HISTORY_FILTERS);
  };

  const filtered =
    query.q.trim() !== '' || query.status !== null || query.from !== null || query.to !== null;
  const loadError = history.isError ? normalizeApiError(history.error) : null;
  const page = history.data?.page;

  const columns: DataTableColumn<UploadSummary>[] = [
    {
      id: 'reference',
      header: 'Job',
      hideable: false,
      cell: (upload) => (
        <div className={styles.stack}>
          <Link to={BULK_UPLOAD_PATHS.detail(upload.id)} className={styles.name}>
            {upload.reference}
          </Link>
          <span className={styles.muted}>{upload.fileName}</span>
        </div>
      ),
    },
    { id: 'uploadedAt', header: 'Uploaded', cell: (upload) => formatDateTime(upload.uploadedAt) },
    { id: 'uploadedBy', header: 'Uploaded by', cell: (upload) => upload.uploadedBy.name ?? '—' },
    {
      id: 'status',
      header: 'Status',
      cell: (upload) => <UploadStatusBadge status={upload.status} />,
    },
    {
      id: 'rows',
      header: 'Rows',
      align: 'end',
      cell: (upload) => upload.totalRows.toLocaleString('en-IN'),
    },
    {
      id: 'created',
      header: 'Registered',
      align: 'end',
      cell: (upload) => upload.createdCount.toLocaleString('en-IN'),
    },
    {
      id: 'skipped',
      header: 'Skipped',
      align: 'end',
      cell: (upload) => upload.skippedCount.toLocaleString('en-IN'),
    },
    {
      id: 'failed',
      header: 'Failed',
      align: 'end',
      cell: (upload) => upload.failedCount.toLocaleString('en-IN'),
    },
    {
      id: 'parent',
      header: 'Retry of',
      defaultHidden: true,
      cell: (upload) =>
        upload.parent ? (
          <Link to={BULK_UPLOAD_PATHS.detail(upload.parent.id)}>{upload.parent.reference}</Link>
        ) : (
          '—'
        ),
    },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Upload history"
        description="Bulk registration files uploaded for your school."
        actions={
          <Button
            leadingIcon={<FileUp aria-hidden="true" />}
            onClick={() => void navigate(BULK_UPLOAD_PATHS.upload)}
          >
            New upload
          </Button>
        }
      />
      <DataTable
        caption="Uploads"
        hideCaption
        columns={columns}
        rows={history.data?.items ?? []}
        getRowId={(upload) => upload.id}
        getRowLabel={(upload) => upload.reference}
        loading={history.isPending || (history.isPlaceholderData && history.isFetching)}
        error={
          loadError
            ? loadError.kind === 'forbidden'
              ? 'You do not have permission to view uploads.'
              : 'The upload history could not be loaded.'
            : false
        }
        onRetry={() => void history.refetch()}
        rowActions={(upload) => [
          {
            id: 'view',
            label: 'View details',
            onSelect: () => void navigate(BULK_UPLOAD_PATHS.detail(upload.id)),
          },
        ]}
        pagination={
          page
            ? {
                page: query.page,
                pageSize: query.pageSize,
                totalItems: page.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: (next) => {
                  setSearchParams(writeHistoryQuery({ ...query, page: next }), { replace: true });
                },
                onPageSizeChange: (next) => {
                  setSearchParams(writeHistoryQuery({ ...query, pageSize: next, page: 1 }), {
                    replace: true,
                  });
                },
              }
            : undefined
        }
        toolbar={
          <form
            className={styles.toolbar}
            aria-label="Filter uploads"
            onSubmit={(event) => {
              event.preventDefault();
              apply(draft);
            }}
          >
            <div className={styles.filters}>
              <TextInput
                label="File name or job id"
                type="search"
                maxLength={100}
                value={draft.q}
                onChange={(event) => {
                  setDraft({ ...draft, q: event.target.value });
                }}
              />
              <Select
                label="Status"
                options={UPLOAD_STATUSES.map((status) => ({
                  value: status,
                  label: UPLOAD_STATUS_LABELS[status],
                }))}
                value={draft.status}
                placeholder="All statuses"
                clearable
                onChange={(value) => {
                  setDraft({ ...draft, status: value as UploadStatus | null });
                }}
              />
              <DatePicker
                label="Uploaded from"
                value={draft.from}
                max={today}
                error={rangeError}
                onChange={(value) => {
                  setDraft({ ...draft, from: value });
                }}
              />
              <DatePicker
                label="Uploaded to"
                value={draft.to}
                max={today}
                onChange={(value) => {
                  setDraft({ ...draft, to: value });
                }}
              />
            </div>
            <div className={styles.toolbarFooter}>
              <span className={styles.muted} role="status">
                {page
                  ? `${page.totalItems.toLocaleString('en-IN')} ${page.totalItems === 1 ? 'upload' : 'uploads'}`
                  : ''}
              </span>
              <div className={styles.inline}>
                <Button
                  variant="tertiary"
                  leadingIcon={<RotateCcw aria-hidden="true" />}
                  onClick={reset}
                >
                  Reset filters
                </Button>
                <Button
                  type="submit"
                  variant="secondary"
                  leadingIcon={<Filter aria-hidden="true" />}
                >
                  Apply filters
                </Button>
              </div>
            </div>
          </form>
        }
        emptyState={
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No uploads match"
              description="Change the filters or reset them."
              action={
                <Button variant="secondary" onClick={reset}>
                  Reset filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={History}
              title="No uploads yet"
              description="Upload an Excel or CSV file to register many students at once."
              action={
                <Button onClick={() => void navigate(BULK_UPLOAD_PATHS.upload)}>New upload</Button>
              }
            />
          )
        }
      />
    </div>
  );
}
