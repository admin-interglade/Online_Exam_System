import { type ReactNode, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { RotateCw } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import {
  useMessageNotification,
  useMessageNotificationOptions,
} from '@/hooks/use-messaging-queries';
import { normalizeApiError } from '@/services/api/api-error';

import { DeliveryTimeline } from '../components/DeliveryTimeline';
import { RetryDialog } from '../components/RetryDialog';
import { FallbackBadge, MessageStatusBadge } from '../components/StatusBadges';
import {
  CHANNEL_LABEL,
  FALLBACK_TEXT,
  formatCount,
  formatDateTime,
  orDash,
  STATUS_TEXT,
} from '../notification-labels';
import { fallbackEmailPath, listPathFrom } from '../paths';

import styles from '../MessageNotifications.module.css';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.fact}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** One message: what was sent to whom, with which template, and how delivery went. */
export function NotificationDetailsPage() {
  const { notificationId = '' } = useParams();
  const location = useLocation();
  const notification = useMessageNotification(notificationId);
  const timeZone = useMessageNotificationOptions().data?.timeZone;
  const [retrying, setRetrying] = useState(false);
  const back = <Link to={listPathFrom(location.state)}>Back to notifications</Link>;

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
        <PageHeader title="Notification" />
        <ErrorState
          title={missing ? 'Notification not found' : 'The notification could not be loaded'}
          message={
            kind === 'forbidden'
              ? 'You do not have permission to view this notification.'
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
  const unfinished = data.status === 'QUEUED' || data.status === 'SENT';
  const canRetry = data.allowedActions.includes('RETRY');
  const { fallback } = data;
  return (
    <div className={styles.page}>
      <PageHeader
        title={
          <span className={styles.inline}>
            {data.reference} <MessageStatusBadge status={data.status} />
          </span>
        }
        description={`${data.eventLabel} · ${CHANNEL_LABEL[data.channel]} · ${STATUS_TEXT[data.status]}`}
        breadcrumbs={back}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={notification.isFetching}
              onClick={() => void notification.refetch()}
            >
              {notification.isFetching ? 'Refreshing…' : 'Refresh status'}
            </Button>
            {canRetry && (
              <Button
                leadingIcon={<RotateCw aria-hidden="true" />}
                onClick={() => {
                  setRetrying(true);
                }}
              >
                Send again
              </Button>
            )}
          </>
        }
      />

      {data.failure && data.status !== 'QUEUED' && (
        <Alert status="error" title="Delivery did not succeed">
          {data.failure.reason} <span className={styles.muted}>({data.failure.code})</span>
        </Alert>
      )}
      {data.status === 'QUEUED' && data.failure && (
        <Alert status="warning" title="The last attempt failed">
          {data.failure.reason}
          {data.nextAttemptAt
            ? ` The next attempt is scheduled for ${when(data.nextAttemptAt)}.`
            : ''}
        </Alert>
      )}
      {unfinished && (
        <p className={styles.muted} role="status">
          This page reads the status again every few seconds until delivery is finished.
        </p>
      )}
      {data.sensitive && (
        <Alert status="info" title="Sensitive message">
          This message carries a one-time password. Its content is never stored after sending or
          shown anywhere, it is never sent again, and it never falls back to email.
        </Alert>
      )}

      <Card as="section" aria-label="Notification" title="Notification">
        <dl className={styles.facts}>
          <Fact label="Notification ID">{data.reference}</Fact>
          <Fact label="Event type">{data.eventLabel}</Fact>
          <Fact label="Channel">{CHANNEL_LABEL[data.channel]}</Fact>
          <Fact label="Recipient">
            {data.recipientPhone}
            {data.recipientName && <span className={styles.muted}> · {data.recipientName}</span>}
          </Fact>
          <Fact label="Description">{orDash(data.description)}</Fact>
          <Fact label="Template">
            {data.templateName}
            {data.templateVersion !== null ? ` · version ${String(data.templateVersion)}` : ''}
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
          <Fact label="Status">
            <MessageStatusBadge status={data.status} />
          </Fact>
          <Fact label="Provider">{orDash(data.provider)}</Fact>
          <Fact label="Provider message ID">{orDash(data.providerMessageId)}</Fact>
          <Fact label="Retry count">
            {formatCount(data.retryCount)}
            {data.manualRetryCount > 0 && (
              <span className={styles.muted}>
                {' '}
                · {formatCount(data.manualRetryCount)} by an administrator
              </span>
            )}
          </Fact>
          <Fact label="Delivery attempts">{formatCount(data.attemptCount)}</Fact>
          <Fact label="Failure reason">{orDash(data.failureReason)}</Fact>
          <Fact label="Created">{when(data.createdAt)}</Fact>
          <Fact label="Queued">{when(data.queuedAt)}</Fact>
          <Fact label="Sent">{when(data.sentAt)}</Fact>
          <Fact label="Delivered">{when(data.deliveredAt)}</Fact>
          {data.readAt && <Fact label="Read">{when(data.readAt)}</Fact>}
          {data.failedAt && <Fact label="Failed">{when(data.failedAt)}</Fact>}
          {data.expiresAt && <Fact label="Useful until">{when(data.expiresAt)}</Fact>}
        </dl>
      </Card>

      <Card
        as="section"
        aria-label="Email fallback"
        title="Email fallback"
        description="When an SMS or WhatsApp message finally fails, some events are repeated as an email. One-time passwords never are."
      >
        <dl className={styles.facts}>
          <Fact label="Fallback status">
            <FallbackBadge status={fallback.status} />
          </Fact>
          <Fact label="What happened">{fallback.detail ?? FALLBACK_TEXT[fallback.status]}</Fact>
          {fallback.emailNotificationId && (
            <Fact label="Fallback email">
              <Link to={fallbackEmailPath(fallback.emailNotificationId)}>
                {fallback.emailReference ?? 'Open the email notification'}
              </Link>
              {fallback.emailStatus && (
                <span className={styles.muted}> · email status {fallback.emailStatus}</span>
              )}
            </Fact>
          )}
        </dl>
      </Card>

      <Card as="section" aria-label="Delivery attempts" title="Delivery attempts">
        {data.attempts.length === 0 ? (
          <EmptyState title="No attempt yet" description="The message has not been sent so far." />
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <caption className="srOnly">Delivery attempts, oldest first</caption>
              <thead>
                <tr>
                  <th scope="col">Attempt</th>
                  <th scope="col">Outcome</th>
                  <th scope="col">Provider</th>
                  <th scope="col">Provider message ID</th>
                  <th scope="col">Reason</th>
                  <th scope="col">Finished</th>
                </tr>
              </thead>
              <tbody>
                {data.attempts.map((attempt) => (
                  <tr key={attempt.attemptNumber}>
                    <th scope="row">{String(attempt.attemptNumber)}</th>
                    <td>{attempt.outcome === 'SENT' ? 'Accepted by the provider' : 'Failed'}</td>
                    <td>{orDash(attempt.provider)}</td>
                    <td>{orDash(attempt.providerMessageId)}</td>
                    <td>{orDash(attempt.errorMessage ?? attempt.errorCode)}</td>
                    <td>{when(attempt.finishedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        as="section"
        aria-label="Delivery history"
        title="Delivery history"
        description="Attempts and status changes, oldest first."
      >
        <DeliveryTimeline notification={data} timeZone={timeZone} />
      </Card>

      <RetryDialog
        target={retrying ? data : null}
        onClose={() => {
          setRetrying(false);
        }}
      />
    </div>
  );
}
