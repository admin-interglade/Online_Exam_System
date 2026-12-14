import { Link } from 'react-router';
import { ArrowRight, CalendarClock, RotateCcw } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Card } from '@/components/common/Card';
import { useAccess } from '@/hooks/use-access';
import { useReattemptEligibility } from '@/hooks/use-reattempt';
import { formatDisplayDay } from '@/utils/display-day';

import styles from './LevelInvitationCard.module.css';

/**
 * A link to the re-attempt page, shown only when the server says the student can register, or is
 * in the cooling period (with the date the server gave). While loading, after an error, or for
 * any other answer the dashboard shows nothing here: this card never delays or breaks the page.
 */
export function ReattemptCard() {
  const can = useAccess();
  const allowed = can({ allPermissions: ['reattempt:use'] });
  const result = useReattemptEligibility(allowed);
  const data = result.data;
  if (!allowed || !data) return null;

  const cooling =
    !data.eligible &&
    data.reasonCode === 'COOLING_PERIOD_NOT_COMPLETED' &&
    data.coolingPeriod?.eligibleFrom;
  if (!data.eligible && !cooling) return null;

  const title = data.eligible ? 'Ready for another attempt?' : 'Your next attempt is coming up';
  const Icon = data.eligible ? RotateCcw : CalendarClock;
  return (
    <Card
      as="section"
      aria-label={title}
      title={
        <span className={styles.title}>
          <Icon aria-hidden="true" className={styles.icon} />
          {title}
        </span>
      }
    >
      <div className={styles.body}>
        <p className={styles.name}>
          {data.eligible
            ? 'A new Level 1 exam is open for you. Register when you feel ready.'
            : `Your next attempt opens on ${formatDisplayDay(data.coolingPeriod?.eligibleFrom ?? null)}.`}
        </p>
        <Link className={styles.link} to={ROUTES.STUDENT_REATTEMPT}>
          {data.eligible ? 'Register for next attempt' : 'See the details'}{' '}
          <ArrowRight aria-hidden="true" />
        </Link>
      </div>
    </Card>
  );
}
