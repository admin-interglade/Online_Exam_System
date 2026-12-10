import { Alert } from '@/components/alerts/Alert';

import { type SchedulingFailure } from '../scheduling-model';

import styles from '../ExamScheduling.module.css';

/** A failed call: what happened, what to do, and the backend's per-item problems when any. */
export function FailureAlert({
  failure,
  issues = [],
}: {
  failure: SchedulingFailure;
  issues?: readonly string[];
}) {
  return (
    <Alert status="error" title={failure.title}>
      {failure.message}
      {issues.length > 0 && (
        <ul className={styles.rejections}>
          {issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}
    </Alert>
  );
}
