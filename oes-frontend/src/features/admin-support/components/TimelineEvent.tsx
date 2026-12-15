import { Badge } from '@/components/common/Badge';
import { type TimelineEvent as TimelineEventData } from '@/types/admin-support';

import { formatInstant, formatMetadataValue, humanize, statusLook } from '../support-model';
import { CopyButton } from './CopyButton';

import styles from '../AdminSupport.module.css';

const TONE_COLOR: Record<string, string> = {
  success: 'var(--color-success, #1a7f37)',
  error: 'var(--color-danger, #cf222e)',
  warning: 'var(--color-warning, #9a6700)',
  info: 'var(--color-info, #0969da)',
};

/**
 * One event exactly as the server described it: its time, type, status, description, references
 * and safe metadata. The status look comes from the server's status; nothing is inferred.
 */
export function TimelineEvent({ event }: { event: TimelineEventData }) {
  const look = statusLook(event.status);
  const metadata = Object.entries(event.metadata);
  return (
    <li
      className={styles.event}
      data-status={event.status}
      style={{ borderLeftColor: TONE_COLOR[look.tone] ?? 'var(--color-border)' }}
    >
      <div className={styles.eventHead}>
        <time className={styles.time} dateTime={event.occurredAt}>
          {formatInstant(event.occurredAt, true)}
        </time>
        <Badge tone={look.tone} dot>
          {look.label}
        </Badge>
        <span className={styles.eventTitle}>{event.title}</span>
        <span className={styles.muted}>{humanize(event.type)}</span>
      </div>
      {event.description && <p>{event.description}</p>}
      <div className={styles.eventMeta}>
        {event.service && <span>Service: {event.service}</span>}
        {event.source && <span>Source: {humanize(event.source)}</span>}
        {event.correlationId && (
          <span className={styles.idRow}>
            Correlation ID: <span className={styles.mono}>{event.correlationId}</span>
            <CopyButton value={event.correlationId} label="correlation ID" />
          </span>
        )}
        {event.requestId && (
          <span className={styles.idRow}>
            Request ID: <span className={styles.mono}>{event.requestId}</span>
            <CopyButton value={event.requestId} label="request ID" />
          </span>
        )}
      </div>
      {metadata.length > 0 && (
        <dl className={styles.metadata} aria-label="Event details">
          {metadata.map(([key, value]) => (
            <div key={key}>
              <dt>{humanize(key)}:</dt>
              <dd>{formatMetadataValue(value)}</dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  );
}
