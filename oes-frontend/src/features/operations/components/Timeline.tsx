import { type AlertEvent } from '@/types/operations';

import { formatInstant, timelineLabel } from '../operations-model';

import styles from '../Operations.module.css';

/** What happened to an alert or incident, oldest first. Notes are plain text. */
export function Timeline({ events }: { events: readonly AlertEvent[] }) {
  if (events.length === 0) return <p className={styles.muted}>Nothing recorded yet.</p>;
  return (
    <ol className={styles.timeline} aria-label="History">
      {events.map((event, index) => (
        <li key={`${event.at}-${String(index)}`}>
          <span className={styles.name}>{timelineLabel(event)}</span>
          <span className={styles.muted}>
            {formatInstant(event.at)}
            {event.change ? ` · ${event.change.replaceAll('_', ' ').toLowerCase()}` : ''}
          </span>
          {event.note && <span>{event.note}</span>}
        </li>
      ))}
    </ol>
  );
}
