import { type ReactNode } from 'react';

import styles from '../FeeConfiguration.module.css';

/** The "check before saving" summary shown in a dialog's review step. */
export function ReviewList({ rows }: { rows: ReadonlyArray<{ label: string; value: ReactNode }> }) {
  return (
    <dl className={styles.review}>
      {rows.map((row) => (
        <div key={row.label} className={styles.reviewRow}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
