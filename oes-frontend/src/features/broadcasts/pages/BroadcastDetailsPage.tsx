import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Ban, Pencil } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { Tabs } from '@/components/common/Tabs';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useBroadcast, useBroadcastStatistics } from '@/hooks/use-broadcast-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type Broadcast } from '@/types/broadcasts';

import {
  channelList,
  describeAudience,
  formatCount,
  formatDateTime,
  orDash,
  STATUS_DESCRIPTION,
} from '../broadcast-labels';
import { BroadcastStatusBadge } from '../components/BroadcastStatusBadge';
import { CancelBroadcastDialog } from '../components/CancelBroadcastDialog';
import { FailedDeliveries } from '../components/FailedDeliveries';
import { StatisticsPanel } from '../components/StatisticsPanel';
import { BROADCAST_PATHS, listPathFrom } from '../paths';

import styles from '../Broadcasts.module.css';

const TABS = ['details', 'statistics', 'failed'] as const;
type TabId = (typeof TABS)[number];
const tabFrom = (hash: string): TabId => TABS.find((tab) => `#${tab}` === hash) ?? 'details';

/** One broadcast: what was sent to whom and when, its delivery statistics and what failed. */
export function BroadcastDetailsPage() {
  const { broadcastId = '' } = useParams();
  const location = useLocation();
  const broadcast = useBroadcast(broadcastId);
  const backTo = listPathFrom(location.state);

  if (broadcast.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (broadcast.isError) {
    const kind = normalizeApiError(broadcast.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title="Broadcast" />
        <ErrorState
          title={kind === 'notFound' ? 'Broadcast not found' : 'The broadcast could not be loaded'}
          message={
            kind === 'forbidden' ? 'You do not have permission to view broadcasts.' : undefined
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void broadcast.refetch()
          }
          retrying={broadcast.isFetching}
        />
        <Link to={backTo}>Back to broadcasts</Link>
      </div>
    );
  }
  return <Details broadcast={broadcast.data} backTo={backTo} />;
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className={styles.fact}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Details({ broadcast, backTo }: { broadcast: Broadcast; backTo: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const returnState: unknown = location.state;
  const [tab, setTab] = useState<TabId>(() => tabFrom(location.hash));
  const [cancelling, setCancelling] = useState(false);
  const statistics = useBroadcastStatistics(broadcast.broadcastId, tab === 'statistics');
  const { timeZone } = broadcast;
  const canEdit = broadcast.allowedActions.includes('EDIT');
  const canCancel = broadcast.allowedActions.includes('CANCEL');
  const estimate = broadcast.status === 'SCHEDULED';

  const overview = (
    <div className={styles.column}>
      <Card as="section" aria-label="Announcement" title="Announcement">
        <div className={styles.column}>
          <dl className={styles.facts}>
            <Fact label="Title">{broadcast.title}</Fact>
            <Fact label="Reference">{broadcast.reference}</Fact>
            <Fact label="Created by">{orDash(broadcast.createdBy)}</Fact>
          </dl>
          <div className={styles.stack}>
            <span className={styles.muted}>Message</span>
            <p className={styles.message}>{broadcast.message}</p>
          </div>
        </div>
      </Card>
      <Card as="section" aria-label="Audience and delivery" title="Audience and delivery">
        <dl className={styles.facts}>
          <Fact label="Target audience">{broadcast.targetTypeLabel}</Fact>
          <Fact label="Selection">
            {describeAudience(broadcast.targetTypeLabel, broadcast.targets)}
          </Fact>
          <Fact label="Channels">{channelList(broadcast.channels)}</Fact>
          <Fact label="Send mode">
            {broadcast.sendMode === 'SCHEDULED' ? 'Scheduled' : 'Sent immediately'}
          </Fact>
          <Fact label="Scheduled for">
            {broadcast.scheduledAt
              ? `${formatDateTime(broadcast.scheduledAt, timeZone)} (${timeZone})`
              : '—'}
          </Fact>
          <Fact label="Created">{formatDateTime(broadcast.createdAt, timeZone)}</Fact>
          <Fact label="Started">{formatDateTime(broadcast.startedAt, timeZone)}</Fact>
          <Fact label="Completed">{formatDateTime(broadcast.completedAt, timeZone)}</Fact>
          {broadcast.cancelledAt !== null && (
            <Fact label="Cancelled">
              {formatDateTime(broadcast.cancelledAt, timeZone)}
              {broadcast.cancelledBy ? ` by ${broadcast.cancelledBy}` : ''}
            </Fact>
          )}
        </dl>
      </Card>
      <Card as="section" aria-label="Delivery counts" title="Delivery counts">
        <dl className={styles.facts}>
          <Fact label={estimate ? 'Recipients (estimate)' : 'Total recipients'}>
            {formatCount(broadcast.totalRecipients)}
          </Fact>
          <Fact label="Sent">{formatCount(broadcast.sentCount)}</Fact>
          <Fact label="Delivered">{formatCount(broadcast.deliveredCount)}</Fact>
          <Fact label="Failed">{formatCount(broadcast.failedCount)}</Fact>
          <Fact label="Pending">{formatCount(broadcast.pendingCount)}</Fact>
        </dl>
        {estimate && (
          <p className={styles.muted}>
            The recipients are counted again when the broadcast is sent.
          </p>
        )}
      </Card>
    </div>
  );

  const statisticsTab = statistics.isPending ? (
    <div aria-busy="true">
      <Skeleton height="var(--size-modal-sm)" />
    </div>
  ) : statistics.isError ? (
    <ErrorState
      title="The delivery statistics could not be loaded"
      onRetry={() => void statistics.refetch()}
      retrying={statistics.isFetching}
    />
  ) : (
    <div className={styles.column}>
      {!statistics.data.recipientsResolved && broadcast.status !== 'CANCELLED' && (
        <Alert status="info" title="No deliveries yet">
          {broadcast.status === 'SCHEDULED'
            ? 'Statistics appear once the broadcast has been sent.'
            : 'The recipients are still being worked out. The numbers update automatically.'}
        </Alert>
      )}
      <StatisticsPanel statistics={statistics.data} />
    </div>
  );

  return (
    <div className={styles.page}>
      <PageHeader
        title={broadcast.title}
        description={
          <span className={styles.inline}>
            <BroadcastStatusBadge status={broadcast.status} />
            <span>{STATUS_DESCRIPTION[broadcast.status]}</span>
          </span>
        }
        breadcrumbs={<Link to={backTo}>Back to broadcasts</Link>}
        actions={
          canEdit || canCancel ? (
            <span className={styles.inline}>
              {canEdit && (
                <Button
                  variant="secondary"
                  leadingIcon={<Pencil aria-hidden="true" />}
                  onClick={() =>
                    void navigate(BROADCAST_PATHS.edit(broadcast.broadcastId), {
                      state: returnState,
                    })
                  }
                >
                  Edit
                </Button>
              )}
              {canCancel && (
                <Button
                  variant="danger"
                  leadingIcon={<Ban aria-hidden="true" />}
                  onClick={() => {
                    setCancelling(true);
                  }}
                >
                  Cancel broadcast
                </Button>
              )}
            </span>
          ) : undefined
        }
      />
      {broadcast.failureReason !== null && (
        <Alert status="error" title="Processing failed">
          {broadcast.failureReason}
        </Alert>
      )}
      <Tabs
        aria-label="Broadcast sections"
        value={tab}
        onChange={(value) => {
          setTab(tabFrom(`#${value}`));
        }}
        items={[
          { value: 'details', label: 'Details', content: overview },
          { value: 'statistics', label: 'Delivery statistics', content: statisticsTab },
          {
            value: 'failed',
            label: 'Failed deliveries',
            content:
              tab === 'failed' ? (
                <FailedDeliveries
                  broadcastId={broadcast.broadcastId}
                  channels={broadcast.channels}
                  timeZone={timeZone}
                />
              ) : null,
          },
        ]}
      />
      <CancelBroadcastDialog
        target={cancelling ? { broadcastId: broadcast.broadcastId, title: broadcast.title } : null}
        onClose={() => {
          setCancelling(false);
        }}
      />
    </div>
  );
}
