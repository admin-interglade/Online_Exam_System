import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { BellRing, SearchX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DatePicker } from '@/components/inputs/DatePicker';
import { Select } from '@/components/inputs/Select';
import { DataTable, type DataTableColumn } from '@/components/tables';
import {
  useStudentHistoryOptions,
  useStudentNotificationHistory,
} from '@/hooks/use-messaging-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type StudentHistoryQuery, type StudentNotification } from '@/types/messaging';

import { STUDENT_NOTIFICATION_PATHS } from '../paths';
import {
  CHANNEL_LABEL,
  formatDateTime,
  hasHistoryFilters,
  HISTORY_CHANNELS,
  PAGE_SIZE_OPTIONS,
  readHistoryQuery,
  STATUS_STYLE,
  writeHistoryQuery,
} from '../preferences-model';

import styles from '../NotificationPreferences.module.css';

/** The signed-in student's own notifications on every channel, as the backend returns them. */
export function StudentNotificationHistoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = useMemo(() => readHistoryQuery(searchParams), [searchParams]);
  const history = useStudentNotificationHistory(query);
  const options = useStudentHistoryOptions();
  const timeZone = options.data?.timeZone;
  const loadError = history.isError ? normalizeApiError(history.error) : null;
  const filtered = hasHistoryFilters(query);
  const page = history.data?.page;

  const update = (changes: Partial<StudentHistoryQuery>, resetPage = true) => {
    setSearchParams(
      writeHistoryQuery({ ...query, ...changes, ...(resetPage ? { page: 1 } : {}) }),
      { replace: true },
    );
  };
  const clear = () => {
    setSearchParams(writeHistoryQuery({ ...query, channel: null, from: null, to: null, page: 1 }), {
      replace: true,
    });
  };
  const channelOptions = (
    options.data?.channels ?? HISTORY_CHANNELS.map((code) => ({ code, label: CHANNEL_LABEL[code] }))
  )
    .filter((channel) => (HISTORY_CHANNELS as readonly string[]).includes(channel.code))
    .map((channel) => ({ value: channel.code, label: channel.label }));

  const columns: DataTableColumn<StudentNotification>[] = [
    {
      id: 'createdAt',
      header: 'Date and time',
      hideable: false,
      cell: (item) => formatDateTime(item.sentAt ?? item.createdAt, timeZone),
    },
    { id: 'eventType', header: 'Notification', cell: (item) => item.eventLabel },
    { id: 'channel', header: 'Channel', cell: (item) => CHANNEL_LABEL[item.channel] },
    { id: 'recipient', header: 'Sent to', cell: (item) => item.recipient },
    {
      id: 'status',
      header: 'Status',
      cell: (item) => (
        <Badge tone={STATUS_STYLE[item.status].tone}>{STATUS_STYLE[item.status].label}</Badge>
      ),
    },
    { id: 'description', header: 'Description', cell: (item) => item.description },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Notification history"
        description="SMS, WhatsApp and email notifications the portal sent to you, newest first. Phone numbers and email addresses are partly hidden."
        actions={
          <Link to={STUDENT_NOTIFICATION_PATHS.preferences}>Change notification preferences</Link>
        }
      />
      <DataTable
        caption="Notification history"
        hideCaption
        columns={columns}
        rows={history.data?.items ?? []}
        getRowId={(item) => `${item.channel}-${item.id}`}
        getRowLabel={(item) => item.eventLabel}
        showColumnToggle={false}
        loading={history.isPending || (history.isPlaceholderData && history.isFetching)}
        error={
          loadError
            ? loadError.kind === 'forbidden'
              ? 'You do not have permission to view this notification history.'
              : loadError.kind === 'validation'
                ? 'The server did not accept these filters. Clear them and try again.'
                : 'Your notifications could not be loaded.'
            : false
        }
        onRetry={() => void history.refetch()}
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
        toolbar={
          <div className={styles.page}>
            <div className={styles.toolbar} role="group" aria-label="Filters">
              <Select
                label="Channel"
                options={channelOptions}
                value={query.channel}
                placeholder="All channels"
                clearable
                onChange={(value) => {
                  update({ channel: value as StudentHistoryQuery['channel'] });
                }}
              />
              <DatePicker
                label="From"
                value={query.from}
                max={query.to ?? undefined}
                onChange={(value) => {
                  update({ from: value });
                }}
              />
              <DatePicker
                label="To"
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
                  ? `${page.totalItems.toLocaleString('en-IN')} ${page.totalItems === 1 ? 'notification' : 'notifications'}${filtered ? ' match' : ''}`
                  : ''}
                {timeZone ? ` · Dates and times are in ${timeZone}` : ''}
              </span>
              {filtered && (
                <Button variant="link" onClick={clear}>
                  Clear filters
                </Button>
              )}
            </div>
          </div>
        }
        emptyState={
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No notifications match"
              description="Try another channel or a wider date range."
              action={
                <Button variant="secondary" onClick={clear}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={BellRing}
              title="No notifications yet"
              description="Messages about your registration, payments, exams and results will be listed here."
            />
          )
        }
      />
    </div>
  );
}
