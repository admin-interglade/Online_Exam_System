import { type OrgDashboardFilterId } from '@/types/organization-dashboard';

import styles from './org-dashboard.module.css';

const FILTER_LABELS: Record<OrgDashboardFilterId, string> = {
  period: 'period',
  schoolId: 'school',
  categoryId: 'category',
  examLevelId: 'exam level',
  examId: 'exam',
};

/** "Uses the period, school and category filters." under a widget title. */
export function AppliedFilters({ supported }: { supported: readonly OrgDashboardFilterId[] }) {
  const labels = supported.map((id) => FILTER_LABELS[id]);
  const text =
    labels.length === 0
      ? 'Not affected by the filters.'
      : `Uses the ${new Intl.ListFormat(undefined, { type: 'conjunction' }).format(labels)} filters.`;
  return <span className={styles.appliedFilters}>{text}</span>;
}

/** "of 22 paid" style denominator text for a rate. */
export function Denominator({ count, of }: { count: number; of: string }) {
  return (
    <span className={styles.denominator}>
      of {count.toLocaleString()} {of}
    </span>
  );
}
