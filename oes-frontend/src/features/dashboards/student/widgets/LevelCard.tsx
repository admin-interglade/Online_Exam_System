import { GraduationCap } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { type DashboardLevel } from '@/types/student-dashboard';

import { QUALIFICATION_LABELS } from '../student-dashboard-model';

import styles from '../StudentDashboard.module.css';

/** Current exam level and the backend's qualification status for it (never derived here). */
export function LevelCard({ level }: { level: DashboardLevel | null }) {
  const title = 'Exam level';
  if (!level?.current) {
    return (
      <Card as="section" aria-label={title} title={title}>
        <EmptyState
          icon={GraduationCap}
          title="No level assigned yet"
          description="Your exam level appears here once it is assigned."
        />
      </Card>
    );
  }
  const qualification = level.qualification
    ? QUALIFICATION_LABELS[level.qualification.status]
    : null;

  return (
    <Card as="section" aria-label={title} title={title}>
      <dl className={styles.facts}>
        <div className={styles.fact}>
          <dt>Current level</dt>
          <dd className={styles.strong}>{level.current.name}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Qualification</dt>
          <dd>
            {qualification ? (
              <Badge tone={qualification.tone} dot>
                {qualification.label}
              </Badge>
            ) : (
              <Badge tone="neutral">No result yet</Badge>
            )}
          </dd>
        </div>
      </dl>
      <p className={styles.muted}>
        {qualification?.description ??
          'Your qualification status appears once a result for this level is available.'}
      </p>
    </Card>
  );
}
