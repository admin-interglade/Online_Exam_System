import { Wrench } from 'lucide-react';

import { useMaintenanceBanner } from '@/hooks/use-configuration-queries';

import styles from './MaintenanceBanner.module.css';

/**
 * The maintenance banner set on the System Settings screen (oes-backend ADR 0011). Plain text
 * (React escapes it); nothing is shown when it is off or cannot be loaded.
 */
export function MaintenanceBanner() {
  const banner = useMaintenanceBanner();
  if (!banner.data?.enabled || !banner.data.message) return null;
  return (
    <div className={styles.banner} role="region" aria-label="Maintenance notice">
      <Wrench aria-hidden="true" className={styles.icon} />
      <p className={styles.text}>{banner.data.message}</p>
    </div>
  );
}
