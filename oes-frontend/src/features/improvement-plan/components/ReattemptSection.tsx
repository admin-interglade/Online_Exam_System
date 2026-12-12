import { Link } from 'react-router';

import { ROUTES } from '@/app/routes/paths';
import { Card } from '@/components/common/Card';
import { type Reattempt } from '@/types/improvement-plan';

import { PLAN_CONTENT } from '../content/improvement-plan-content';
import { formatDay } from '../progress-model';

import styles from '../ImprovementPlan.module.css';

/** What the server knows about the next Level 1 attempt. Informational: never a blocker. */
export function ReattemptSection({ reattempt }: { reattempt: Reattempt }) {
  const copy = PLAN_CONTENT.reattempt;
  return (
    <Card as="section" aria-label={copy.title} title={copy.title}>
      <div className={styles.stack}>
        <p className={styles.message}>{reattempt.possible ? copy.possible : copy.notYet}</p>
        {reattempt.possible && reattempt.nextExamStartsAt && (
          <p className={styles.muted}>{copy.possibleWhen(formatDay(reattempt.nextExamStartsAt))}</p>
        )}
        {reattempt.possible && (
          <p>
            <Link to={ROUTES.STUDENT_EXAM_EVENTS}>{copy.link}</Link>
          </p>
        )}
      </div>
    </Card>
  );
}
