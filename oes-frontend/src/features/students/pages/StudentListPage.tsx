import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Filter, GitMerge, Inbox, RotateCcw, SearchX, Users } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { Tag } from '@/components/common/Tag';
import { type DropdownItem } from '@/components/dropdowns';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useSchoolChoices } from '@/hooks/use-school-admin-queries';
import { useStudentOptions, useStudents } from '@/hooks/use-student-admin-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type StudentFilters, type StudentSummary } from '@/types/students';

import { StudentStatusBadge } from '../components/StudentStatusBadge';
import { type StatusTarget, StudentStatusDialog } from '../components/StudentStatusDialog';
import { formatDate, shortId, STATUS_LABELS } from '../labels';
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
import { type ListReturnState, STUDENT_PATHS } from '../paths';

import styles from '../Students.module.css';

const TEXT_FIELDS = ['name', 'email', 'mobile'] as const;

/** Students of every school: filters (applied, debounced while typing), sort and pages in the URL. */
export function StudentListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const students = useStudents(query);
  const options = useStudentOptions();
  const schools = useSchoolChoices();
  const [statusTarget, setStatusTarget] = useState<StatusTarget | null>(null);

  // Draft filters: text fields apply after typing pauses; Apply applies everything at once.
  const [draft, setDraft] = useState<StudentFilters>(() => filtersOf(query));
  const debouncedText = useDebouncedValue(`${draft.name}\u0000${draft.email}\u0000${draft.mobile}`);
  const apply = (filters: StudentFilters) => {
    setSearchParams(writeQuery({ ...query, ...filters, page: 1 }), { replace: true });
  };
  useEffect(() => {
    const [name = '', email = '', mobile = ''] = debouncedText.split('\u0000');
    if (name !== query.name || email !== query.email || mobile !== query.mobile) {
      // Applies the whole draft, so a filter chosen meanwhile is not lost.
      apply({ ...draft, name, email, mobile });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debouncedText]);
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
        label: category.isActive ? category.name : `${category.name} (inactive)`,
      })),
    ],
    [options.data],
  );
  const schoolOptions = useMemo(
    () =>
      (schools.data ?? []).map((school) => ({
        value: school.id,
        label: `${school.name} (${school.code})`,
      })),
    [schools.data],
  );
  const labelOf = (list: { value: string; label: string }[], value: string | null) =>
    list.find((item) => item.value === value)?.label ?? value ?? '';

  const applied = filtersOf(query);
  const chips: { key: keyof StudentFilters; label: string }[] = [
    ...TEXT_FIELDS.filter((key) => applied[key].trim() !== '').map((key) => ({
      key,
      label: `${key === 'mobile' ? 'Mobile' : key === 'email' ? 'Email' : 'Name'}: ${applied[key]}`,
    })),
    ...(applied.schoolId
      ? [{ key: 'schoolId' as const, label: `School: ${labelOf(schoolOptions, applied.schoolId)}` }]
      : []),
    ...(applied.category
      ? [
          {
            key: 'category' as const,
            label: `Category: ${labelOf(categoryOptions, applied.category)}`,
          },
        ]
      : []),
    ...(applied.grade !== null
      ? [{ key: 'grade' as const, label: `Grade ${String(applied.grade)}` }]
      : []),
    ...(applied.status
      ? [{ key: 'status' as const, label: `Status: ${STATUS_LABELS[applied.status]}` }]
      : []),
  ];
  const filtered = activeFilterCount(applied) > 0;
  const page = students.data?.page;
  const loadError = students.isError ? normalizeApiError(students.error) : null;
  const returnState: ListReturnState = { listSearch: search };

  const columns: DataTableColumn<StudentSummary>[] = [
    {
      id: 'id',
      header: 'Student ID',
      hideable: true,
      cell: (student) => <span title={student.id}>{shortId(student.id)}</span>,
    },
    {
      id: 'name',
      header: 'Name',
      sortable: true,
      hideable: false,
      cell: (student) => (
        <Link to={STUDENT_PATHS.detail(student.id)} state={returnState} className={styles.name}>
          {student.name}
        </Link>
      ),
    },
    { id: 'email', header: 'Email', sortable: true, cell: (student) => student.email },
    { id: 'mobile', header: 'Mobile', cell: (student) => student.mobile },
    {
      id: 'school',
      header: 'School',
      cell: (student) =>
        student.school?.name ??
        (student.schoolNameOther ? `${student.schoolNameOther} (not listed)` : '—'),
    },
    {
      id: 'category',
      header: 'Category',
      cell: (student) => student.category?.name ?? 'Awaiting review',
    },
    {
      id: 'grade',
      header: 'Grade',
      sortable: true,
      align: 'end',
      cell: (student) => student.grade,
    },
    {
      id: 'status',
      header: 'Status',
      cell: (student) => <StudentStatusBadge status={student.status} />,
    },
    {
      id: 'registeredAt',
      header: 'Registered',
      sortable: true,
      cell: (student) => formatDate(student.registeredAt),
    },
  ];

  const rowActions = (student: StudentSummary): DropdownItem[] => {
    const items: DropdownItem[] = [
      {
        id: 'view',
        label: 'View details',
        onSelect: () => void navigate(STUDENT_PATHS.detail(student.id), { state: returnState }),
      },
    ];
    if (student.status === 'MERGED') return items;
    items.push({
      id: 'edit',
      label: 'Edit profile',
      onSelect: () => void navigate(STUDENT_PATHS.edit(student.id), { state: returnState }),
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

  return (
    <div className={styles.page}>
      <PageHeader
        title="Students"
        description="Search and manage students of every school."
        actions={
          <>
            <Button
              variant="secondary"
              leadingIcon={<Inbox aria-hidden="true" />}
              onClick={() => void navigate(STUDENT_PATHS.changeRequests)}
            >
              Change requests
            </Button>
            <Button
              variant="secondary"
              leadingIcon={<GitMerge aria-hidden="true" />}
              onClick={() => void navigate(STUDENT_PATHS.merge)}
            >
              Merge duplicates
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
              ? 'You do not have permission to view students.'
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
            className={styles.page}
            aria-label="Filter students"
            onSubmit={(event) => {
              event.preventDefault();
              apply(draft);
            }}
          >
            <div className={styles.filters}>
              <TextInput
                label="Student name"
                type="search"
                maxLength={100}
                value={draft.name}
                onChange={(event) => {
                  setDraft({ ...draft, name: event.target.value });
                }}
              />
              <TextInput
                label="Email address"
                type="search"
                maxLength={254}
                value={draft.email}
                onChange={(event) => {
                  setDraft({ ...draft, email: event.target.value });
                }}
              />
              <TextInput
                label="Mobile number"
                type="search"
                inputMode="tel"
                maxLength={20}
                value={draft.mobile}
                onChange={(event) => {
                  setDraft({ ...draft, mobile: event.target.value });
                }}
              />
              <Select
                label="School"
                options={schoolOptions}
                value={draft.schoolId}
                placeholder="All schools"
                clearable
                searchable
                disabled={!schools.data}
                onChange={(value) => {
                  setDraft({ ...draft, schoolId: value });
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
                  setDraft({ ...draft, category: value });
                }}
              />
              <Select
                label="Grade"
                options={(options.data?.grades ?? []).map((grade) => ({
                  value: String(grade),
                  label: `Grade ${String(grade)}`,
                }))}
                value={draft.grade === null ? null : String(draft.grade)}
                placeholder="All grades"
                clearable
                onChange={(value) => {
                  setDraft({ ...draft, grade: value === null ? null : Number(value) });
                }}
              />
              <Select
                label="Account status"
                options={(['ACTIVE', 'PENDING_PAYMENT', 'DEACTIVATED', 'MERGED'] as const).map(
                  (status) => ({
                    value: status,
                    label: STATUS_LABELS[status],
                  }),
                )}
                value={draft.status}
                placeholder="All statuses"
                clearable
                onChange={(value) => {
                  setDraft({ ...draft, status: value as StudentFilters['status'] });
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
              description="Students appear here once they register."
            />
          )
        }
      />
      <StudentStatusDialog
        target={statusTarget}
        onClose={() => {
          setStatusTarget(null);
        }}
      />
    </div>
  );
}
