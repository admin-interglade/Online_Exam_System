import { type CSSProperties } from 'react';

import { type SchoolDashboardFilterId } from '@/types/school-admin-dashboard';

import { formatRate } from '../format-rate';

import styles from './school-dashboard.module.css';

/** A percentage as text plus a small decorative meter. The text carries the meaning. */
export function Rate({ value }: { value: number | null }) {
  const style = { '--fill': `${value ?? 0}%` } as CSSProperties;
  return (
    <span className={styles.rate}>
      {value !== null && (
        <span className={styles.meter} aria-hidden="true">
          <span className={styles.meterFill} style={style} />
        </span>
      )}
      {formatRate(value)}
    </span>
  );
}

const FILTER_LABELS: Record<SchoolDashboardFilterId, string> = {
  period: 'period',
  grade: 'grade',
  categoryId: 'category',
  examLevelId: 'exam level',
  examId: 'exam',
};

/** "Filtered by period, grade and category." under a widget title. */
export function AppliedFilters({ supported }: { supported: readonly SchoolDashboardFilterId[] }) {
  const labels = supported.map((id) => FILTER_LABELS[id]);
  const text =
    labels.length === 0
      ? 'Not affected by the filters.'
      : `Uses the ${new Intl.ListFormat(undefined, { type: 'conjunction' }).format(labels)} filters.`;
  return <span className={styles.appliedFilters}>{text}</span>;
}
