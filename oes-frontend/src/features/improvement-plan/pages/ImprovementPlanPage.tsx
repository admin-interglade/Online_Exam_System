import { useSearchParams } from 'react-router';

import { PageHeader } from '@/components/common/PageHeader';
import { Skeleton } from '@/components/loaders/Skeleton';
import {
  useImprovementPlan,
  usePlanHistory,
  usePlanProgress,
  usePlanProgressHistory,
} from '@/hooks/use-improvement-plan';
import { normalizeApiError } from '@/services/api/api-error';

import { MaterialsSection } from '../components/MaterialsSection';
import { PlanHeader } from '../components/PlanHeader';
import { PlanHistory } from '../components/PlanHistory';
import { PlanLoadError, PlanNotFoundPanel, UnavailablePanel } from '../components/PlanStatePanels';
import { PracticeSection } from '../components/PracticeSection';
import { ProgressSection } from '../components/ProgressSection';
import { ReattemptSection } from '../components/ReattemptSection';
import { TopicsSection } from '../components/TopicsSection';
import { TrendSection } from '../components/TrendSection';
import { PLAN_CONTENT } from '../content/improvement-plan-content';
import { usePlanActions } from '../use-plan-actions';

import styles from '../ImprovementPlan.module.css';

/** The student's improvement plan; `?planId=` shows an earlier plan (read-only). */
export function ImprovementPlanPage() {
  const [searchParams] = useSearchParams();
  const planId = searchParams.get('planId');
  const result = useImprovementPlan(planId);
  const hasPlan = result.data?.kind === 'plan';
  const progress = usePlanProgress(planId, hasPlan);
  const history = usePlanProgressHistory(planId, hasPlan);
  const plans = usePlanHistory(hasPlan);
  const actions = usePlanActions();

  const header = <PageHeader title={PLAN_CONTENT.pageTitle} />;
  if (result.isPending) {
    return (
      <div className={styles.page} aria-busy="true" aria-label={PLAN_CONTENT.loading}>
        {header}
        <Skeleton height="var(--size-dashboard-hero-min)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (result.isError) {
    const notFound = normalizeApiError(result.error).kind === 'notFound';
    return (
      <div className={styles.page}>
        {header}
        {notFound ? (
          <PlanNotFoundPanel />
        ) : (
          <PlanLoadError onRetry={() => void result.refetch()} retrying={result.isFetching} />
        )}
      </div>
    );
  }
  if (result.data.kind === 'unavailable') {
    return (
      <div className={styles.page}>
        {header}
        <UnavailablePanel reason={result.data.reason} />
      </div>
    );
  }

  const plan = result.data.plan;
  return (
    <div className={styles.page}>
      {header}
      <PlanHeader
        plan={plan}
        isEarlierPlan={planId !== null && plan.status !== 'ACTIVE'}
        refreshing={actions.refreshing}
        onRefresh={actions.refreshPlan}
      />
      <ProgressSection plan={plan} progress={progress.data} loading={progress.isPending} />
      <TopicsSection topics={plan.priorityTopics} hasUnmapped={plan.unmappedTopics.length > 0} />
      <MaterialsSection
        planId={plan.planId}
        planStatus={plan.status}
        materials={plan.recommendedMaterials}
        busyMaterialId={actions.busyMaterialId}
        messages={actions.materialMessages}
        onMarkDone={actions.markDone}
      />
      <PracticeSection
        planStatus={plan.status}
        tests={plan.practiceTests}
        busyTestId={actions.busyTestId}
        message={actions.practiceMessage}
        onStart={actions.startPractice}
      />
      <TrendSection
        history={history.data}
        progress={progress.data}
        loading={history.isPending}
        failed={history.isError}
        onRetry={() => void history.refetch()}
      />
      <ReattemptSection reattempt={plan.reattempt} />
      <PlanHistory plans={plans.data ?? []} currentPlanId={plan.planId} />
    </div>
  );
}
