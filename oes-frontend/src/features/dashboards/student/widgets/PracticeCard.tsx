import { Dumbbell } from 'lucide-react';

import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { type DashboardPractice } from '@/types/student-dashboard';

import styles from '../StudentDashboard.module.css';

/** Today's practice tests against the configured daily limit (both from the backend). */
export function PracticeCard({ practice }: { practice: DashboardPractice | null }) {
  const title = 'Practice tests today';
  if (!practice) {
    return (
      <Card as="section" aria-label={title} title={title}>
        <EmptyState
          icon={Dumbbell}
          title="Practice usage not available"
          description="Your daily practice allowance appears here once practice tests are open."
        />
      </Card>
    );
  }
  const { usedToday, dailyLimit, remainingToday } = practice;
  const summary = `${String(usedToday)} of ${String(dailyLimit)} used`;

  return (
    <Card as="section" aria-label={title} title={title}>
      <p className={styles.stat}>
        <span className={styles.statValue}>{remainingToday}</span>
        <span className={styles.muted}>remaining today</span>
      </p>
      <progress
        className={styles.meter}
        max={Math.max(dailyLimit, 1)}
        value={Math.min(usedToday, dailyLimit)}
        aria-label={summary}
      />
      <p className={styles.muted}>
        {usedToday === 0 ? `No practice tests taken yet today. ${summary}.` : `${summary}.`}
        {remainingToday === 0 && dailyLimit > 0 ? ' You have reached today’s limit.' : ''}
      </p>
    </Card>
  );
}
