import { CircleSlash } from 'lucide-react';

import { type Unavailable } from '@/types/organization-revenue';

import styles from '../OrganizationRevenue.module.css';

/**
 * A figure the platform does not record. Says why, and never shows a number in its place, so
 * "not recorded" is never read as "zero".
 */
export function UnavailableNote({ label, info }: { label: string; info: Unavailable }) {
  return (
    <div className={styles.unavailable}>
      <CircleSlash className={styles.unavailableIcon} aria-hidden="true" />
      <div>
        <p className={styles.unavailableLabel}>
          {label}: <span className={styles.muted}>not available</span>
        </p>
        <p className={styles.muted}>{info.message}</p>
      </div>
    </div>
  );
}
