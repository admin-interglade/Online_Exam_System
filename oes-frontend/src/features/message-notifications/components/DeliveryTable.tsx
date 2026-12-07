import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { MessagesSquare, SearchX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useMessageNotifications } from '@/hooks/use-messaging-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type MessageNotificationSummary } from '@/types/messaging';

import { DEFAULT_QUERY, hasFilters, PAGE_SIZE_OPTIONS, toSortField } from '../list-model';
import { CHANNEL_LABEL, formatCount, formatDateTime, orDash } from '../notification-labels';
import { type ListReturnState, MESSAGE_NOTIFICATION_PATHS } from '../paths';
import { type NotificationQueryState } from '../use-notification-query';
import { RetryDialog } from './RetryDialog';
import { FallbackBadge, MessageStatusBadge } from './StatusBadges';

import styles from '../MessageNotifications.module.css';

/**
 * The paginated delivery table of the dashboard and of the history. Every value is shown as the
 * backend returned it: phone numbers arrive masked, and "Send again" exists only for rows whose
 * `allowedActions` lists it.
 */
export function DeliveryTable({
  state,
  timeZone,
  returnPath,
  caption,
  toolbar,
}: {
  state: NotificationQueryState;
  timeZone: string | undefined;
  /** The page this table is on, with its filters: where "back" from a notification leads. */
  returnPath: string;
  caption: string;
  toolbar?: React.ReactNode;
}) {
  const { query, update, clear } = state;
  const navigate = useNavigate();
  const notifications = useMessageNotifications(query);
  const [retryTarget, setRetryTarget] = useState<MessageNotificationSummary | null>(null);
  const returnState: ListReturnState = { listPath: returnPath };
  const filtered = hasFilters(query);
  const page = notifications.data?.page;
  const loadError = notifications.isError ? normalizeApiError(notifications.error) : null;

  const columns: DataTableColumn<MessageNotificationSummary>[] = [
    {
      id: 'reference',
      header: 'Notification ID',
      hideable: false,
      cell: (item) => (
        <Link
          to={MESSAGE_NOTIFICATION_PATHS.detail(item.notificationId)}
          state={returnState}
          className={styles.name}
        >
          {item.reference}
        </Link>
      ),
    },
    { id: 'eventType', header: 'Event type', cell: (item) => item.eventLabel },
    { id: 'recipient', header: 'Recipient', cell: (item) => item.recipientPhone },
    { id: 'channel', header: 'Channel', cell: (item) => CHANNEL_LABEL[item.channel] },
    {
      id: 'template',
      header: 'Template',
      cell: (item) => (
        <span className={styles.stack}>
          <span>{item.templateName}</span>
          {item.templateVersion !== null && (
            <span className={styles.muted}>Version {String(item.templateVersion)}</span>
          )}
        </span>
      ),
    },
    { id: 'provider', header: 'Provider', cell: (item) => orDash(item.provider) },
    {
      id: 'providerMessageId',
      header: 'Provider message ID',
      defaultHidden: true,
      cell: (item) => orDash(item.providerMessageId),
    },
    {
      id: 'status',
      header: 'Status',
      cell: (item) => <MessageStatusBadge status={item.status} />,
    },
    {
      id: 'createdAt',
      header: 'Created',
      sortable: true,
      cell: (item) => formatDateTime(item.createdAt, timeZone),
    },
    {
      id: 'sentAt',
      header: 'Sent',
      sortable: true,
      cell: (item) => formatDateTime(item.sentAt, timeZone),
    },
    {
      id: 'deliveredAt',
      header: 'Delivered',
      cell: (item) => formatDateTime(item.deliveredAt, timeZone),
    },
    {
      id: 'retryCount',
      header: 'Retries',
      align: 'end',
      cell: (item) => formatCount(item.retryCount),
    },
    { id: 'failureReason', header: 'Failure reason', cell: (item) => orDash(item.failureReason) },
    {
      id: 'fallback',
      header: 'Email fallback',
      cell: (item) => <FallbackBadge status={item.fallback.status} />,
    },
  ];

  return (
    <>
      <DataTable
        caption={caption}
        hideCaption
        columns={columns}
        rows={notifications.data?.items ?? []}
        getRowId={(item) => item.notificationId}
        getRowLabel={(item) => item.reference}
        loading={
          notifications.isPending || (notifications.isPlaceholderData && notifications.isFetching)
        }
        error={
          loadError
            ? loadError.kind === 'forbidden'
              ? 'You do not have permission to view the notification history.'
              : loadError.kind === 'validation'
                ? 'The server did not accept these filters. Clear them and try again.'
                : 'The notifications could not be loaded.'
            : false
        }
        onRetry={() => void notifications.refetch()}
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
            onSelect: () =>
              void navigate(MESSAGE_NOTIFICATION_PATHS.detail(item.notificationId), {
                state: returnState,
              }),
          },
          ...(item.allowedActions.includes('RETRY')
            ? [
                {
                  id: 'retry',
                  label: 'Send again',
                  onSelect: () => {
                    setRetryTarget(item);
                  },
                },
              ]
            : []),
        ]}
        toolbar={
          <div className={styles.page}>
            {toolbar}
            <div className={styles.toolbarFooter}>
              <span className={styles.muted} role="status">
                {page
                  ? `${formatCount(page.totalItems)} ${page.totalItems === 1 ? 'notification' : 'notifications'}${filtered ? ' match' : ''}`
                  : ''}
                {timeZone ? ` · Dates and times are in ${timeZone}` : ''}
              </span>
              <span className={styles.inline}>
                <Button
                  variant="link"
                  disabled={notifications.isFetching}
                  onClick={() => void notifications.refetch()}
                >
                  {notifications.isFetching ? 'Refreshing…' : 'Refresh statuses'}
                </Button>
                {filtered && (
                  <Button variant="link" onClick={clear}>
                    Clear filters
                  </Button>
                )}
              </span>
            </div>
          </div>
        }
        emptyState={
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No notifications match"
              description="Try a wider date range or clear the filters."
              action={
                <Button variant="secondary" onClick={clear}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={MessagesSquare}
              title="No notifications yet"
              description="SMS and WhatsApp messages appear here as soon as the portal queues them."
            />
          )
        }
      />
      <RetryDialog
        target={retryTarget}
        onClose={() => {
          setRetryTarget(null);
        }}
      />
    </>
  );
}
