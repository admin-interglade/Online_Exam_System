import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { MailCheck, Search, SearchX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DatePicker } from '@/components/inputs/DatePicker';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useEmailNotificationOptions, useEmailNotifications } from '@/hooks/use-email-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type EmailNotificationListQuery, type EmailNotificationSummary } from '@/types/email';

import { DeliveryStatusBadge } from '../components/DeliveryStatusBadge';
import {
  DEFAULT_QUERY,
  hasFilters,
  PAGE_SIZE_OPTIONS,
  readQuery,
  STATUSES,
  TEXT_FILTERS,
  TEXT_LIMITS,
  type TextFilter,
  toSortField,
  writeQuery,
} from '../list-model';
import { formatDateTime, orDash, STATUS_LABEL } from '../notification-labels';
import { EMAIL_NOTIFICATION_PATHS, type ListReturnState } from '../paths';

import styles from '../EmailNotifications.module.css';

const STATUS_OPTIONS = STATUSES.map((status) => ({ value: status, label: STATUS_LABEL[status] }));
const textsOf = (query: EmailNotificationListQuery): Record<TextFilter, string> => ({
  q: query.q,
  recipient: query.recipient,
  referenceModule: query.referenceModule,
  referenceId: query.referenceId,
});

/** Every email the organization queued; filters, sort and page live in the URL. */
export function NotificationListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const notifications = useEmailNotifications(query);
  const options = useEmailNotificationOptions();
  const timeZone = options.data?.timeZone;
  const [texts, setTexts] = useState(() => textsOf(query));
  const debounced = useDebouncedValue(texts);

  const update = (changes: Partial<EmailNotificationListQuery>, resetPage = true) => {
    setSearchParams(writeQuery({ ...query, ...changes, ...(resetPage ? { page: 1 } : {}) }), {
      replace: true,
    });
  };
  useEffect(() => {
    if (TEXT_FILTERS.some((key) => debounced[key] !== query[key])) update(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debounced]);

  const returnState: ListReturnState = { listSearch: search };
  const filtered = hasFilters(query);
  const page = notifications.data?.page;
  const loadError = notifications.isError ? normalizeApiError(notifications.error) : null;
  const clear = () => {
    setTexts(textsOf(DEFAULT_QUERY));
    setSearchParams(writeQuery({ ...DEFAULT_QUERY, sort: query.sort }), { replace: true });
  };
  const textInput = (key: TextFilter) => ({
    maxLength: TEXT_LIMITS[key],
    value: texts[key],
    onChange: (event: { target: { value: string } }) => {
      setTexts((current) => ({ ...current, [key]: event.target.value }));
    },
  });

  const columns: DataTableColumn<EmailNotificationSummary>[] = [
    {
      id: 'reference',
      header: 'Notification ID',
      hideable: false,
      cell: (item) => (
        <Link
          to={EMAIL_NOTIFICATION_PATHS.detail(item.notificationId)}
          state={returnState}
          className={styles.name}
        >
          {item.reference}
        </Link>
      ),
    },
    { id: 'eventType', header: 'Event type', cell: (item) => item.eventLabel },
    {
      id: 'recipient',
      header: 'Recipient',
      cell: (item) => (
        <span className={styles.stack}>
          <span>{item.recipientEmail}</span>
          {item.recipientName && <span className={styles.muted}>{item.recipientName}</span>}
        </span>
      ),
    },
    {
      id: 'template',
      header: 'Template',
      cell: (item) => (
        <span className={styles.stack}>
          <span>{item.templateName}</span>
          <span className={styles.muted}>Version {String(item.templateVersion)}</span>
        </span>
      ),
    },
    { id: 'subject', header: 'Subject', cell: (item) => item.subject },
    {
      id: 'status',
      header: 'Delivery status',
      cell: (item) => <DeliveryStatusBadge status={item.status} />,
    },
    { id: 'provider', header: 'Provider', cell: (item) => orDash(item.provider) },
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
      cell: (item) => item.retryCount.toLocaleString('en-IN'),
    },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Email notifications"
        description="Every email the portal queued, with its template version and delivery status. This page is read-only."
      />
      <DataTable
        caption="Email notifications"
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
              ? 'You do not have permission to view the email notification history.'
              : loadError.kind === 'validation'
                ? 'The server did not accept these filters. Clear them and try again.'
                : 'The email notifications could not be loaded.'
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
              void navigate(EMAIL_NOTIFICATION_PATHS.detail(item.notificationId), {
                state: returnState,
              }),
          },
        ]}
        toolbar={
          <div className={styles.page}>
            <div className={styles.toolbar}>
              <TextInput
                label="Search"
                type="search"
                placeholder="ID, subject, recipient or template"
                prefix={<Search aria-hidden="true" />}
                {...textInput('q')}
              />
              <TextInput
                label="Recipient email"
                type="search"
                placeholder="Part of the address"
                {...textInput('recipient')}
              />
              <Select
                label="Event type"
                options={(options.data?.eventTypes ?? []).map((event) => ({
                  value: event.code,
                  label: event.label,
                }))}
                value={query.eventType}
                placeholder="All event types"
                clearable
                onChange={(value) => {
                  update({ eventType: value });
                }}
              />
              <Select
                label="Delivery status"
                options={STATUS_OPTIONS}
                value={query.status}
                placeholder="All statuses"
                clearable
                onChange={(value) => {
                  update({ status: value as EmailNotificationListQuery['status'] });
                }}
              />
              <DatePicker
                label="Created from"
                value={query.from}
                max={query.to ?? undefined}
                onChange={(value) => {
                  update({ from: value });
                }}
              />
              <DatePicker
                label="Created to"
                value={query.to}
                min={query.from ?? undefined}
                onChange={(value) => {
                  update({ to: value });
                }}
              />
              <TextInput
                label="Reference module"
                type="search"
                placeholder="For example, payments"
                {...textInput('referenceModule')}
              />
              <TextInput
                label="Reference ID"
                type="search"
                placeholder="ID in that module"
                {...textInput('referenceId')}
              />
            </div>
            <div className={styles.toolbarFooter}>
              <span className={styles.muted} role="status">
                {page
                  ? `${page.totalItems.toLocaleString('en-IN')} ${page.totalItems === 1 ? 'email' : 'emails'}${filtered ? ' match' : ''}`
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
              title="No emails match"
              description="Try a wider date range or clear the filters."
              action={
                <Button variant="secondary" onClick={clear}>
                  Clear search and filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={MailCheck}
              title="No emails yet"
              description="Emails appear here as soon as the portal queues them."
            />
          )
        }
      />
    </div>
  );
}
