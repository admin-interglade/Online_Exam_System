import { Link } from 'react-router';
import { Trophy } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { type DashboardLatestResult, type DashboardLeaderboard } from '@/types/student-dashboard';

import { formatDateTime } from '../student-dashboard-model';
import { STUDENT_DESTINATIONS } from '../student-destinations';

import styles from '../StudentDashboard.module.css';

export interface ResultCardProps {
  result: DashboardLatestResult | null;
  leaderboard: DashboardLeaderboard | null;
}

const OUTCOME_BADGES = {
  PASS: { label: 'Pass', tone: 'success' },
  FAIL: { label: 'Fail', tone: 'error' },
  DISQUALIFIED: { label: 'Disqualified', tone: 'error' },
} as const;

/** The latest result and leaderboard rank, exactly as the backend reports them. */
export function ResultCard({ result, leaderboard }: ResultCardProps) {
  const title = 'Latest result';
  if (!result && !leaderboard) {
    return (
      <Card as="section" aria-label={title} title={title}>
        <EmptyState
          icon={Trophy}
          title="No results yet"
          description="Your results and leaderboard rank appear here after your first test."
        />
      </Card>
    );
  }
  const resultHref = result ? (STUDENT_DESTINATIONS.result?.(result.id) ?? null) : null;

  return (
    <Card as="section" aria-label={title} title={title}>
      {result ? (
        <>
          <p className={styles.examTitle}>
            {resultHref ? <Link to={resultHref}>{result.title}</Link> : result.title}
          </p>
          <dl className={styles.facts}>
            <div className={styles.fact}>
              <dt>Type</dt>
              <dd>{result.kind === 'EXAM' ? 'Exam' : 'Practice test'}</dd>
            </div>
            <div className={styles.fact}>
              <dt>Score</dt>
              <dd className={styles.strong}>
                {result.percentage !== null ? `${result.percentage.toFixed(1)}%` : 'Not available'}
              </dd>
            </div>
            {result.outcome && (
              <div className={styles.fact}>
                <dt>Outcome</dt>
                <dd>
                  <Badge tone={OUTCOME_BADGES[result.outcome].tone} dot>
                    {OUTCOME_BADGES[result.outcome].label}
                  </Badge>
                </dd>
              </div>
            )}
            {result.completedAt && (
              <div className={styles.fact}>
                <dt>Completed</dt>
                <dd>{formatDateTime(result.completedAt)}</dd>
              </div>
            )}
          </dl>
          {result.status === 'PROVISIONAL' && (
            <p className={styles.muted}>
              Provisional: this result may change when results are published.
            </p>
          )}
        </>
      ) : (
        <p className={styles.muted}>No result is available yet.</p>
      )}
      <div className={styles.rank}>
        <span className={styles.muted}>Leaderboard rank</span>
        {leaderboard ? (
          <span>
            <span className={styles.statValue}>#{leaderboard.rank}</span>
            {leaderboard.totalParticipants !== null && (
              <span className={styles.muted}> of {leaderboard.totalParticipants}</span>
            )}
            {leaderboard.scopeLabel && (
              <span className={styles.muted}> · {leaderboard.scopeLabel}</span>
            )}
          </span>
        ) : (
          <span className={styles.muted}>Not ranked yet</span>
        )}
      </div>
    </Card>
  );
}
