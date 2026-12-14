import { Link } from 'react-router';
import { ArrowRight, MapPin } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { LEVEL_3_PATHS } from '@/features/level-3/access';
import { formatClock, formatDay } from '@/features/level-3/level-3-model';
import { useStudentLevel3 } from '@/hooks/use-level-3';

import styles from './LevelInvitationCard.module.css';

/**
 * The Level 3 in-person exam, shown only to a shortlisted student whose venue is allocated.
 * While loading, after an error, or when Level 3 is not available the dashboard shows nothing
 * here: this card never delays or breaks the page.
 */
export function LevelThreeCard() {
  const level3 = useStudentLevel3();
  const data = level3.data;
  if (!data?.eligible || !data.allocation) return null;
  const { allocation } = data;
  return (
    <Card
      as="section"
      aria-label="Level 3 in-person exam"
      title={
        <span className={styles.title}>
          <MapPin aria-hidden="true" className={styles.icon} />
          You are shortlisted for Level 3
        </span>
      }
      actions={
        <Badge tone={data.attendanceStatus === 'CONFIRMED' ? 'success' : 'warning'}>
          {data.attendanceStatus === 'CONFIRMED' ? 'Attendance confirmed' : 'Confirm attendance'}
        </Badge>
      }
    >
      <div className={styles.body}>
        <p className={styles.name}>{allocation.venueName}</p>
        <p className={styles.muted}>
          {formatDay(allocation.examDate)} · reporting {formatClock(allocation.reportingTime)}
        </p>
        <Link className={styles.link} to={LEVEL_3_PATHS.student}>
          View venue and admit card <ArrowRight aria-hidden="true" />
        </Link>
      </div>
    </Card>
  );
}
