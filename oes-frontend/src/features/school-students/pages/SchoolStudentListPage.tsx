import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { FileUp, Filter, RotateCcw, SearchX, UserPlus, Users } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { Tag } from '@/components/common/Tag';
import { type DropdownItem } from '@/components/dropdowns';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { BULK_UPLOAD_PATHS } from '@/features/school-bulk-uploads/paths';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useSchoolStudentOptions, useSchoolStudents } from '@/hooks/use-school-students-queries';
import { normalizeApiError } from '@/services/api/api-error';
import {
  ACTIVATION_STATUSES,
  CONSENT_STATUSES,
  SCHOOL_STUDENT_STATUSES,
  type SchoolStudentFilters,
  type SchoolStudentSummary,
} from '@/types/school-students';

import { StatusChangeDialog, type StatusTarget } from '../components/StatusChangeDialog';
import { ActivationBadge, ConsentBadge, StudentStatusBadge } from '../components/StudentBadges';
import {
  ACTIVATION_LABELS,
  categoryLabel,
  CONSENT_LABELS,
  formatDate,
  STATUS_LABELS,
} from '../labels';
import {
  activeFilterCount,
  DEFAULT_QUERY,
  EMPTY_FILTERS,
  filtersOf,
  PAGE_SIZE_OPTIONS,
  readQuery,
  toSortField,
  writeQuery,
} from '../list-model';
import { type ListReturnState, SCHOOL_STUDENT_PATHS } from '../paths';

import styles from '../SchoolStudents.module.css';

/**
 * The school's students. Search, filters, sort and page live in the URL; the backend limits the
 * list to the admin's school, so no school filter exists.
 */
