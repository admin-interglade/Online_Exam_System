import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Download, Plus, School as SchoolIcon, Search, SearchX } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn, type SortState } from '@/components/tables';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useSchoolOptions, useSchools } from '@/hooks/use-school-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { schoolService } from '@/services/schools/school-service';
import { type School, type SchoolListQuery, type SchoolSortField } from '@/types/schools';

import { SchoolStatusBadge } from '../components/SchoolStatusBadge';
import { SchoolStatusDialog } from '../components/SchoolStatusDialog';
import {
  DEFAULT_LIST_QUERY,
  downloadBlob,
  exportFailureMessage,
  hasFilters,
  PAGE_SIZE_OPTIONS,
  readListQuery,
  writeListQuery,
} from '../list-model';
import { SCHOOL_PATHS, type SchoolListReturnState } from '../paths';

import styles from '../Schools.module.css';

const STATUS_FILTER = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'DEACTIVATED', label: 'Deactivated' },
];

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

const SORT_FIELDS: ReadonlySet<string> = new Set(['name', 'code', 'city', 'state', 'createdAt']);
const toSortField = (columnId: string): SchoolSortField =>
  SORT_FIELDS.has(columnId) ? (columnId as SchoolSortField) : 'name';

const dash = (value: string | null) => (value && value.trim() !== '' ? value : '—');

