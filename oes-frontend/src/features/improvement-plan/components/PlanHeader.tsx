import { Link } from 'react-router';
import { RefreshCw } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { type ImprovementPlan } from '@/types/improvement-plan';

import { PLAN_CONTENT } from '../content/improvement-plan-content';
import { bandMessage, clampPercent, formatDay, formatScore } from '../progress-model';

import styles from '../ImprovementPlan.module.css';

export interface PlanHeaderProps {
  plan: ImprovementPlan;
  /** True when the plan shown is not the one the student opened by default. */
  isEarlierPlan: boolean;
  refreshing: boolean;
  onRefresh: () => void;
}

/** The encouraging headline from the server, the scores, the status and the Refresh button. */
export function PlanHeader({ plan, isEarlierPlan, refreshing, onRefresh }: PlanHeaderProps) {
  const copy = PLAN_CONTENT.header;
  const active = plan.status === 'ACTIVE';
  return (
    <Card as="section" aria-label="Plan summary">
      <div className={styles.stack}>
        <div className={styles.headerRow}>
          <p className={styles.headline}>{plan.headline}</p>
          <Button
            variant="secondary"
            leadingIcon={<RefreshCw aria-hidden="true" />}
            loading={refreshing}
            disabled={!active}
            onClick={onRefresh}
            title={active ? undefined : PLAN_CONTENT.refresh.notActive}
          >
            {refreshing ? PLAN_CONTENT.refresh.busy : PLAN_CONTENT.refresh.label}
          </Button>
        </div>
        <p className={styles.message}>{bandMessage(plan.progress.overall)}</p>
        <div className={styles.tags}>
          <Badge tone={active ? 'success' : 'neutral'}>{copy.statusLabel[plan.status]}</Badge>
          <Badge>{copy.version(plan.version)}</Badge>
          <span className={styles.muted}>{plan.sourceExam.title}</span>
          <span className={styles.muted}>{copy.generated(formatDay(plan.generatedAt))}</span>
          <span className={styles.muted}>
            {plan.lastRefreshedAt
              ? copy.refreshed(formatDay(plan.lastRefreshedAt))
              : copy.notRefreshed}
          </span>
        </div>
        <p className={styles.muted}>
          {PLAN_CONTENT.score.label}: <strong>{formatScore(plan.overallScore)}</strong>
          {' · '}
          {PLAN_CONTENT.score.target}: <strong>{formatScore(plan.targetScore)}</strong>
          {' · '}
          {PLAN_CONTENT.progress.text(
            PLAN_CONTENT.progress.overall,
            clampPercent(plan.progress.overall),
          )}
        </p>
        {isEarlierPlan && (
          <Alert status="info">
            {copy.olderPlan} <Link to={ROUTES.STUDENT_IMPROVEMENT_PLAN}>{copy.backToCurrent}</Link>
          </Alert>
        )}
      </div>
    </Card>
  );
}