export function SchoolStudentListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const students = useSchoolStudents(query);
  const options = useSchoolStudentOptions();
  const [statusTarget, setStatusTarget] = useState<StatusTarget | null>(null);

  const [draft, setDraft] = useState<SchoolStudentFilters>(() => filtersOf(query));
  const debouncedQ = useDebouncedValue(draft.q);
  const apply = (filters: SchoolStudentFilters) => {
    setSearchParams(writeQuery({ ...query, ...filters, page: 1 }), { replace: true });
  };
  useEffect(() => {
    if (debouncedQ !== query.q) apply({ ...draft, q: debouncedQ });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debouncedQ]);
  // Keep the draft in step when the URL changes from elsewhere (back button, chips).
  const [shownSearch, setShownSearch] = useState(searchParams.toString());
  if (shownSearch !== searchParams.toString()) {
    setShownSearch(searchParams.toString());
    setDraft(filtersOf(query));
  }
  const reset = () => {
    setDraft(EMPTY_FILTERS);
    apply(EMPTY_FILTERS);
  };

  const categoryOptions = useMemo(
    () => [
      { value: 'PENDING_REVIEW', label: 'Awaiting category review' },
      ...(options.data?.categories ?? []).map((category) => ({
        value: category.id,
        label: category.name,
      })),
    ],
    [options.data],
  );
  const gradeOptions = (options.data?.grades ?? []).map((grade) => ({
    value: String(grade.value),
    label: grade.label,
  }));

  const applied = filtersOf(query);
  const chips: { key: keyof SchoolStudentFilters; label: string }[] = [];
  if (applied.q.trim() !== '') chips.push({ key: 'q', label: `Search: ${applied.q}` });
  if (applied.grade !== null) chips.push({ key: 'grade', label: `Grade ${String(applied.grade)}` });
  if (applied.category) {
    chips.push({
      key: 'category',
      label: `Category: ${categoryOptions.find((item) => item.value === applied.category)?.label ?? applied.category}`,
    });
  }
  if (applied.status)
    chips.push({ key: 'status', label: `Status: ${STATUS_LABELS[applied.status]}` });
  if (applied.activation) {
    chips.push({ key: 'activation', label: ACTIVATION_LABELS[applied.activation] });
  }
  if (applied.consent)
    chips.push({ key: 'consent', label: `Consent: ${CONSENT_LABELS[applied.consent]}` });

  const filtered = activeFilterCount(applied) > 0;
  const page = students.data?.page;
  const loadError = students.isError ? normalizeApiError(students.error) : null;
  const returnState: ListReturnState = { listSearch: search };

  const columns: DataTableColumn<SchoolStudentSummary>[] = [
    {
      id: 'name',
      header: 'Name',
      sortable: true,
      hideable: false,
      cell: (student) => (
        <div className={styles.stack}>
          <Link
            to={SCHOOL_STUDENT_PATHS.detail(student.id)}
            state={returnState}
            className={styles.name}
          >
            {student.name}
          </Link>
          <span className={styles.muted}>{student.email}</span>
        </div>
      ),
    },
    { id: 'mobile', header: 'Mobile', cell: (student) => student.mobile },
    {
      id: 'grade',
      header: 'Grade',
      sortable: true,
      align: 'end',
      cell: (student) => student.grade,
    },
    { id: 'category', header: 'Category', cell: (student) => categoryLabel(student.category) },
    {
      id: 'status',
      header: 'Status',
      cell: (student) => <StudentStatusBadge status={student.status} />,
    },
    {
      id: 'activation',
      header: 'Activation',
      cell: (student) => <ActivationBadge status={student.activation} />,
    },
    {
      id: 'consent',
      header: 'Guardian consent',
      cell: (student) => <ConsentBadge status={student.consent} />,
    },
    {
      id: 'registeredAt',
      header: 'Registered',
      sortable: true,
      cell: (student) => formatDate(student.registeredAt),
    },
  ];

  const rowActions = (student: SchoolStudentSummary): DropdownItem[] => {
    const items: DropdownItem[] = [
      {
        id: 'view',
        label: 'View details',
        onSelect: () =>
          void navigate(SCHOOL_STUDENT_PATHS.detail(student.id), { state: returnState }),
      },
    ];
    if (student.status === 'MERGED') return items;
    items.push({
      id: 'edit',
      label: 'Edit details',
      onSelect: () => void navigate(SCHOOL_STUDENT_PATHS.edit(student.id), { state: returnState }),
    });
    items.push(
      student.status === 'DEACTIVATED'
        ? {
            id: 'reactivate',
            label: 'Reactivate',
            onSelect: () => {
              setStatusTarget({ student, action: 'reactivate' });
            },
          }
        : {
            id: 'deactivate',
            label: 'Deactivate',
            tone: 'danger',
            onSelect: () => {
              setStatusTarget({ student, action: 'deactivate' });
            },
          },
    );
    return items;
  };

  const select = <K extends keyof SchoolStudentFilters>(key: K, value: SchoolStudentFilters[K]) => {
    setDraft({ ...draft, [key]: value });
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Students"
        description={
          options.data
            ? `Students of ${options.data.school.name}.`
            : 'Register and manage the students of your school.'
        }
        actions={
          <>
            <Button
              variant="secondary"
              leadingIcon={<FileUp aria-hidden="true" />}
              onClick={() => void navigate(BULK_UPLOAD_PATHS.upload)}
            >
              Bulk upload
            </Button>
            <Button
              leadingIcon={<UserPlus aria-hidden="true" />}
              onClick={() => void navigate(SCHOOL_STUDENT_PATHS.register)}
            >
              Register student
            </Button>
          </>
        }
      />
      <DataTable
        caption="Students"
        hideCaption
        columns={columns}
        rows={students.data?.items ?? []}
        getRowId={(student) => student.id}
        getRowLabel={(student) => student.name}
        loading={students.isPending || (students.isPlaceholderData && students.isFetching)}
        error={
          loadError
            ? loadError.kind === 'forbidden'
              ? 'You do not have permission to view the students of a school.'
              : 'The students could not be loaded.'
            : false
        }
        onRetry={() => void students.refetch()}
        sort={{ columnId: query.sort.field, direction: query.sort.direction }}
        onSortChange={(next) => {
          setSearchParams(
            writeQuery({
              ...query,
              page: 1,
              sort: next
                ? { field: toSortField(next.columnId), direction: next.direction }
                : DEFAULT_QUERY.sort,
            }),
            { replace: true },
          );
        }}
        pagination={
          page
            ? {
                page: query.page,
                pageSize: query.pageSize,
                totalItems: page.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: (next) => {
                  setSearchParams(writeQuery({ ...query, page: next }), { replace: true });
                },
                onPageSizeChange: (next) => {
                  setSearchParams(writeQuery({ ...query, pageSize: next, page: 1 }), {
                    replace: true,
                  });
                },
              }
            : undefined
        }
        rowActions={rowActions}
        toolbar={
          <form
            className={styles.toolbar}
            aria-label="Filter students"
            onSubmit={(event) => {
              event.preventDefault();
              apply(draft);
            }}
          >
            <div className={styles.filters}>
              <TextInput
                label="Search"
                type="search"
                placeholder="Name, email or mobile"
                maxLength={100}
                value={draft.q}
                onChange={(event) => {
                  select('q', event.target.value);
                }}
              />
              <Select
                label="Grade"
                options={gradeOptions}
                value={draft.grade === null ? null : String(draft.grade)}
                placeholder="All grades"
                clearable
                onChange={(value) => {
                  select('grade', value === null ? null : Number(value));
                }}
              />
              <Select
                label="Category"
                options={categoryOptions}
                value={draft.category}
                placeholder="All categories"
                clearable
                disabled={!options.data}
                onChange={(value) => {
                  select('category', value);
                }}
              />
              <Select
                label="Account status"
                options={SCHOOL_STUDENT_STATUSES.map((status) => ({
                  value: status,
                  label: STATUS_LABELS[status],
                }))}
                value={draft.status}
                placeholder="All statuses"
                clearable
                onChange={(value) => {
                  select('status', value as SchoolStudentFilters['status']);
                }}
              />
              <Select
                label="Activation"
                options={ACTIVATION_STATUSES.map((status) => ({
                  value: status,
                  label: ACTIVATION_LABELS[status],
                }))}
                value={draft.activation}
                placeholder="Any activation"
                clearable
                onChange={(value) => {
                  select('activation', value as SchoolStudentFilters['activation']);
                }}
              />
              <Select
                label="Guardian consent"
                options={CONSENT_STATUSES.map((status) => ({
                  value: status,
                  label: CONSENT_LABELS[status],
                }))}
                value={draft.consent}
                placeholder="Any consent"
                clearable
                onChange={(value) => {
                  select('consent', value as SchoolStudentFilters['consent']);
                }}
              />
            </div>
            <div className={styles.toolbarFooter}>
              <div className={styles.chips} aria-label="Active filters">
                {chips.map((chip) => (
                  <Tag
                    key={chip.key}
                    label={chip.label}
                    onRemove={() => {
                      apply({ ...applied, [chip.key]: EMPTY_FILTERS[chip.key] });
                    }}
                  />
                ))}
              </div>
              <div className={styles.inline}>
                <span className={styles.muted} role="status">
                  {page
                    ? `${page.totalItems.toLocaleString('en-IN')} ${page.totalItems === 1 ? 'student' : 'students'}${filtered ? ' match' : ''}`
                    : ''}
                </span>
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
              title="No students match"
              description="Change the filters or reset them."
              action={
                <Button variant="secondary" onClick={reset}>
                  Reset filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={Users}
              title="No students yet"
              description="Register students one by one, or upload a spreadsheet to register many at once."
              action={
                <Button onClick={() => void navigate(SCHOOL_STUDENT_PATHS.register)}>
                  Register student
                </Button>
              }
            />
          )
        }
      />
      <StatusChangeDialog
        target={statusTarget}
        onClose={() => {
          setStatusTarget(null);
        }}
      />
    </div>
  );
}