/** Portal Admin school list: search, filters, sort, pages and export, all kept in the URL. */
export function SchoolListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const query = useMemo(() => readListQuery(searchParams), [searchParams]);
  const options = useSchoolOptions();
  const schools = useSchools(query);
  const [statusTarget, setStatusTarget] = useState<School | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  // The search box updates the URL after typing pauses.
  const [searchText, setSearchText] = useState(query.q);
  const debouncedSearch = useDebouncedValue(searchText);
  const [cityText, setCityText] = useState(query.city);
  const debouncedCity = useDebouncedValue(cityText);

  const update = (changes: Partial<SchoolListQuery>, resetPage = true) => {
    const next = { ...query, ...changes, ...(resetPage ? { page: 1 } : {}) };
    setSearchParams(writeListQuery(next), { replace: true });
  };

  useEffect(() => {
    if (debouncedSearch !== query.q) update({ q: debouncedSearch });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debouncedSearch]);
  useEffect(() => {
    if (debouncedCity !== query.city) update({ city: debouncedCity });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debouncedCity]);

  const boardName = useMemo(
    () => new Map((options.data?.boards ?? []).map((board) => [board.code, board.name])),
    [options.data],
  );
  const returnState: SchoolListReturnState = { listSearch: search };

  const columns: DataTableColumn<School>[] = [
    {
      id: 'name',
      header: 'School',
      sortable: true,
      hideable: false,
      cell: (school) => (
        <span className={styles.schoolCell}>
          <Link
            to={SCHOOL_PATHS.detail(school.id)}
            state={returnState}
            className={styles.schoolName}
          >
            {school.name}
          </Link>
          <span className={styles.code}>{school.code}</span>
        </span>
      ),
    },
    {
      id: 'board',
      header: 'Board / affiliation',
      cell: (school) => (school.board ? (boardName.get(school.board) ?? school.board) : '—'),
    },
    {
      id: 'city',
      header: 'City and state',
      sortable: true,
      cell: (school) =>
        [school.city, school.state].filter((part) => part && part.trim() !== '').join(', ') || '—',
    },
    { id: 'contactPerson', header: 'Contact person', cell: (school) => dash(school.contactPerson) },
    { id: 'email', header: 'Email', cell: (school) => dash(school.email) },
    { id: 'phone', header: 'Phone', cell: (school) => dash(school.phone), defaultHidden: true },
    {
      id: 'grades',
      header: 'Grades offered',
      cell: (school) => (school.grades.length > 0 ? school.grades.join(', ') : '—'),
    },
    {
      id: 'status',
      header: 'Status',
      cell: (school) => <SchoolStatusBadge status={school.status} />,
    },
    {
      id: 'createdAt',
      header: 'Created',
      sortable: true,
      cell: (school) => formatDate(school.createdAt),
    },
    { id: 'code', header: 'School code', sortable: true, defaultHidden: true, cell: (s) => s.code },
  ];

  const sort: SortState = { columnId: query.sort.field, direction: query.sort.direction };
  const filtered = hasFilters(query);
  const page = schools.data?.page;
  const loadError = schools.isError ? normalizeApiError(schools.error) : null;

  const exportList = async () => {
    setExporting(true);
    setExportError(null);
    try {
      const { page: _page, pageSize: _pageSize, ...rest } = query;
      const blob = await schoolService.exportSchools(rest);
      downloadBlob(blob, `schools-${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (error: unknown) {
      setExportError(exportFailureMessage(error, options.data?.export.maxRows ?? null));
    } finally {
      setExporting(false);
    }
  };

  const clearFilters = () => {
    setSearchText('');
    setCityText('');
    setSearchParams(writeListQuery({ ...DEFAULT_LIST_QUERY, sort: query.sort }), {
      replace: true,
    });
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Schools"
        description="Onboard schools, keep their details current and control their access."
        actions={
          <>
            <Button
              variant="secondary"
              leadingIcon={<Download aria-hidden="true" />}
              loading={exporting}
              disabled={!page || page.totalItems === 0}
              onClick={() => void exportList()}
            >
              Export CSV
            </Button>
            <Button
              leadingIcon={<Plus aria-hidden="true" />}
              onClick={() => void navigate(SCHOOL_PATHS.create)}
            >
              Onboard school
            </Button>
          </>
        }
      />

      {exportError && (
        <Alert
          status="error"
          title="Export failed"
          onDismiss={() => {
            setExportError(null);
          }}
        >
          {exportError}
        </Alert>
      )}

      <DataTable
        caption="Schools"
        hideCaption
        columns={columns}
        rows={schools.data?.items ?? []}
        getRowId={(school) => school.id}
        getRowLabel={(school) => school.name}
        loading={schools.isPending || (schools.isPlaceholderData && schools.isFetching)}
        error={
          loadError
            ? loadError.kind === 'forbidden'
              ? 'You do not have permission to view schools.'
              : 'The schools could not be loaded.'
            : false
        }
        onRetry={() => void schools.refetch()}
        sort={sort}
        onSortChange={(next) => {
          update({
            sort: next
              ? { field: toSortField(next.columnId), direction: next.direction }
              : DEFAULT_LIST_QUERY.sort,
          });
        }}
        pagination={
          page
            ? {
                page: query.page,
                pageSize: query.pageSize,
                totalItems: page.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: (next) => {
                  update({ page: next }, false);
                },
                onPageSizeChange: (next) => {
                  update({ pageSize: next });
                },
              }
            : undefined
        }
        rowActions={(school) => [
          {
            id: 'view',
            label: 'View',
            onSelect: () => void navigate(SCHOOL_PATHS.detail(school.id), { state: returnState }),
          },
          {
            id: 'edit',
            label: 'Edit',
            onSelect: () => void navigate(SCHOOL_PATHS.edit(school.id), { state: returnState }),
          },
          { type: 'separator', id: 'separator' },
          school.status === 'ACTIVE'
            ? {
                id: 'deactivate',
                label: 'Deactivate',
                tone: 'danger',
                onSelect: () => {
                  setStatusTarget(school);
                },
              }
            : {
                id: 'activate',
                label: 'Activate',
                onSelect: () => {
                  setStatusTarget(school);
                },
              },
        ]}
        toolbar={
          <div className={styles.page}>
            <div className={styles.toolbar}>
              <TextInput
                label="Search"
                type="search"
                placeholder="School name or code"
                prefix={<Search aria-hidden="true" />}
                maxLength={100}
                value={searchText}
                onChange={(event) => {
                  setSearchText(event.target.value);
                }}
              />
              <Select
                label="Status"
                options={STATUS_FILTER}
                value={query.status}
                placeholder="All statuses"
                clearable
                onChange={(value) => {
                  update({ status: value as SchoolListQuery['status'] });
                }}
              />
              <Select
                label="Board"
                options={(options.data?.boards ?? []).map((board) => ({
                  value: board.code,
                  label: board.name,
                }))}
                value={query.board}
                placeholder="All boards"
                clearable
                disabled={!options.data}
                onChange={(value) => {
                  update({ board: value });
                }}
              />
              <Select
                label="State"
                options={(options.data?.states ?? []).map((state) => ({
                  value: state,
                  label: state,
                }))}
                value={query.state}
                placeholder="All states"
                clearable
                searchable
                disabled={!options.data}
                onChange={(value) => {
                  update({ state: value });
                }}
              />
              <TextInput
                label="City"
                placeholder="Any city"
                maxLength={100}
                value={cityText}
                onChange={(event) => {
                  setCityText(event.target.value);
                }}
              />
            </div>
            <div className={styles.toolbarFooter}>
              <span className={styles.muted} role="status">
                {page
                  ? `${page.totalItems.toLocaleString('en-IN')} ${page.totalItems === 1 ? 'school' : 'schools'}${filtered ? ' match' : ''}`
                  : ''}
              </span>
              {filtered && (
                <Button variant="link" onClick={clearFilters}>
                  Clear search and filters
                </Button>
              )}
            </div>
          </div>
        }
        emptyState={
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No schools match"
              description="Try another search term or clear the filters."
              action={
                <Button variant="secondary" onClick={clearFilters}>
                  Clear search and filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={SchoolIcon}
              title="No schools yet"
              description="Onboard the first school to get started."
              action={
                <Button
                  leadingIcon={<Plus aria-hidden="true" />}
                  onClick={() => void navigate(SCHOOL_PATHS.create)}
                >
                  Onboard school
                </Button>
              }
            />
          )
        }
      />

      <SchoolStatusDialog
        school={statusTarget}
        onClose={() => {
          setStatusTarget(null);
        }}
      />
    </div>
  );
}
