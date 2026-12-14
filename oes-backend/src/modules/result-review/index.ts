import type { AppModule } from '../module.types.js';

import {
  resultReviewAttemptController,
  resultReviewExamController,
  resultReviewService,
} from './result-review.controller.js';

/** How often the scheduler looks for due publications. */
const SCHEDULE_INTERVAL_MS = 30_000;

/**
 * Result review and publication (docs/result-review-api.md): review statistics and list, one
 * attempt's review with its proctoring flags, review decisions, and publication of the whole
 * exam or of categories, now or scheduled. Shares `/admin/exams` with the other per-exam admin
 * modules (it owns `/:examId/results/publish`, which the evaluation module served before).
 */
export const resultReviewModule: AppModule = {
  name: 'result-review',
  prefix: '/admin/exams',
  routes: resultReviewExamController,
  jobs: (deps) => {
    const service = resultReviewService(deps);
    let nextScheduleCheckAt = 0;
    return [
      {
        name: 'result-publication-scheduler',
        runOnce: async () => {
          if (Date.now() < nextScheduleCheckAt) return false;
          nextScheduleCheckAt = Date.now() + SCHEDULE_INTERVAL_MS;
          const outcome = await service.processDueSchedules();
          return outcome.published + outcome.failed > 0;
        },
      },
      {
        name: 'result-publication-notifications',
        // Keeps draining while a full batch was found.
        runOnce: async () => (await service.processNotifications()).sent > 0,
      },
    ];
  },
};

export const resultReviewAttemptsModule: AppModule = {
  name: 'result-review-attempts',
  prefix: '/admin/exam-attempts',
  routes: resultReviewAttemptController,
};

export { ResultReviewService } from './result-review.service.js';
