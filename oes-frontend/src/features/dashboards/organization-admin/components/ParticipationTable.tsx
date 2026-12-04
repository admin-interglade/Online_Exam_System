import { type ReactNode } from 'react';

import { type Participation } from '@/types/organization-dashboard';

import { formatCount } from '../../portal-admin/format';
import { formatRate } from '../../school-admin/format-rate';

import dashboard from '../../portal-admin/components/dashboard.module.css';
import styles from './org-dashboard.module.css';

export interface ParticipationRow extends Participation {
  key: string;
  label: ReactNode;
}

/**
 * Registered / appeared / absent / published / passed with participation and pass rates. Rates
 * name their denominators in the column headers; "—" means there is nothing to divide by.
 */
export function ParticipationTable({
  caption,
  rowHeader,
  rows,
}: {
  caption: string;
  rowHeader: string;
  rows: readonly ParticipationRow[];
}) {
  return (
    <div className={styles.tableScroll}>
      <table className={dashboard.table}>
        <caption className={dashboard.blockTitle}>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{rowHeader}</th>
            <th scope="col" className={styles.numeric}>
              Registered
            </th>
            <th scope="col" className={styles.numeric}>
              Appeared
            </th>
            <th scope="col" className={styles.numeric}>
              Absent
            </th>
            <th scope="col" className={styles.numeric}>
              Participation <span className={styles.denominator}>of registered</span>
            </th>
            <th scope="col" className={styles.numeric}>
              Results published
            </th>
            <th scope="col" className={styles.numeric}>
              Passed
            </th>
            <th scope="col" className={styles.numeric}>
              Pass rate <span className={styles.denominator}>of published</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.label}</th>
              <td className={styles.numeric}>{formatCount(row.registered)}</td>
              <td className={styles.numeric}>{formatCount(row.appeared)}</td>
              <td className={styles.numeric}>{formatCount(row.absent)}</td>
              <td className={styles.numeric}>{formatRate(row.participationRate)}</td>
              <td className={styles.numeric}>
                {formatCount(row.resultsPublished)}
                {row.resultsPending > 0 && (
                  <span className={styles.denominator}>
                    {formatCount(row.resultsPending)} pending
                  </span>
                )}
              </td>
              <td className={styles.numeric}>{formatCount(row.passed)}</td>
              <td className={styles.numeric}>{formatRate(row.passRate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
