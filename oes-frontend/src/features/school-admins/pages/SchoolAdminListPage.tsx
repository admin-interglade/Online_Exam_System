import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Search, SearchX, UserPlus, Users } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { type DropdownItem } from '@/components/dropdowns';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useSchoolAdmins, useSchoolChoices } from '@/hooks/use-school-admin-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type SchoolAdminAccount, type SchoolAdminListQuery } from '@/types/school-admins';

import { availableCommands } from '../account-actions';
import { ACCESS_TEXT, formatDateTime } from '../account-labels';
import { AccountActionDialog, type PendingAction } from '../components/AccountActionDialog';
import { AccountStatusBadge } from '../components/AccountStatusBadge';
import {
  DEFAULT_QUERY,
  hasFilters,
  PAGE_SIZE_OPTIONS,
  readQuery,
  toSortField,
  writeQuery,
} from '../list-model';
import { type ListReturnState, SCHOOL_ADMIN_PATHS } from '../paths';

import styles from '../SchoolAdmins.module.css';

const STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'DEACTIVATED', label: 'Deactivated' },
];

/** All School Admins of the organization: search, filters, pages and actions; kept in the URL. */
export function SchoolAdminListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const accounts = useSchoolAdmins(query);
  const schools = useSchoolChoices();
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [searchText, setSearchText] = useState(query.q);
  const debounced = useDebouncedValue(searchText);

  const update = (changes: Partial<SchoolAdminListQuery>, resetPage = true) => {
    setSearchParams(writeQuery({ ...query, ...changes, ...(resetPage ? { page: 1 } : {}) }), {
      replace: true,
    });
  };
  useEffect(() => {
    if (debounced !== query.q) update({ q: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debounced]);

  const returnState: ListReturnState = { listSearch: search };
  const schoolOptions = useMemo(
    () =>
      (schools.data ?? []).map((school) => ({
        value: school.id,
        label: `${school.name} (${school.code})${school.status === 'DEACTIVATED' ? ' – deactivated' : ''}`,
      })),
    [schools.data],
  );
  const filtered = hasFilters(query);
  const page = accounts.data?.page;
  const loadError = accounts.isError ? normalizeApiError(accounts.error) : null;
  const clear = () => {
    setSearchText('');
    setSearchParams(writeQuery({ ...DEFAULT_QUERY, sort: query.sort }), { replace: true });
  };

  const columns: DataTableColumn<SchoolAdminAccount>[] = [
    {
      id: 'name',
      header: 'Name',
      sortable: true,
      hideable: false,
      cell: (account) => (
        <Link
          to={SCHOOL_ADMIN_PATHS.detail(account.id)}
          state={returnState}
          className={styles.name}
        >
          {account.name ?? account.email}
        </Link>
      ),
    },
    { id: 'email', header: 'Email', sortable: true, cell: (account) => account.email },
    { id: 'mobile', header: 'Contact number', cell: (account) => account.mobile },
    {
      id: 'school',
      header: 'School',
      cell: (account) =>
        account.school ? (
          <span className={styles.stack}>
            <span>{account.school.name}</span>
            <span className={styles.muted}>
              {account.school.code}
              {account.school.status === 'DEACTIVATED' ? ' · deactivated' : ''}
            </span>
          </span>
        ) : (
          '—'
        ),
    },
    {
      id: 'status',
      header: 'Status',
      cell: (account) => (
        <span className={styles.stack}>
          <AccountStatusBadge status={account.status} />
          {account.status === 'ACTIVE' && account.access !== 'CAN_SIGN_IN' && (
            <span className={styles.muted}>{ACCESS_TEXT[account.access]}</span>
          )}
        </span>
      ),
    },
    {
      id: 'updatedAt',
      header: 'Last updated',
      sortable: true,
      cell: (account) => formatDateTime(account.updatedAt),
    },
  ];

  const rowActions = (account: SchoolAdminAccount): DropdownItem[] => [
    {
      id: 'view',
      label: 'View',
      onSelect: () => void navigate(SCHOOL_ADMIN_PATHS.detail(account.id), { state: returnState }),
    },
    ...(account.allowedActions.includes('EDIT')
      ? [
          {
            id: 'edit',
            label: 'Edit',
            onSelect: () =>
              void navigate(SCHOOL_ADMIN_PATHS.edit(account.id), { state: returnState }),
          },
        ]
      : []),
    ...availableCommands(account).map((item) => ({
      id: item.command,
      label: item.label,
      tone: item.danger ? ('danger' as const) : ('default' as const),
      onSelect: () => {
        setPending({ account, command: item.command });
      },
    })),
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="School Admins"
        description="Create, edit, deactivate and reactivate School Admin accounts, and start password resets."
        actions={
          <Button
            leadingIcon={<UserPlus aria-hidden="true" />}
            onClick={() => void navigate(SCHOOL_ADMIN_PATHS.create)}
          >
            Add School Admin
          </Button>
        }
      />
      <DataTable
        caption="School Admins"
        hideCaption
        columns={columns}
        rows={accounts.data?.items ?? []}
        getRowId={(account) => account.id}
        getRowLabel={(account) => account.name ?? account.email}
        loading={accounts.isPending || (accounts.isPlaceholderData && accounts.isFetching)}
        error={
          loadError
            ? loadError.kind === 'forbidden'
              ? 'You do not have permission to manage School Admins.'
              : 'The School Admins could not be loaded.'
            : false
        }
        onRetry={() => void accounts.refetch()}
        sort={{ columnId: query.sort.field, direction: query.sort.direction }}
        onSortChange={(next) => {
          update({
            sort: next
              ? { field: toSortField(next.columnId), direction: next.direction }
              : DEFAULT_QUERY.sort,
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
        rowActions={rowActions}
        toolbar={
          <div className={styles.page}>
            <div className={styles.toolbar}>
              <TextInput
                label="Search"
                type="search"
                placeholder="Name or email"
                prefix={<Search aria-hidden="true" />}
                maxLength={100}
                value={searchText}
                onChange={(event) => {
                  setSearchText(event.target.value);
                }}
              />
              <Select
                label="School"
                options={schoolOptions}
                value={query.schoolId}
                placeholder={schools.isError ? 'Schools could not be loaded' : 'All schools'}
                clearable
                searchable
                disabled={!schools.data}
                onChange={(value) => {
                  update({ schoolId: value });
                }}
              />
              <Select
                label="Status"
                options={STATUS_OPTIONS}
                value={query.status}
                placeholder="All statuses"
                clearable
                onChange={(value) => {
                  update({ status: value as SchoolAdminListQuery['status'] });
                }}
              />
            </div>
            <div className={styles.toolbarFooter}>
              <span className={styles.muted} role="status">
                {page
                  ? `${page.totalItems.toLocaleString('en-IN')} ${page.totalItems === 1 ? 'School Admin' : 'School Admins'}${filtered ? ' match' : ''}`
                  : ''}
              </span>
              {filtered && (
                <Button variant="link" onClick={clear}>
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
              title="No School Admins match"
              description="Try another name or email, or clear the filters."
              action={
                <Button variant="secondary" onClick={clear}>
                  Clear search and filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={Users}
              title="No School Admins yet"
              description="Add one to give a school access."
              action={
                <Button
                  leadingIcon={<UserPlus aria-hidden="true" />}
                  onClick={() => void navigate(SCHOOL_ADMIN_PATHS.create)}
                >
                  Add School Admin
                </Button>
              }
            />
          )
        }
      />
      <AccountActionDialog
        pending={pending}
        onClose={() => {
          setPending(null);
        }}
      />
    </div>
  );
}
