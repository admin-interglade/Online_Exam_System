import type { AppModule } from '../module.types.js';

import {
  improvementPlanController,
  improvementPlanService,
} from './improvement-plan.controller.js';

/** How often the sweep (missing plans, notifications, practice progress) runs. */
const SWEEP_INTERVAL_MS = 5 * 60_000;

/**
 * The personalised improvement plan (docs/improvement-plan-api.md): `/api/v1/student/...`.
 * Plans are generated after results publication and re-evaluation; the sweep catches the rest.
 */
export const improvementPlanModule: AppModule = {
  name: 'improvement-plan',
  prefix: '/student',
  routes: improvementPlanController,
  jobs: (deps) => {
    const service = improvementPlanService(deps);
    let nextSweepAt = 0;
    return [
      {
        name: 'improvement-plan-sweep',
        runOnce: async () => {
          if (Date.now() < nextSweepAt) return false;
          nextSweepAt = Date.now() + SWEEP_INTERVAL_MS;
          const result = await service.processPending();
          return result.processed >= 200;
        },
      },
    ];
  },
};

export { improvementPlanService } from './improvement-plan.controller.js';
export {
  type GenerateOutcome,
  type ImprovementPlanDeps,
  ImprovementPlanService,
} from './improvement-plan.service.js';
