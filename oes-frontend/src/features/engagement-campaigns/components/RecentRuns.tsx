import { History } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { type CampaignRun } from '@/types/engagement';

import { formatCount, formatDateTime, RUN_STYLE } from '../engagement-labels';

import styles from '../EngagementCampaigns.module.css';

/** The campaign's last runs, newest first. Counts only; a failed run shows its fixed reason. */
export function RecentRuns({
  runs,
  timeZone,
}: {
  runs: readonly CampaignRun[];
  timeZone: string | null;
}) {
  return (
    <Card
      as="section"
      aria-label="Recent runs"
      title="Recent runs"
      description={timeZone ? `Times are in ${timeZone}.` : undefined}
    >
      {runs.length === 0 ? (
        <EmptyState
          icon={History}
          title="No runs yet"
          description="The campaign is checked every few minutes while it is active."
        />
      ) : (
        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <caption className="srOnly">Recent runs of this campaign</caption>
            <thead>
              <tr>
                <th scope="col">Run</th>
                <th scope="col">Status</th>
                <th scope="col" className={styles.number}>
                  Audience
                </th>
                <th scope="col" className={styles.number}>
                  Queued
                </th>
                <th scope="col" className={styles.number}>
                  Skipped
                </th>
                <th scope="col" className={styles.number}>
                  Failed
                </th>
                <th scope="col">Note</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id}>
                  <th scope="row">{formatDateTime(run.runAt, timeZone)}</th>
                  <td>
                    <Badge tone={RUN_STYLE[run.status].tone} dot>
                      {RUN_STYLE[run.status].label}
                    </Badge>
                  </td>
                  <td className={styles.number}>{formatCount(run.targetCount)}</td>
                  <td className={styles.number}>{formatCount(run.queuedCount)}</td>
                  <td className={styles.number}>{formatCount(run.skippedCount)}</td>
                  <td className={styles.number}>{formatCount(run.failedCount)}</td>
                  <td>{run.error ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
