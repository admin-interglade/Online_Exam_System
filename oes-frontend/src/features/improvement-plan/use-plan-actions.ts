import { useState } from 'react';
import { useNavigate } from 'react-router';

import { ROUTES } from '@/app/routes/paths';
import {
  useRecordMaterialActivity,
  useRefreshPlan,
  useStartPlanPractice,
} from '@/hooks/use-improvement-plan';
import { useNotify } from '@/hooks/use-notify';
import { ApiError } from '@/services/api/api-error';
import { ACTIVITY_NOT_ELIGIBLE_CODE } from '@/services/improvement-plan/improvement-plan-service';
import { type PlanMaterial, type PlanPracticeTest } from '@/types/improvement-plan';
import { logger } from '@/utils/logger';

import { PLAN_CONTENT } from './content/improvement-plan-content';

const PRACTICE_REFUSED = ['PRACTICE_TEST_NOT_AVAILABLE', 'PLAN_NOT_ACTIVE'];

/** Practice start copy for an error: kind, never the server's own wording. */
export function practiceErrorMessage(error: unknown): string {
  const copy = PLAN_CONTENT.practice;
  if (error instanceof ApiError) {
    if (error.status === 429 || error.code === 'DAILY_PRACTICE_LIMIT_REACHED')
      return copy.dailyLimit;
    if (error.status === 404 || (error.code && PRACTICE_REFUSED.includes(error.code))) {
      return copy.notAvailable;
    }
  }
  return copy.startFailed;
}

/** The three things a student can do on the plan: refresh, mark a material done, start practice. */
export function usePlanActions() {
  const notify = useNotify();
  const navigate = useNavigate();
  const refresh = useRefreshPlan();
  const activity = useRecordMaterialActivity();
  const start = useStartPlanPractice();
  const [materialMessages, setMaterialMessages] = useState<Record<string, string>>({});
  const [practiceMessage, setPracticeMessage] = useState<string | null>(null);

  const refreshPlan = () => {
    refresh.mutate(undefined, {
      onSuccess: (result) => {
        if (result.refreshed) notify.success(PLAN_CONTENT.refresh.updated);
        else notify.info(PLAN_CONTENT.refresh.nothingNew);
      },
      onError: (error) => {
        logger.warn('Improvement plan refresh failed', error);
        notify.error(PLAN_CONTENT.refresh.failed);
      },
    });
  };

  const markDone = (material: PlanMaterial) => {
    const { materialId } = material;
    setMaterialMessages(({ [materialId]: _cleared, ...rest }) => rest);
    activity.mutate(
      {
        materialId,
        activityType: 'COMPLETED',
        // A video's completion is tracked by watched percentage; the student confirms they finished.
        ...(material.type === 'VIDEO' ? { progressPercentage: 100 } : {}),
      },
      {
        onSuccess: () => {
          notify.success(PLAN_CONTENT.materials.marked);
        },
        onError: (error) => {
          const eligible = error instanceof ApiError && error.code === ACTIVITY_NOT_ELIGIBLE_CODE;
          if (!eligible) logger.warn('Material activity failed', error);
          setMaterialMessages((current) => ({
            ...current,
            [materialId]: eligible
              ? PLAN_CONTENT.materials.notEligible
              : PLAN_CONTENT.materials.activityFailed,
          }));
        },
      },
    );
  };

  const startPractice = (test: PlanPracticeTest) => {
    setPracticeMessage(null);
    start.mutate(test.practiceTestId, {
      onSuccess: (started) => {
        void navigate(`${ROUTES.PRACTICE}/${encodeURIComponent(started.attemptId)}`);
      },
      onError: (error) => {
        if (!(error instanceof ApiError && error.status === 429)) {
          logger.warn('Practice test start failed', error);
        }
        setPracticeMessage(practiceErrorMessage(error));
      },
    });
  };

  return {
    refreshPlan,
    refreshing: refresh.isPending,
    markDone,
    busyMaterialId: activity.isPending ? activity.variables.materialId : null,
    materialMessages,
    startPractice,
    busyTestId: start.isPending ? start.variables : null,
    practiceMessage,
  };
}
