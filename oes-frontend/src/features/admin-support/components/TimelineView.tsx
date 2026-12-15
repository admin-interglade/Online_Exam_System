import { History } from 'lucide-react';

import { EmptyState } from '@/components/feedback/EmptyState';
import { type TimelineEvent as TimelineEventData } from '@/types/admin-support';

import { TimelineEvent } from './TimelineEvent';

import styles from '../AdminSupport.module.css';

/** The events of the current page, in the order the server sent them (oldest first). */
export function TimelineView({
  items,
  filtered,
}: {
  items: readonly TimelineEventData[];
  filtered: boolean;
}) {
  if (items.length === 0) {
    return (
      <EmptyState
        icon={History}
        title={filtered ? 'No events match these filters' : 'No timeline events'}
        description={
          filtered
            ? 'Change or clear the filters to see more of this attempt.'
            : 'No events have been recorded for this attempt yet.'
        }
      />
    );
  }
  return (
    <ol className={styles.timeline} aria-label="Attempt timeline">
      {items.map((event) => (
        <TimelineEvent key={event.id} event={event} />
      ))}
    </ol>
  );
}
