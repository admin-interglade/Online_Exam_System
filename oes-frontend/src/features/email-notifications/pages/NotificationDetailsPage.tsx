import { type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router';

import { Alert } from '@/components/alerts/Alert';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useEmailNotification, useEmailNotificationOptions } from '@/hooks/use-email-queries';
import { normalizeApiError } from '@/services/api/api-error';

import { DeliveryStatusBadge } from '../components/DeliveryStatusBadge';
import { DeliveryTimeline } from '../components/DeliveryTimeline';
import { formatDateTime, orDash, STATUS_TEXT } from '../notification-labels';
import { listPathFrom } from '../paths';

import styles from '../EmailNotifications.module.css';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.fact}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** One email: what was sent to whom, with which template version, and how delivery went. */
export function NotificationDetailsPage() {
  const { notificationId = '' } = useParams();
  const location = useLocation();
  const notification = useEmailNotification(notificationId);
  const timeZone = useEmailNotificationOptions().data?.timeZone;
  // Back returns to the history with the filters and page it was opened from.
  const backTo = listPathFrom(location.state);
  const back = <Link to={backTo}>Back to email notifications</Link>;

  if (notification.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (notification.isError) {
    const kind = normalizeApiError(notification.error).kind;
    const missing = kind === 'notFound' || kind === 'validation';
    return (
      <div className={styles.page}>
        <PageHeader title="Email notification" />
        <ErrorState
          title={missing ? 'Email notification not found' : 'The email could not be loaded'}
          message={
            kind === 'forbidden'
              ? 'You do not have permission to view this email.'
              : missing
                ? 'It may belong to another organization, or the link is incomplete.'
                : undefined
          }
          onRetry={missing || kind === 'forbidden' ? undefined : () => void notification.refetch()}
          retrying={notification.isFetching}
        />
        {back}
      </div>
    );
  }

  const data = notification.data;
  const when = (iso: string | null) => formatDateTime(iso, timeZone);
  return (
    <div className={styles.page}>
      <PageHeader
        title={
          <span className={styles.inline}>
            {data.reference} <DeliveryStatusBadge status={data.status} />
          </span>
        }
        description={`${data.eventLabel} · ${STATUS_TEXT[data.status]}`}
        breadcrumbs={back}
      />

      {data.failure && (
        <Alert
          status="error"
          title={data.status === 'BOUNCED' ? 'The email bounced' : 'Delivery failed'}
        >
          {data.failure.reason} <span className={styles.muted}>({data.failure.code})</span>
        </Alert>
      )}
      {data.status === 'QUEUED' && data.nextAttemptAt && data.retryCount > 0 && (
        <Alert status="info">The next attempt is scheduled for {when(data.nextAttemptAt)}.</Alert>
      )}

      <Card as="section" aria-label="Email" title="Email">
        <dl className={styles.facts}>
          <Fact label="Notification ID">{data.reference}</Fact>
          <Fact label="Event type">{data.eventLabel}</Fact>
          <Fact label="Subject">{data.subject}</Fact>
          <Fact label="Recipient">
            {data.recipientEmail}
            {data.recipientName && <span className={styles.muted}> · {data.recipientName}</span>}
          </Fact>
          <Fact label="Template">
            {data.templateName} · version {String(data.templateVersion)}
          </Fact>
          <Fact label="Language">{data.language}</Fact>
          <Fact label="Reference module">{orDash(data.referenceModule)}</Fact>
          <Fact label="Reference ID">{orDash(data.referenceId)}</Fact>
        </dl>
      </Card>

      <Card
        as="section"
        aria-label="Delivery"
        title="Delivery"
        description={timeZone ? `Dates and times are in ${timeZone}.` : undefined}
      >
        <dl className={styles.facts}>
          <Fact label="Delivery status">
            <DeliveryStatusBadge status={data.status} />
          </Fact>
          <Fact label="Provider">{orDash(data.provider)}</Fact>
          <Fact label="Provider message ID">{orDash(data.providerMessageId)}</Fact>
          <Fact label="Retry count">{data.retryCount.toLocaleString('en-IN')}</Fact>
          <Fact label="Delivery attempts">{data.attemptCount.toLocaleString('en-IN')}</Fact>
          <Fact label="Failure reason">{data.failure ? data.failure.reason : '—'}</Fact>
          <Fact label="Created">{when(data.createdAt)}</Fact>
          <Fact label="Queued">{when(data.queuedAt)}</Fact>
          <Fact label="Sent">{when(data.sentAt)}</Fact>
          <Fact label="Delivered">{when(data.deliveredAt)}</Fact>
          <Fact label="Bounced">{when(data.bouncedAt)}</Fact>
          {data.failedAt && <Fact label="Failed">{when(data.failedAt)}</Fact>}
          {data.cancelledAt && <Fact label="Cancelled">{when(data.cancelledAt)}</Fact>}
        </dl>
      </Card>

      <Card
        as="section"
        aria-label="Delivery history"
        title="Delivery history"
        description="Attempts and status changes, oldest first."
      >
        <DeliveryTimeline notification={data} timeZone={timeZone} />
      </Card>
    </div>
  );
}
