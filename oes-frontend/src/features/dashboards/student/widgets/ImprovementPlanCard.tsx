import { Link } from 'react-router';
import { ArrowRight, Sprout } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Card } from '@/components/common/Card';
import { useAccess } from '@/hooks/use-access';
import { useImprovementPlan } from '@/hooks/use-improvement-plan';

import styles from './LevelInvitationCard.module.css';

/**
 * A link to the improvement plan, shown only when the server says the student has an active plan.
 * While loading, after an error, or without a plan the dashboard shows nothing here: this card
 * never delays or breaks the page.
 */
export function ImprovementPlanCard() {
  const can = useAccess();
  const allowed = can({ allPermissions: ['improvement-plan:view'] });
  const result = useImprovementPlan(null, allowed);
  if (!allowed || result.data?.kind !== 'plan' || result.data.plan.status !== 'ACTIVE') return null;
  const { plan } = result.data;
  const title = 'Your improvement plan is ready';
  return (
    <Card
      as="section"
      aria-label={title}
      title={
        <span className={styles.title}>
          <Sprout aria-hidden="true" className={styles.icon} />
          {title}
        </span>
      }
    >
      <div className={styles.body}>
        <p className={styles.name}>{plan.headline}</p>
        <p className={styles.muted}>{`${String(Math.round(plan.progress.overall))}% complete`}</p>
        <Link className={styles.link} to={ROUTES.STUDENT_IMPROVEMENT_PLAN}>
          Open my plan <ArrowRight aria-hidden="true" />
        </Link>
      </div>
    </Card>
  );
}
