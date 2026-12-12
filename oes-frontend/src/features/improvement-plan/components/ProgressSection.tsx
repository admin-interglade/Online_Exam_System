import { Card } from '@/components/common/Card';
import { Skeleton } from '@/components/loaders/Skeleton';
import { type ImprovementPlan, type PlanProgress } from '@/types/improvement-plan';

import { PLAN_CONTENT } from '../content/improvement-plan-content';
import { ProgressMeter } from './ProgressMeter';

import styles from '../ImprovementPlan.module.css';

export interface ProgressSectionProps {
  plan: ImprovementPlan;
  /** The detailed progress; the plan's own summary is shown while it loads or if it fails. */
  progress: PlanProgress | undefined;
  loading: boolean;
}

/** Overall, materials, practice and topic progress: each a bar plus the same value as text. */
export function ProgressSection({ plan, progress, loading }: ProgressSectionProps) {
  const copy = PLAN_CONTENT.progress;
  const summary = plan.progress;
  const materials =
    progress?.overall.materials ?? percentOf(summary.materialsViewed, summary.materialsTotal);
  const practice =
    progress?.overall.practice ?? percentOf(summary.testsCompleted, summary.testsTotal);
  return (
    <Card as="section" aria-label={copy.title} title={copy.title}>
      {loading && !progress ? (
        <Skeleton height="var(--size-control-lg)" />
      ) : (
        <div className={styles.stack}>
          <ProgressMeter
            label={copy.overall}
            value={progress?.overall.overall ?? summary.overall}
          />
          <ProgressMeter
            label={copy.materials}
            value={materials}
            detail={copy.detail.materials(
              progress?.materials.completed ?? 0,
              progress?.materials.totalRecommended ?? summary.materialsTotal,
            )}
          />
          <ProgressMeter
            label={copy.practice}
            value={practice}
            detail={copy.detail.practice(
              progress?.practice.testsCompleted ?? summary.testsCompleted,
              summary.testsTotal,
            )}
          />
          {progress && (
            <ProgressMeter label={copy.topics} value={progress.overall.topicImprovement} />
          )}
        </div>
      )}
    </Card>
  );
}

function percentOf(done: number, total: number): number {
  return total === 0 ? 0 : (done / total) * 100;
}
