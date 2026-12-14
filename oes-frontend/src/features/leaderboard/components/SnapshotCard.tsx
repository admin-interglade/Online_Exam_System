import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { type RankingSnapshot } from '@/types/leaderboard';

import { formatCount, formatDateTime, SNAPSHOT_META } from '../leaderboard-model';

import styles from '../Leaderboard.module.css';

export interface SnapshotCardProps {
  title: string;
  snapshot: RankingSnapshot | null;
  emptyText: string;
}

/** One ranking version as the server reports it: status, counts, rule version and times. */
export function SnapshotCard({ title, snapshot, emptyText }: SnapshotCardProps) {
  return (
    <Card as="section" title={title} aria-label={title}>
      {snapshot ? (
        <div className={styles.column}>
          <span>
            <Badge tone={SNAPSHOT_META[snapshot.status].tone} dot>
              {SNAPSHOT_META[snapshot.status].label}
            </Badge>
          </span>
          <dl className={styles.facts}>
            <dt>Ranking version</dt>
            <dd>{snapshot.rankingVersion}</dd>
            <dt>Students ranked</dt>
            <dd>{formatCount(snapshot.processedStudents)}</dd>
            <dt>Rule version</dt>
            <dd>{snapshot.ruleVersion === 0 ? 'Default rules' : snapshot.ruleVersion}</dd>
            <dt>Started</dt>
            <dd>{formatDateTime(snapshot.startedAt)}</dd>
            <dt>Finished</dt>
            <dd>{formatDateTime(snapshot.completedAt)}</dd>
            <dt>Published</dt>
            <dd>{formatDateTime(snapshot.publishedAt)}</dd>
          </dl>
          {snapshot.error && (
            <p className={styles.errorText}>
              {snapshot.error.message} <span className={styles.muted}>({snapshot.error.code})</span>
            </p>
          )}
        </div>
      ) : (
        <p className={styles.muted}>{emptyText}</p>
      )}
    </Card>
  );
}
