import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Search, SearchX, ShieldCheck, UserPlus } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { type DropdownItem } from '@/components/dropdowns';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAdminUsers } from '@/hooks/use-admin-user-queries';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { normalizeApiError } from '@/services/api/api-error';
import { type AdminUser, type AdminUserListQuery } from '@/types/admin-users';

import { availableCommands } from '../account-actions';
import { formatDateTime, ROLE_LABEL, STATUS_LABEL, who } from '../account-labels';
import { AdminActionDialog, type PendingAction } from '../components/AdminActionDialog';
import { AdminStatusBadge } from '../components/AdminStatusBadge';
import {
  DEFAULT_QUERY,
  hasFilters,
  PAGE_SIZE_OPTIONS,
  readQuery,
  toSortField,
  writeQuery,
} from '../list-model';
import { ADMIN_USER_PATHS, type ListReturnState } from '../paths';

import styles from '../AdminUsers.module.css';

const ROLE_OPTIONS = [
  { value: 'PORTAL_ADMIN', label: ROLE_LABEL.PORTAL_ADMIN },
  { value: 'ORGANIZATION_ADMIN', label: ROLE_LABEL.ORGANIZATION_ADMIN },
];
const STATUS_OPTIONS = [
  { value: 'ACTIVE', label: STATUS_LABEL.ACTIVE },
  { value: 'INVITATION_PENDING', label: STATUS_LABEL.INVITATION_PENDING },
  { value: 'INACTIVE', label: STATUS_LABEL.INACTIVE },
];

/** Portal Admins and Organization Admins of the organization; search and filters live in the URL. */
export function AdminUserListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const accounts = useAdminUsers(query);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [searchText, setSearchText] = useState(query.q);
  const debounced = useDebouncedValue(searchText);

  const update = (changes: Partial<AdminUserListQuery>, resetPage = true) => {
    setSearchParams(writeQuery({ ...query, ...changes, ...(resetPage ? { page: 1 } : {}) }), {
      replace: true,
    });
  };
  useEffect(() => {
    if (debounced !== query.q) update({ q: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debounced]);

  const returnState: ListReturnState = { listSearch: search };
  const filtered = hasFilters(query);
  const page = accounts.data?.page;
  const loadError = accounts.isError ? normalizeApiError(accounts.error) : null;
  const clear = () => {
    setSearchText('');
    setSearchParams(writeQuery({ ...DEFAULT_QUERY, sort: query.sort }), { replace: true });
  };
  const invite = () => void navigate(ADMIN_USER_PATHS.create);

  const columns: DataTableColumn<AdminUser>[] = [
    {
      id: 'name',
      header: 'Name',
      sortable: true,
      hideable: false,
      cell: (account) => (
        <span className={styles.stack}>
          <Link
            to={ADMIN_USER_PATHS.detail(account.id)}
            state={returnState}
            className={styles.name}
          >
            {who(account)}
          </Link>
          {account.isSelf && <span className={styles.muted}>You</span>}
        </span>
      ),
    },
    { id: 'email', header: 'Email', sortable: true, cell: (account) => account.email },
    {
      id: 'role',
      header: 'Role',
      sortable: true,
      cell: (account) => ROLE_LABEL[account.role],
    },
    {
      id: 'status',
      header: 'Status',
      cell: (account) => (
        <span className={styles.stack}>
          <AdminStatusBadge status={account.status} />
          {account.lastActiveOrganizationAdmin && (
            <span className={styles.muted}>Only Organization Admin who can sign in</span>
          )}
        </span>
      ),
    },
    {
      id: 'lastLoginAt',
      header: 'Last sign-in',
      cell: (account) => formatDateTime(account.lastLoginAt),
    },
    {
      id: 'updatedAt',
      header: 'Last updated',
      sortable: true,
      cell: (account) => formatDateTime(account.updatedAt),
    },
  ];

  const rowActions = (account: AdminUser): DropdownItem[] => [
    {
      id: 'view',
      label: 'View',
      onSelect: () => void navigate(ADMIN_USER_PATHS.detail(account.id), { state: returnState }),
    },
    ...(account.allowedActions.includes('EDIT')
      ? [
          {
            id: 'edit',
            label: 'Edit',
            onSelect: () =>
              void navigate(ADMIN_USER_PATHS.edit(account.id), { state: returnState }),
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
        title="Admin users"
        description="Invite Portal Admins and Organization Admins, change roles, deactivate and reactivate accounts, and start password resets."
        actions={
          <Button leadingIcon={<UserPlus aria-hidden="true" />} onClick={invite}>
            Invite admin
          </Button>
        }
      />
      <DataTable
        caption="Admin users"
        hideCaption
        columns={columns}
        rows={accounts.data?.items ?? []}
        getRowId={(account) => account.id}
        getRowLabel={who}
        loading={accounts.isPending || (accounts.isPlaceholderData && accounts.isFetching)}
        error={
          loadError
            ? loadError.kind === 'forbidden'
              ? 'You do not have permission to manage administrator accounts.'
              : 'The administrator accounts could not be loaded.'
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
                label="Role"
                options={ROLE_OPTIONS}
                value={query.role}
                placeholder="All roles"
                clearable
                onChange={(value) => {
                  update({ role: value as AdminUserListQuery['role'] });
                }}
              />
              <Select
                label="Status"
                options={STATUS_OPTIONS}
                value={query.status}
                placeholder="All statuses"
                clearable
                onChange={(value) => {
                  update({ status: value as AdminUserListQuery['status'] });
                }}
              />
            </div>
            <div className={styles.toolbarFooter}>
              <span className={styles.muted} role="status">
                {page
                  ? `${page.totalItems.toLocaleString('en-IN')} ${page.totalItems === 1 ? 'admin' : 'admins'}${filtered ? ' match' : ''}`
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
              title="No admins match"
              description="Try another name or email, or clear the filters."
              action={
                <Button variant="secondary" onClick={clear}>
                  Clear search and filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={ShieldCheck}
              title="No other admins yet"
              description="Invite a Portal Admin or another Organization Admin."
              action={
                <Button leadingIcon={<UserPlus aria-hidden="true" />} onClick={invite}>
                  Invite admin
                </Button>
              }
            />
          )
        }
      />
      <AdminActionDialog
        pending={pending}
        onClose={() => {
          setPending(null);
        }}
      />
    </div>
  );
}
