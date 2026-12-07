import { EmptyState } from '@/components/feedback/EmptyState';
import { type MessageNotification } from '@/types/messaging';
import { cn } from '@/utils/class-names';

import { buildTimeline, formatDateTime } from '../notification-labels';

import styles from '../MessageNotifications.module.css';

/** Delivery attempts and status changes together, oldest first. */
export function DeliveryTimeline({
  notification,
  timeZone,
}: {
  notification: Pick<MessageNotification, 'attempts' | 'statusHistory'>;
  timeZone?: string;
}) {
  const entries = buildTimeline(notification);
  if (entries.length === 0) {
    return <EmptyState title="Nothing recorded yet" description="No attempt has been made." />;
  }
  return (
    <ol className={styles.timeline} aria-label="Delivery attempts and status changes, oldest first">
      {entries.map((entry) => (
        <li
          key={entry.key}
          className={cn(
            styles.timelineItem,
            entry.tone === 'success' && styles.success,
            entry.tone === 'error' && styles.error,
          )}
        >
          <span className={styles.name}>{entry.title}</span>
          <time dateTime={entry.at} className={styles.muted}>
            {formatDateTime(entry.at, timeZone)}
          </time>
          {entry.details.map((line) => (
            <span key={line} className={styles.muted}>
              {line}
            </span>
          ))}
        </li>
      ))}
    </ol>
  );
}
