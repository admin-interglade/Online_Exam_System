import { Link } from 'react-router';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useMessageNotificationOptions, useMessageSummary } from '@/hooks/use-messaging-queries';
import { normalizeApiError } from '@/services/api/api-error';

import { DeliveryTable } from '../components/DeliveryTable';
import { NotificationFilters } from '../components/NotificationFilters';
import { SummaryCards, SummaryCharts } from '../components/SummaryPanels';
import { DEFAULT_QUERY, filtersOf, writeQuery } from '../list-model';
import { formatDay } from '../notification-labels';
import { MESSAGE_NOTIFICATION_PATHS } from '../paths';
import { useNotificationQuery } from '../use-notification-query';

import styles from '../MessageNotifications.module.css';

/** Metrics, charts and the delivery table for one set of filters, all counted by the backend. */
export function NotificationDashboardPage() {
  const state = useNotificationQuery();
  const { query } = state;
  const options = useMessageNotificationOptions();
  const filters = filtersOf(query);
  const summary = useMessageSummary(filters);
  const timeZone = options.data?.timeZone;
  const search = state.search === '' ? '' : `?${state.search}`;
  const historyTo = `${MESSAGE_NOTIFICATION_PATHS.history}${search}`;
  const reviewTo = `${MESSAGE_NOTIFICATION_PATHS.history}?${writeQuery({
    ...DEFAULT_QUERY,
    ...filters,
    status: 'FAILED',
  }).toString()}`;
  const summaryError = summary.isError ? normalizeApiError(summary.error) : null;
  const range = summary.data?.range;

  return (
    <div className={styles.page}>
      <PageHeader
        title="SMS & WhatsApp notifications"
        description="How the portal's SMS and WhatsApp messages are doing. Phone numbers are always masked."
        actions={
          <>
            <Button
              variant="secondary"
              disabled={summary.isFetching}
              onClick={() => void summary.refetch()}
            >
              {summary.isFetching ? 'Refreshing…' : 'Refresh'}
            </Button>
            <Link to={historyTo}>Open delivery history</Link>
          </>
        }
      />
      <Card as="section" aria-label="Filters" title="Filters">
        <NotificationFilters state={state} options={options.data} />
      </Card>

      {!summary.data && !summaryError ? (
        <div className={styles.column} aria-busy="true">
          <Skeleton height="var(--size-modal-sm)" />
        </div>
      ) : summaryError || !summary.data ? (
        <ErrorState
          title="The metrics could not be loaded"
          message={
            summaryError?.kind === 'forbidden'
              ? 'You do not have permission to view the notification metrics.'
              : summaryError?.kind === 'validation'
                ? 'The server did not accept these filters. The date range can cover at most 366 days.'
                : undefined
          }
          onRetry={summaryError?.kind === 'forbidden' ? undefined : () => void summary.refetch()}
          retrying={summary.isFetching}
        />
      ) : (
        <>
          {range && (
            <p className={styles.muted} role="status">
              {formatDay(range.from)} to {formatDay(range.to)} · {range.timeZone}
              {query.from === null && query.to === null ? ' · the last 30 days' : ''}
            </p>
          )}
          <SummaryCards summary={summary.data} reviewTo={reviewTo} />
          {summary.data.totals.total === 0 ? (
            <Alert status="info">
              No SMS or WhatsApp notification was created in this period with these filters.
            </Alert>
          ) : (
            <SummaryCharts summary={summary.data} />
          )}
        </>
      )}

      <DeliveryTable
        state={state}
        timeZone={timeZone}
        caption="Notification deliveries"
        returnPath={`${MESSAGE_NOTIFICATION_PATHS.dashboard}${search}`}
      />
    </div>
  );
}
