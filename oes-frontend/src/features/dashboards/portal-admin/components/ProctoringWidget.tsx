import { ShieldAlert } from 'lucide-react';

import { StatCard } from '@/components/common/StatCard';
import { useDashboardProctoring } from '@/hooks/use-admin-dashboard-queries';

import { drillDown } from '../drill-down';
import { formatCount, formatInstant } from '../format';
import { DashboardWidget } from './DashboardWidget';

import styles from './dashboard.module.css';

/** Section E: proctoring flags waiting for an admin decision (never a placeholder count). */
export function ProctoringWidget({
  available,
  timeZone,
}: {
  available: boolean;
  timeZone: string;
}) {
  const query = useDashboardProctoring(available);
  const data = query.data;
  const pending = data?.pendingReview ?? 0;

  return (
    <DashboardWidget
      title="Proctoring review queue"
      icon={ShieldAlert}
      description="Flagged snapshots not yet reviewed. Not affected by the date filter."
      available={available}
      query={query}
    >
      {data && (
        <div className={styles.stack}>
          <StatCard
            label="Flags pending review"
            value={formatCount(pending)}
            hint={pending > 0 ? 'Needs review' : 'All caught up'}
            icon={<ShieldAlert />}
            tone={pending > 0 ? 'error' : 'success'}
            highlighted={pending > 0}
            to={drillDown('proctoringReview', { reviewStatus: 'PENDING', flagged: 'true' })}
            linkLabel={`Open the proctoring review console, ${formatCount(pending)} flags pending`}
          />
          {pending > 0 && (
            <dl className={styles.figures}>
              <div className={styles.figure}>
                <dt>Attempts affected</dt>
                <dd>{formatCount(data.attemptsAffected)}</dd>
              </div>
              <div className={styles.figure}>
                <dt>Exams affected</dt>
                <dd>{formatCount(data.examsAffected)}</dd>
              </div>
              {data.oldestPendingAt && (
                <div className={styles.figure}>
                  <dt>Oldest waiting since</dt>
                  <dd>{formatInstant(data.oldestPendingAt, timeZone)}</dd>
                </div>
              )}
            </dl>
          )}
        </div>
      )}
    </DashboardWidget>
  );
}
