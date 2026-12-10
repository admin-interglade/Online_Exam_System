import { Alert } from '@/components/alerts/Alert';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useEventHistory } from '@/hooks/use-exam-scheduling';

import { changeKindText, formatDateTime, plural } from '../scheduling-model';

import styles from '../ExamScheduling.module.css';

const FIELD_TEXT: Readonly<Record<string, string>> = {
  startsAt: 'Starts',
  endsAt: 'Ends',
  registrationOpensAt: 'Registration opens',
  registrationClosesAt: 'Registration deadline',
  capacity: 'Capacity',
  slotId: 'Slot',
  status: 'Status',
};

/** An instant is shown in the organization's zone; anything else as the backend sent it. */
function valueText(value: string | number | null, timeZone: string): string {
  if (value === null) return 'none';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    return formatDateTime(value, timeZone);
  }
  return String(value);
}

/** Every schedule change of the event, newest first, as recorded by the backend. */
export function HistoryPanel({ eventId, timeZone }: { eventId: string; timeZone: string }) {
  const history = useEventHistory(eventId);
  if (history.isPending) return <Skeleton height="var(--size-dashboard-card-min)" />;
  if (history.isError) {
    return (
      <ErrorState
        title="We couldn't load the schedule history"
        onRetry={() => void history.refetch()}
        retrying={history.isFetching}
      />
    );
  }
  if (history.data.length === 0) {
    return (
      <Alert status="info" title="No schedule changes yet">
        Rescheduling, cancellation and slot changes are listed here.
      </Alert>
    );
  }
  return (
    <ol className={styles.list} aria-label="Schedule history">
      {history.data.map((change) => {
        const fields = Object.keys({ ...change.before, ...change.after });
        return (
          <li key={change.id} className={styles.listItem}>
            <span className={styles.rowBetween}>
              <span className={styles.strong}>{changeKindText(change.kind)}</span>
              <span className={styles.muted}>{formatDateTime(change.changedAt, timeZone)}</span>
            </span>
            {change.reason && <span>Reason: {change.reason}</span>}
            {fields.map((field) => (
              <span key={field} className={styles.muted}>
                {FIELD_TEXT[field] ?? field}: {valueText(change.before[field] ?? null, timeZone)} →{' '}
                {valueText(change.after[field] ?? null, timeZone)}
              </span>
            ))}
            {change.affectedStudents > 0 && (
              <span className={styles.muted}>
                {plural(change.affectedStudents, 'student')} affected
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
