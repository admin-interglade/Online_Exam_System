import { Link } from 'react-router';
import { ArrowRight, PartyPopper } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { STUDENT_LEVEL_PATHS } from '@/features/student-level-2/access';
import { formatWindow } from '@/features/student-level-2/level-model';
import { useLevelInvitation } from '@/hooks/use-level-eligibility';

import styles from './LevelInvitationCard.module.css';

/**
 * The Level 2 invitation, shown only to a student the server says is eligible. While loading,
 * after an error, or when the student is not eligible the dashboard shows nothing here: this
 * card never delays or breaks the page.
 */
export function LevelInvitationCard() {
  const invitation = useLevelInvitation(2);
  const data = invitation.data;
  if (!data?.eligible) return null;
  const { exam } = data;
  const title = `You qualified for ${exam.levelName}`;
  return (
    <Card
      as="section"
      aria-label={title}
      title={
        <span className={styles.title}>
          <PartyPopper aria-hidden="true" className={styles.icon} />
          {title}
        </span>
      }
      actions={
        <Badge tone={exam.status === 'OPEN' ? 'success' : 'info'}>
          {exam.status === 'OPEN' ? 'Open now' : 'Scheduled'}
        </Badge>
      }
    >
      <div className={styles.body}>
        <p className={styles.name}>{exam.name}</p>
        <p className={styles.muted}>{formatWindow(exam.startAt, exam.endAt)}</p>
        <Link className={styles.link} to={STUDENT_LEVEL_PATHS.level2}>
          View your {exam.levelName} invitation <ArrowRight aria-hidden="true" />
        </Link>
      </div>
    </Card>
  );
}
