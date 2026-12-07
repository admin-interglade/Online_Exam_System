import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Megaphone, Plus, Search, SearchX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DatePicker } from '@/components/inputs/DatePicker';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useBroadcasts, useBroadcastTargetOptions } from '@/hooks/use-broadcast-queries';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { normalizeApiError } from '@/services/api/api-error';
import { type BroadcastListQuery, type BroadcastSummary } from '@/types/broadcasts';

import {
  CHANNEL_LABEL,
  channelList,
  formatCount,
  formatDateTime,
  STATUS_LABEL,
  TARGET_LABEL,
} from '../broadcast-labels';
import { BroadcastStatusBadge } from '../components/BroadcastStatusBadge';
import { CancelBroadcastDialog, type CancelTarget } from '../components/CancelBroadcastDialog';
import {
  CHANNELS,
  DEFAULT_QUERY,
  hasFilters,
  PAGE_SIZE_OPTIONS,
  readQuery,
  SEARCH_LIMIT,
  STATUSES,
  TARGET_TYPES,
  toSortField,
  writeQuery,
} from '../list-model';
import { BROADCAST_PATHS, type ListReturnState } from '../paths';

import styles from '../Broadcasts.module.css';

const STATUS_OPTIONS = STATUSES.map((value) => ({ value, label: STATUS_LABEL[value] }));
const CHANNEL_OPTIONS = CHANNELS.map((value) => ({ value, label: CHANNEL_LABEL[value] }));
const TARGET_OPTIONS = TARGET_TYPES.map((value) => ({ value, label: TARGET_LABEL[value] }));
const number = (value: number) => formatCount(value);

