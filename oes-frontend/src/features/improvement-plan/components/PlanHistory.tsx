import { Link } from 'react-router';

import { ROUTES } from '@/app/routes/paths';
import { Card } from '@/components/common/Card';
import { type PlanSummary } from '@/types/improvement-plan';

import { PLAN_CONTENT } from '../content/improvement-plan-content';
import { clampPercent, formatDay } from '../progress-model';

import styles from '../ImprovementPlan.module.css';

export interface PlanHistoryProps {
  plans: readonly PlanSummary[];
  /** The plan being shown. */
  currentPlanId: string;
}

/** Earlier plans; the plan shown is chosen by `?planId=` in the URL. Hidden with a single plan. */
export function PlanHistory({ plans, currentPlanId }: PlanHistoryProps) {
  const copy = PLAN_CONTENT.history;
  if (plans.length < 2) return null;
  return (
    <Card as="section" aria-label={copy.title} title={copy.title}>
      <ul className={styles.historyList}>
        {plans.map((plan) => {
          const shown = plan.planId === currentPlanId;
          return (
            <li key={plan.planId}>
              <Link
                className={styles.historyLink}
                aria-current={shown ? 'true' : undefined}
                to={`${ROUTES.STUDENT_IMPROVEMENT_PLAN}?planId=${encodeURIComponent(plan.planId)}`}
              >
                {copy.label(plan.version)}
                {plan.status === 'ACTIVE' ? ` (${copy.current})` : ''}
              </Link>{' '}
              <span className={styles.muted}>
                {copy.detail(formatDay(plan.generatedAt), clampPercent(plan.overallProgress))}
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
