import { type ReactNode } from 'react';

import styles from '../StudentCategories.module.css';

/** Label and value rows, used for the current configuration and the review step. */
export function DetailsList({
  rows,
}: {
  rows: ReadonlyArray<{ label: string; value: ReactNode }>;
}) {
  return (
    <dl className={styles.details}>
      {rows.map((row) => (
        <div key={row.label} className={styles.detailsRow}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