/** Every broadcast of the organization; search, filters, sort and page live in the URL. */
export function BroadcastListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const can = useAccess();
  const canManage = can({ allPermissions: ['broadcasts:manage'] });
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const broadcasts = useBroadcasts(query);
  const options = useBroadcastTargetOptions();
  const timeZone = options.data?.timeZone;
  const [text, setText] = useState(query.q);
  const debounced = useDebouncedValue(text);
  const [cancelTarget, setCancelTarget] = useState<CancelTarget | null>(null);

  const update = (changes: Partial<BroadcastListQuery>, resetPage = true) => {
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
  const page = broadcasts.data?.page;
  const loadError = broadcasts.isError ? normalizeApiError(broadcasts.error) : null;
  const clear = () => {
    setText('');
    setSearchParams(writeQuery({ ...DEFAULT_QUERY, sort: query.sort }), { replace: true });
  };
  const open = (item: BroadcastSummary, hash = '') =>
    void navigate(`${BROADCAST_PATHS.detail(item.broadcastId)}${hash}`, { state: returnState });

  const columns: DataTableColumn<BroadcastSummary>[] = [
    {
      id: 'title',
      header: 'Title',
      sortable: true,
      hideable: false,
      cell: (item) => (
        <span className={styles.stack}>
          <Link
            to={BROADCAST_PATHS.detail(item.broadcastId)}
            state={returnState}
            className={styles.name}
          >
            {item.title}
          </Link>
          <span className={styles.muted}>{item.reference}</span>
        </span>
      ),
    },
    { id: 'targetType', header: 'Target audience', cell: (item) => item.targetTypeLabel },
    { id: 'channels', header: 'Channels', cell: (item) => channelList(item.channels) },
    {
      id: 'scheduledAt',
      header: 'Scheduled for',
      sortable: true,
      cell: (item) =>
        item.sendMode === 'IMMEDIATE'
          ? 'Sent immediately'
          : formatDateTime(item.scheduledAt, timeZone),
    },
    {
      id: 'status',
      header: 'Status',
      cell: (item) => <BroadcastStatusBadge status={item.status} />,
    },
    {
      id: 'totalRecipients',
      header: 'Recipients',
      align: 'end',
      cell: (item) => number(item.totalRecipients),
    },
    { id: 'sentCount', header: 'Sent', align: 'end', cell: (item) => number(item.sentCount) },
    {
      id: 'deliveredCount',
      header: 'Delivered',
      align: 'end',
      cell: (item) => number(item.deliveredCount),
    },
    { id: 'failedCount', header: 'Failed', align: 'end', cell: (item) => number(item.failedCount) },
    {
      id: 'createdAt',
      header: 'Created',
      sortable: true,
      cell: (item) => formatDateTime(item.createdAt, timeZone),
    },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Broadcast announcements"
        description="Announcements sent to groups of students by email, SMS and in-app notification."
        actions={
          canManage ? (
            <Button
              leadingIcon={<Plus aria-hidden="true" />}
              onClick={() => void navigate(BROADCAST_PATHS.create, { state: returnState })}
            >
              New broadcast
            </Button>
          ) : undefined
        }
      />
      <DataTable
        caption="Broadcast announcements"
        hideCaption
        columns={columns}
        rows={broadcasts.data?.items ?? []}
        getRowId={(item) => item.broadcastId}
        getRowLabel={(item) => item.title}
        loading={broadcasts.isPending || (broadcasts.isPlaceholderData && broadcasts.isFetching)}
        error={
          loadError
            ? loadError.kind === 'forbidden'
              ? 'You do not have permission to view broadcasts.'
              : loadError.kind === 'validation'
                ? 'The server did not accept these filters. Clear them and try again.'
                : 'The broadcasts could not be loaded.'
            : false
        }
        onRetry={() => void broadcasts.refetch()}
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
        rowActions={(item) => [
          {
            id: 'view',
            label: 'View details',
            onSelect: () => {
              open(item);
            },
          },
          {
            id: 'statistics',
            label: 'View delivery statistics',
            onSelect: () => {
              open(item, '#statistics');
            },
          },
          {
            id: 'failed',
            label: 'View failed deliveries',
            onSelect: () => {
              open(item, '#failed');
            },
          },
          // Offered only when the server says the broadcast can still be changed or cancelled.
          ...(item.allowedActions.includes('EDIT')
            ? [
                {
                  id: 'edit',
                  label: 'Edit',
                  onSelect: () =>
                    void navigate(BROADCAST_PATHS.edit(item.broadcastId), { state: returnState }),
                },
              ]
            : []),
          ...(item.allowedActions.includes('CANCEL')
            ? [
                {
                  id: 'cancel',
                  label: 'Cancel broadcast',
                  onSelect: () => {
                    setCancelTarget({ broadcastId: item.broadcastId, title: item.title });
                  },
                },
              ]
            : []),
        ]}
        toolbar={
          <div className={styles.page}>
            <div className={styles.toolbar}>
              <TextInput
                label="Search"
                type="search"
                placeholder="Title or reference"
                prefix={<Search aria-hidden="true" />}
                maxLength={SEARCH_LIMIT}
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                }}
              />
              <Select
                label="Status"
                options={STATUS_OPTIONS}
                value={query.status}
                placeholder="All statuses"
                clearable
                onChange={(value) => {
                  update({ status: value as BroadcastListQuery['status'] });
                }}
              />
              <Select
                label="Channel"
                options={CHANNEL_OPTIONS}
                value={query.channel}
                placeholder="All channels"
                clearable
                onChange={(value) => {
                  update({ channel: value as BroadcastListQuery['channel'] });
                }}
              />
              <Select
                label="Target audience"
                options={TARGET_OPTIONS}
                value={query.targetType}
                placeholder="All audiences"
                clearable
                onChange={(value) => {
                  update({ targetType: value as BroadcastListQuery['targetType'] });
                }}
              />
              <DatePicker
                label="Sent or scheduled from"
                value={query.from}
                max={query.to ?? undefined}
                onChange={(value) => {
                  update({ from: value });
                }}
              />
              <DatePicker
                label="Sent or scheduled to"
                value={query.to}
                min={query.from ?? undefined}
                onChange={(value) => {
                  update({ to: value });
                }}
              />
            </div>
            <div className={styles.toolbarFooter}>
              <span className={styles.muted} role="status">
                {page
                  ? `${formatCount(page.totalItems)} ${page.totalItems === 1 ? 'broadcast' : 'broadcasts'}${filtered ? ' match' : ''}`
                  : ''}
                {timeZone ? ` · Dates and times are in ${timeZone}` : ''}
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
              title="No broadcasts match"
              description="Try a wider date range or clear the filters."
              action={
                <Button variant="secondary" onClick={clear}>
                  Clear search and filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={Megaphone}
              title="No broadcasts yet"
              description="Send an announcement to all students or to a school, category or exam level."
              action={
                canManage ? (
                  <Button onClick={() => void navigate(BROADCAST_PATHS.create)}>
                    New broadcast
                  </Button>
                ) : undefined
              }
            />
          )
        }
      />
      <CancelBroadcastDialog
        target={cancelTarget}
        onClose={() => {
          setCancelTarget(null);
        }}
      />
    </div>
  );
}
